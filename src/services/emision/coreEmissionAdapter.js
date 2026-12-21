import oracledb from "oracledb";
import { acselTable, getAcselConnection } from "../../config/database.js";
import { logger, serializeError } from "../../utils/logger.js";
import {
  buildBinds,
  buildPlsqlCall,
  isPlaceholderProcedure,
  mapOutBinds,
} from "./config/coreEmission.contract.js";
import { requiresActiveOnEmit, resolveCoreProcedure } from "./productRegistry.js";

const sleep = (ms) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

export const getEmissionMode = () =>
  String(process.env.EMISION_MODE || "MOCK").trim().toUpperCase();

const stripOracleErrorPrefix = (msg) => {
  const firstLine = String(msg || "").split(/\r?\n/)[0].trim();
  const pasoMatch = firstLine.match(/PASO\s*\[[^\]]+\]:\s*(.+)$/i);
  if (pasoMatch?.[1]) {
    return pasoMatch[1].replace(/\s*\|\s*ORA-\d+.*$/, "").trim();
  }
  return firstLine
    .replace(/^(?:ORA-20\d{3}:\s*)+/i, "")
    .replace(/^Error procesando codcoti(?:\s+funerario)?\s+\d+:\s*(?:ORA-20\d{3}:\s*)?/i, "")
    .trim();
};

const extractInnerOracleErrorMessage = (msg) => {
  const base = stripOracleErrorPrefix(msg)
    .replace(/\s*\|\s*ORA-\d+.*$/i, "")
    .trim();
  const nestedMatches = [...base.matchAll(/ORA-20\d{3}:\s*/gi)];
  const innermost =
    nestedMatches.length > 0
      ? base.slice(
          nestedMatches[nestedMatches.length - 1].index +
            nestedMatches[nestedMatches.length - 1][0].length,
        )
      : base;
  return innermost.replace(/\s*ORA-06512:.*$/i, "").trim();
};

const isTimeoutError = (err) => {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  return (
    code === "NJS-123" ||
    err?.errorNum === 3156 ||
    err?.errorNum === 1013 ||
    /NJS-123|ORA-03156|ORA-01013|timeout/i.test(msg)
  );
};

export const emitirEnCore = async ({ codEmi, codProd, payloadCore }) => {
  const mode = getEmissionMode();

  if (mode !== "ORACLE") {
    const delayMs =
      process.env.NODE_ENV === "test"
        ? 0
        : Number(process.env.EMISION_MOCK_DELAY_MS ?? 400);
    await sleep(delayMs);

    const padded = String(codEmi).padStart(6, "0");
    logger.info("Emisión procesada en modo MOCK", "CoreEmissionAdapter.emitir", {
      codEmi,
      codProd,
      mode: "MOCK",
    });

    return {
      modoEmision: "MOCK",
      idecotCore: 900000000 + Number(codEmi),
      idepol: 800000000 + Number(codEmi),
      numpol: Number(codEmi),
      numFinanc: null,
      ideop: 700000000 + Number(codEmi),
      codProd: String(codProd),
      codOfiEmi: String(payloadCore?.codOfiEmi || "100101"),
      stspol: "ACT",
      numRecibo: `MOCK-${padded}`,
      montoRecibo: Number(payloadCore?.prima ?? 0),
      moneda: "USD",
    };
  }

  const procedureName = resolveCoreProcedure(codProd);
  if (isPlaceholderProcedure(procedureName)) {
    const err = new Error(
      "El procedure de emisión en CONSSEG aún está configurado como placeholder. Configure EMISION_CORE_PROC_* o use EMISION_MODE=MOCK.",
    );
    err.statusCode = 501;
    err.isOperational = true;
    throw err;
  }

  let connection;
  try {
    connection = await getAcselConnection();
    try {
      connection.callTimeout = Number(process.env.EMISION_CORE_TIMEOUT_MS || 60000);
    } catch {
      // Oracle Client < 18.1 (ej. 12.2) no soporta connection.callTimeout (DPI-1050)
    }

    const plsql = buildPlsqlCall(procedureName);
    const binds = buildBinds(payloadCore);

    const result = await connection.execute(plsql, binds, { autoCommit: true });

    let polizaRow = null;
    let reciboRow = null;
    const idepolGenerado = result?.outBinds?.nidepol;
    if (idepolGenerado != null) {
      if (requiresActiveOnEmit(codProd)) {
        const activationDelayMs =
          process.env.NODE_ENV === "test"
            ? 0
            : Number(process.env.EMISION_ACTIVATION_DELAY_MS ?? 1100);
        await sleep(activationDelayMs);

        await connection.execute(
          `BEGIN
             WEBPORTAL.PR_PORTAL.ACTIVAR_POLIZA(
               p_idepol => :p_idepol,
               p_ideop  => :p_ideop,
               p_stspol => :p_stspol
             );
           END;`,
          {
            p_idepol: { val: Number(idepolGenerado), type: oracledb.NUMBER, dir: oracledb.BIND_IN },
            p_ideop: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
            p_stspol: { type: oracledb.STRING, dir: oracledb.BIND_OUT, maxSize: 20 },
          },
          { autoCommit: true },
        );
      }

      try {
        const polizaRes = await connection.execute(
          `SELECT IDEPOL, NUMPOL, CODPROD, CODOFIEMI, STSPOL, IDECOT, CODMONEDA
           FROM ${acselTable("POLIZA")}
           WHERE IDEPOL = :idepol`,
          { idepol: Number(idepolGenerado) },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
        polizaRow = polizaRes?.rows?.[0] || null;
      } catch (polizaErr) {
        logger.warn(
          "No se pudo consultar CONSSEG.POLIZA tras emitir; se usarán los datos base del payload.",
          "CoreEmissionAdapter.emitir",
          { codEmi, idepol: idepolGenerado, error: serializeError(polizaErr) },
        );
      }

      try {
        const reciboRes = await connection.execute(
          `SELECT IDEREC, CODREC, NUMREC, CODOFIEMI, MTOMONEDA, IDEOP, NUMFINANC, STSREC
           FROM ${acselTable("RECIBO")}
           WHERE IDEPOL = :idepol
           ORDER BY IDEREC DESC
           FETCH FIRST 1 ROWS ONLY`,
          { idepol: Number(idepolGenerado) },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
        reciboRow = reciboRes?.rows?.[0] || null;
      } catch (reciboErr) {
        logger.warn(
          "No se pudo consultar CONSSEG.RECIBO tras emitir; se usará el recibo base del payload.",
          "CoreEmissionAdapter.emitir",
          { codEmi, idepol: idepolGenerado, error: serializeError(reciboErr) },
        );
      }
    }

    const mapped = mapOutBinds(result.outBinds, polizaRow, payloadCore, reciboRow);

    if (requiresActiveOnEmit(codProd) && mapped.stspol !== "ACT") {
      const statusErr = new Error(
        `La póliza ${mapped.idepol || codEmi} no quedó activa en el core (estatus: ${mapped.stspol || "DESCONOCIDO"}).`,
      );
      statusErr.statusCode = 502;
      statusErr.isOperational = true;
      throw statusErr;
    }

    logger.info("Emisión procesada en CONSSEG (ORACLE)", "CoreEmissionAdapter.emitir", {
      codEmi,
      codProd,
      procedureName,
      idepol: mapped.idepol,
      stspol: mapped.stspol,
    });

    return {
      modoEmision: "ORACLE",
      ...mapped,
      codProd: mapped.codProd || String(codProd),
      codOfiEmi: mapped.codOfiEmi || String(payloadCore?.codOfiEmi || "100101"),
    };
  } catch (err) {
    logger.error("Error ejecutando emisión en CONSSEG", "CoreEmissionAdapter.emitir", {
      codEmi,
      codProd,
      procedureName,
      error: serializeError(err),
    });

    if (err?.isOperational) {
      throw err;
    }

    if (err?.errorNum >= 20000 && err?.errorNum <= 20299) {
      const bizErr = new Error(
        extractInnerOracleErrorMessage(err.message) ||
          "El core rechazó la emisión por reglas de negocio.",
      );
      bizErr.statusCode = 422;
      bizErr.isOperational = true;
      throw bizErr;
    }

    if (isTimeoutError(err)) {
      const toErr = new Error(
        "Tiempo de espera agotado al comunicarse con el core de seguros.",
      );
      toErr.statusCode = 504;
      toErr.isOperational = true;
      throw toErr;
    }

    const gwErr = new Error(
      "No se pudo completar la emisión en el sistema core. Intente nuevamente.",
    );
    gwErr.statusCode = 502;
    gwErr.isOperational = true;
    throw gwErr;
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error("Error al cerrar conexión ACSEL en emisión", "CoreEmissionAdapter", {
          error: serializeError(closeErr),
        });
      }
    }
  }
};

export default {
  getEmissionMode,
  emitirEnCore,
};
