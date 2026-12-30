import Quotes from "../db/Quotes.js";
import { getQuoteValidityDays } from "./quoteResumeToken.js";
import { logger, serializeError } from "../utils/logger.js";

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000; // 1 hora
const MIN_INTERVAL_MS = 60 * 1000; // 1 minuto

let isRunning = false;
let intervalHandle = null;

const getIntervalMs = () => {
  const raw = process.env.QUOTE_EXPIRATION_CRON_INTERVAL_MS;
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return DEFAULT_INTERVAL_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_INTERVAL_MS;
  }
  return Math.max(MIN_INTERVAL_MS, parsed);
};

export const runCycle = async () => {
  if (isRunning) {
    logger.debug(
      "Ciclo de vencimiento omitido: ejecución previa en curso",
      "QuoteExpirationCronService",
    );
    return { skipped: true };
  }

  isRunning = true;
  const validityDays = getQuoteValidityDays();

  try {
    const { updatedCount } = await Quotes.expireOldQuotes({ validityDays });
    const expiredCount = Number(updatedCount || 0);

    if (expiredCount > 0) {
      logger.info(
        "Cotizaciones vencidas actualizadas a VEN por cronjob",
        "QuoteExpirationCronService",
        { validityDays, expiredCount },
      );
    }

    return {
      skipped: false,
      validityDays,
      expiredCount,
      error: null,
    };
  } catch (err) {
    logger.error(
      "Error ejecutando ciclo de vencimiento de cotizaciones",
      "QuoteExpirationCronService",
      { validityDays, error: serializeError(err) },
    );
    return {
      skipped: false,
      validityDays,
      expiredCount: 0,
      error: err.message,
    };
  } finally {
    isRunning = false;
  }
};

export const start = () => {
  if (intervalHandle) return;
  if (process.env.QUOTE_EXPIRATION_CRON_ENABLED === "false") {
    logger.info(
      "Cronjob de vencimiento de cotizaciones deshabilitado por configuración",
      "QuoteExpirationCronService",
    );
    return;
  }

  const intervalMs = getIntervalMs();
  const validityDays = getQuoteValidityDays();

  if (process.env.QUOTE_EXPIRATION_CRON_RUN_ON_START !== "false") {
    setImmediate(() => {
      void runCycle();
    });
  }

  intervalHandle = setInterval(() => {
    void runCycle();
  }, intervalMs);

  if (typeof intervalHandle.unref === "function") {
    intervalHandle.unref();
  }

  logger.info(
    `Cronjob de vencimiento de cotizaciones iniciado (cada ${intervalMs}ms, validez ${validityDays} días)`,
    "QuoteExpirationCronService",
    { intervalMs, validityDays },
  );
};

export const stop = () => {
  if (!intervalHandle) return;
  clearInterval(intervalHandle);
  intervalHandle = null;
  logger.info(
    "Cronjob de vencimiento de cotizaciones detenido",
    "QuoteExpirationCronService",
  );
};

export const __resetStateForTests = () => {
  stop();
  isRunning = false;
};

export default {
  runCycle,
  start,
  stop,
  __resetStateForTests,
};
