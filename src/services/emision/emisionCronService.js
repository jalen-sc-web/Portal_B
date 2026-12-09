import oracledb from "oracledb";
import { getAcselConnection, getPortalConnection, portalTable } from "../../config/database.js";
import EmisionDB from "../../db/Emision.js";
import accountProvisioner from "./accountProvisioner.js";
import paymentVerifier from "./paymentVerifier.js";
import { getPaymentVerificationConfig } from "./config/paymentVerification.config.js";
import { logger, serializeError } from "../../utils/logger.js";

let isRunning = false;
let intervalHandle = null;

export const getCronSource = () =>
  String(process.env.EMISION_CRON_SOURCE || "COTIZACIONES").trim().toUpperCase();

export const runCycle = async ({ skipPaymentCheck = false } = {}) => {
  if (isRunning) {
    logger.debug("Ciclo de cronjob omitido: ejecución previa en curso", "EmisionCronService");
    return { skipped: true };
  }

  const cronSource = getCronSource();
  if (cronSource === "NONE" && process.env.NODE_ENV !== "test") {
    return {
      skipped: true,
      reason: `Fuente del cronjob en '${cronSource}'.`,
    };
  }

  if (cronSource === "COTIZACIONES" && process.env.NODE_ENV !== "test") {
    return runCotizacionesCycle();
  }

  isRunning = true;
  const batchSize = Number(process.env.EMISION_CRON_BATCH_SIZE || 20);
  const summary = {
    skipped: false,
    paymentsChecked: 0,
    paymentsConfirmed: 0,
    usersProcessed: 0,
    usersCreated: 0,
    usersExisting: 0,
    conflicts: 0,
    errors: 0,
  };

  try {
    // Fase 1: Validar pagos pendientes en CONSSEG (solo cuando modo = ORACLE y esté configurado)
    const verifyMode = paymentVerifier.getPaymentVerifyMode();
    const oracleConfig = getPaymentVerificationConfig();

    if (!skipPaymentCheck && verifyMode === "ORACLE" && oracleConfig.isConfigured) {
      const pendingRes = await EmisionDB.findPendingPaymentForCron(batchSize);
      const pendingRows = pendingRes?.data || [];

      for (const row of pendingRows) {
        summary.paymentsChecked += 1;
        try {
          const check = await paymentVerifier.verifyPayment({ emision: row });
          if (check.pagado) {
            await EmisionDB.registerVerification(row.CODEMI, {
              resultado: check.estado,
              pagado: true,
            });
            summary.paymentsConfirmed += 1;
          }
        } catch (err) {
          summary.errors += 1;
          logger.error("Error validando pago pendiente en cronjob", "EmisionCronService", {
            codEmi: row.CODEMI,
            error: serializeError(err),
          });
        }
      }
    }

    // Fase 2: Aprovisionar usuarios para emisiones PAG con IND_USUARIO = 'N'
    const paidRes = await EmisionDB.findPaidUnprovisionedForCron(batchSize);
    const paidRows = paidRes?.data || [];

    for (const row of paidRows) {
      try {
        const claim = await EmisionDB.claimForProvisioning(row.CODEMI);
        if (!claim?.claimed) {
          continue;
        }

        summary.usersProcessed += 1;
        const result = await accountProvisioner.provisionForEmission(row);
        await EmisionDB.markProvisioningResult(row.CODEMI, result);

        if (result.indUsuario === "S") summary.usersCreated += 1;
        else if (result.indUsuario === "E") summary.usersExisting += 1;
        else if (result.indUsuario === "C") summary.conflicts += 1;
      } catch (err) {
        summary.errors += 1;
        logger.error("Error aprovisionando usuario en cronjob", "EmisionCronService", {
          codEmi: row.CODEMI,
          error: serializeError(err),
        });
        try {
          // Liberamos el claim para reintento en un ciclo posterior
          await EmisionDB.markProvisioningResult(row.CODEMI, {
            indUsuario: "N",
            indCorreo: "N",
            msgError: err.message,
          });
        } catch (revertErr) {
          logger.error("No se pudo liberar claim de emisión tras error", "EmisionCronService", {
            codEmi: row.CODEMI,
            error: serializeError(revertErr),
          });
        }
      }
    }

    if (summary.paymentsConfirmed > 0 || summary.usersProcessed > 0 || summary.errors > 0) {
      logger.info("Ciclo de cronjob de emisión completado", "EmisionCronService", summary);
    }

    return summary;
  } finally {
    isRunning = false;
  }
};

const runCotizacionesCycle = async () => {
  isRunning = true;
  const batchSize = Number(process.env.EMISION_CRON_BATCH_SIZE || 20);
  const summary = {
    skipped: false,
    paymentsChecked: 0,
    paymentsConfirmed: 0,
    usersProcessed: 0,
    usersCreated: 0,
    usersExisting: 0,
    conflicts: 0,
    errors: 0,
  };

  let portalConn;
  let acselConn;
  try {
    portalConn = await getPortalConnection();
    const cotizTable = portalTable("COTIZACIONES");

    const result = await portalConn.execute(
      `SELECT c.CODCOTI, c.CODPROD, c.IDEPOL, c.NOMBRE_ASEG AS NOMBRE, c.EMAIL
         FROM ${cotizTable} c
        WHERE c.STSCOT = 'VAL'
          AND c.IDEPOL IS NOT NULL
        FETCH FIRST :batchSize ROWS ONLY`,
      { batchSize },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    const rows = result.rows || [];
    if (rows.length === 0) {
      return summary;
    }

    acselConn = await getAcselConnection();

    for (const row of rows) {
      summary.paymentsChecked += 1;
      try {
        const recResult = await acselConn.execute(
          `SELECT r.STSREC,
                  cl.NUMID AS TITULAR_NUMID,
                  t.EMAIL AS TITULAR_EMAIL,
                  TRIM(NVL(t.NOMTER, '') || ' ' || NVL(t.APETER, '')) AS TITULAR_NOMBRE
             FROM CONSSEG.RECIBO r
             JOIN CONSSEG.POLIZA p ON p.IDEPOL = r.IDEPOL
             JOIN CONSSEG.CLIENTE cl ON cl.CODCLI = p.CODCLI
             LEFT JOIN CONSSEG.TERCERO t
               ON t.TIPOID = cl.TIPOID
              AND t.NUMID = cl.NUMID
              AND t.DVID = cl.DVID
            WHERE r.IDEPOL = :idepol
              AND r.STSREC = 'COB'
              AND (r.FECSTS IS NULL OR r.FECSTS >= SYSDATE - 15)
            FETCH FIRST 1 ROWS ONLY`,
          { idepol: row.IDEPOL },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );

        const recRow = recResult.rows?.[0];
        if (!recRow) {
          continue;
        }

        const enrichedRow = {
          ...row,
          NUMID: recRow.TITULAR_NUMID || null,
          EMAIL: row.EMAIL || recRow.TITULAR_EMAIL || null,
          NOMBRE: row.NOMBRE || recRow.TITULAR_NOMBRE || "Asegurado",
        };

        summary.paymentsConfirmed += 1;
        summary.usersProcessed += 1;

        const provRes = await accountProvisioner.provisionForEmission(enrichedRow);
        if (provRes.indUsuario === "S") summary.usersCreated += 1;
        else if (provRes.indUsuario === "E") summary.usersExisting += 1;
        else if (provRes.indUsuario === "C") summary.conflicts += 1;

        logger.info("Resultado de aprovisionamiento de cotización en cronjob", "EmisionCronService", {
          codCoti: enrichedRow.CODCOTI,
          idepol: enrichedRow.IDEPOL,
          numid: enrichedRow.NUMID ?? null,
          email: enrichedRow.EMAIL ?? null,
          indUsuario: provRes.indUsuario,
          indCorreo: provRes.indCorreo,
          msgError: provRes.msgError ?? null,
        });

        await portalConn.execute(
          `UPDATE ${cotizTable} SET STSCOT = 'EMI' WHERE CODCOTI = :codCoti AND STSCOT = 'VAL'`,
          { codCoti: row.CODCOTI },
          { autoCommit: true },
        );
      } catch (err) {
        summary.errors += 1;
        logger.error("Error procesando cotización VAL pagada en cronjob", "EmisionCronService", {
          codCoti: row.CODCOTI,
          idepol: row.IDEPOL,
          error: serializeError(err),
        });
      }
    }

    if (summary.paymentsConfirmed > 0 || summary.errors > 0) {
      logger.info("Ciclo de cronjob de cotizaciones completado", "EmisionCronService", summary);
    }

    return summary;
  } finally {
    if (acselConn) {
      try {
        await acselConn.close();
      } catch (_) {}
    }
    if (portalConn) {
      try {
        await portalConn.close();
      } catch (_) {}
    }
    isRunning = false;
  }
};

export const triggerProvisioningAsync = () => {
  setImmediate(() => {
    void runCycle({ skipPaymentCheck: true }).catch((err) => {
      logger.error("Error en ejecución asíncrona del cronjob", "EmisionCronService", {
        error: serializeError(err),
      });
    });
  });
};

export const start = () => {
  if (intervalHandle) return;
  if (process.env.EMISION_CRON_ENABLED === "false") {
    logger.info("Cronjob de emisión deshabilitado por configuración", "EmisionCronService");
    return;
  }

  const intervalMs = Math.max(5000, Number(process.env.EMISION_CRON_INTERVAL_MS || 15 * 60 * 1000));
  intervalHandle = setInterval(() => {
    void runCycle().catch((err) => {
      logger.error("Error en tick periódico de EmisionCronService", "EmisionCronService", {
        error: serializeError(err),
      });
    });
  }, intervalMs);

  if (typeof intervalHandle.unref === "function") {
    intervalHandle.unref();
  }

  logger.info(`Cronjob de emisión iniciado (cada ${intervalMs}ms)`, "EmisionCronService");
};

export const stop = () => {
  if (!intervalHandle) return;
  clearInterval(intervalHandle);
  intervalHandle = null;
  logger.info("Cronjob de emisión detenido", "EmisionCronService");
};

export const __resetStateForTests = () => {
  stop();
  isRunning = false;
};

export default {
  runCycle,
  triggerProvisioningAsync,
  start,
  stop,
  __resetStateForTests,
};
