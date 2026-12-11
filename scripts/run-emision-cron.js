import "dotenv/config";
import { initializePool, closePoolAndExit } from "../src/config/database.js";
import emisionCronService from "../src/services/emision/emisionCronService.js";
import { logger, serializeError } from "../src/utils/logger.js";

async function main() {
  try {
    await initializePool();
    const summary = await emisionCronService.runCycle();
    logger.info("Ejecución CLI de cronjob de emisión finalizada", "RunEmisionCron", summary);
    await logger.shutdown();
    await closePoolAndExit();
    process.exit(0);
  } catch (err) {
    logger.error("Error ejecutando cronjob CLI de emisión", "RunEmisionCron", {
      error: serializeError(err),
    });
    await logger.shutdown();
    await closePoolAndExit();
    process.exit(1);
  }
}

void main();
