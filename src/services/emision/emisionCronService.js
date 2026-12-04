import EmisionDB from "../../db/Emision.js";
import accountProvisioner from "./accountProvisioner.js";
import paymentVerifier from "./paymentVerifier.js";
import { getPaymentVerificationConfig } from "./config/paymentVerification.config.js";
import { logger, serializeError } from "../../utils/logger.js";

let isRunning = false;
let intervalHandle = null;

export const getCronSource = () =>
  String(process.env.EMISION_CRON_SOURCE || "NONE").trim().toUpperCase();

export const runCycle = async ({ skipPaymentCheck = false } = {}) => {
  if (isRunning) {
    logger.debug("Ciclo de cronjob omitido: ejecución previa en curso", "EmisionCronService");
    return { skipped: true };
  }

  const cronSource = getCronSource();
  if (cronSource !== "EMISION_WEB" && process.env.NODE_ENV !== "test") {
    // TODO: Cuando se agregue la columna IDEPOL en WEBPORTAL.COTIZACIONES,
    // implementar aquí el cruce directo contra COTIZACIONES + CONSSEG.
    return {
      skipped: true,
      reason: `Fuente del cronjob en '${cronSource}' (sin consulta a EMISION_WEB).`,
    };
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

  const intervalMs = Math.max(5000, Number(process.env.EMISION_CRON_INTERVAL_MS || 30000));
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
