import oracledb from "oracledb";
import { acselTable, getAcselConnection } from "../../config/database.js";
import { logger, serializeError } from "../../utils/logger.js";
import {
  PAYMENT_STATES,
  isReceiptPaid,
} from "./config/paymentVerification.config.js";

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

export const verifyPayment = async ({ emision } = {}) => {
  if (emision?.IDEPOL == null) {
    return {
      estado: PAYMENT_STATES.NO_ENCONTRADO,
      pagado: false,
      mensaje: "No encontramos el recibo asociado a esta emisión en el sistema.",
    };
  }

  let connection;
  try {
    connection = await getAcselConnection();
    try {
      connection.callTimeout = Number(process.env.PAGO_VERIFY_TIMEOUT_MS || 8000);
    } catch {
      // Oracle Client < 18.1 (ej. 12.2) no soporta connection.callTimeout (DPI-1050)
    }

    const hasNumRecibo = emision.NUMRECIBO != null && emision.NUMRECIBO !== "";
    const binds = hasNumRecibo
      ? { idepol: emision.IDEPOL, numrecibo: emision.NUMRECIBO }
      : { idepol: emision.IDEPOL };
    const sql = `
      SELECT r.STSREC AS ESTATUS_RECIBO, r.NUMREC AS NUMRECIBO
        FROM ${acselTable("RECIBO")} r
       WHERE r.IDEPOL = :idepol
         ${hasNumRecibo ? "AND r.NUMREC = :numrecibo" : ""}
       ORDER BY r.IDEREC DESC
       FETCH FIRST 1 ROWS ONLY
    `;

    const result = await connection.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const row = result.rows?.[0];
    if (!row) {
      return {
        estado: PAYMENT_STATES.NO_ENCONTRADO,
        pagado: false,
        mensaje: "No encontramos el recibo asociado a esta emisión en el sistema.",
      };
    }

    const rawStatus = row.ESTATUS_RECIBO ?? row.STSREC ?? "";
    if (isReceiptPaid(rawStatus)) {
      return {
        estado: PAYMENT_STATES.PAGADO,
        pagado: true,
        mensaje:
          "Pago confirmado. Revisa tu correo electrónico donde te enviamos tu usuario y clave para gestionar tu póliza.",
      };
    }

    return {
      estado: PAYMENT_STATES.PENDIENTE,
      pagado: false,
      mensaje: "Tu recibo aún aparece como pendiente de pago.",
    };
  } catch (err) {
    logger.error("Error consultando estado de pago en ORACLE", "PaymentVerifier.verify", {
      codEmi: emision?.CODEMI ?? null,
      error: serializeError(err),
    });

    if (isTimeoutError(err)) {
      return {
        estado: PAYMENT_STATES.TIMEOUT,
        pagado: false,
        mensaje: "Tiempo de espera agotado al verificar el pago. Intenta nuevamente.",
      };
    }

    return {
      estado: PAYMENT_STATES.ERROR,
      pagado: false,
      mensaje: "Ocurrió un error al consultar el estado del pago. Intenta nuevamente.",
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error("Error cerrando conexión ACSEL en PaymentVerifier", "PaymentVerifier", {
          error: serializeError(closeErr),
        });
      }
    }
  }
};

export default {
  verifyPayment,
};
