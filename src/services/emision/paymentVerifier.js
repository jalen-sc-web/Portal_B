import oracledb from "oracledb";
import { getAcselConnection } from "../../config/database.js";
import { logger, serializeError } from "../../utils/logger.js";
import {
  PAYMENT_STATES,
  getPaymentVerificationConfig,
} from "./config/paymentVerification.config.js";

const sleep = (ms) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

export const getPaymentVerifyMode = () =>
  String(process.env.PAGO_VERIFY_MODE || "SIMULATED").trim().toUpperCase();

const VALID_STATES = new Set(Object.values(PAYMENT_STATES));

const SIMULATED_MESSAGES = {
  [PAYMENT_STATES.PAGADO]:
    "Pago confirmado (simulación). Revisa tu correo electrónico donde te enviamos tu usuario y clave para gestionar tu póliza.",
  [PAYMENT_STATES.PENDIENTE]:
    "El recibo aún se encuentra pendiente de pago (simulación).",
  [PAYMENT_STATES.NO_ENCONTRADO]:
    "No se encontró un recibo registrado para esta solicitud (simulación).",
  [PAYMENT_STATES.ERROR]:
    "Ocurrió un error al consultar el estado del pago (simulación).",
  [PAYMENT_STATES.TIMEOUT]:
    "La consulta de pago superó el tiempo máximo de espera (simulación).",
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

export const verifyPayment = async ({ emision, simulacion } = {}) => {
  const mode = getPaymentVerifyMode();

  if (mode === "SIMULATED") {
    const delayMs =
      process.env.NODE_ENV === "test"
        ? 0
        : Number(process.env.PAGO_SIMULATED_DELAY_MS ?? 700);
    await sleep(delayMs);

    const requested = String(simulacion || "").trim().toUpperCase();
    const estado = VALID_STATES.has(requested)
      ? requested
      : PAYMENT_STATES.PENDIENTE;

    logger.info("Verificación de pago ejecutada en modo SIMULATED", "PaymentVerifier.verify", {
      codEmi: emision?.CODEMI ?? null,
      estado,
    });

    return {
      estado,
      pagado: estado === PAYMENT_STATES.PAGADO,
      mensaje: SIMULATED_MESSAGES[estado],
      modo: "SIMULATED",
    };
  }

  // En modo ORACLE se ignora completamente el parámetro `simulacion`
  const config = getPaymentVerificationConfig();
  if (!config.isConfigured || !config.sqlTemplate) {
    logger.warn(
      "Verificación de pago ORACLE invocada sin tabla/columna configurada",
      "PaymentVerifier.verify",
      { codEmi: emision?.CODEMI ?? null },
    );
    return {
      estado: PAYMENT_STATES.ERROR,
      pagado: false,
      mensaje:
        "La verificación automática de pagos en CONSSEG aún está pendiente de configuración.",
      modo: "ORACLE",
    };
  }

  let connection;
  try {
    connection = await getAcselConnection();
    connection.callTimeout = Number(process.env.PAGO_VERIFY_TIMEOUT_MS || 8000);

    const result = await connection.execute(
      config.sqlTemplate,
      {
        idepol: emision?.IDEPOL ?? null,
        numrecibo: emision?.NUMRECIBO ?? null,
        numid: emision?.NUMID ?? null,
      },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    const row = result.rows?.[0];
    if (!row) {
      return {
        estado: PAYMENT_STATES.NO_ENCONTRADO,
        pagado: false,
        mensaje: "No encontramos el recibo asociado a esta emisión en el sistema.",
        modo: "ORACLE",
      };
    }

    const rawStatus = String(
      row[config.statusColumn] ?? row.ESTATUS_RECIBO ?? row.STSREC ?? "",
    )
      .trim()
      .toUpperCase();

    if (config.paidStatusValues.includes(rawStatus)) {
      return {
        estado: PAYMENT_STATES.PAGADO,
        pagado: true,
        mensaje:
          "Pago confirmado. Revisa tu correo electrónico donde te enviamos tu usuario y clave para gestionar tu póliza.",
        modo: "ORACLE",
      };
    }

    return {
      estado: PAYMENT_STATES.PENDIENTE,
      pagado: false,
      mensaje: "Tu recibo aún aparece como pendiente de pago.",
      modo: "ORACLE",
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
        modo: "ORACLE",
      };
    }

    return {
      estado: PAYMENT_STATES.ERROR,
      pagado: false,
      mensaje: "Ocurrió un error al consultar el estado del pago. Intenta nuevamente.",
      modo: "ORACLE",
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
  getPaymentVerifyMode,
  verifyPayment,
};
