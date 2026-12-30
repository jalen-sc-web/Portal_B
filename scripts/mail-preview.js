import "dotenv/config";
import express from "express";
import { createMailPreviewRouter } from "../src/mail/previewRouter.js";
import { logger } from "../src/utils/logger.js";

const PORT = Number(process.env.MAIL_PREVIEW_PORT) || 5611;
const app = express();

app.use("/", createMailPreviewRouter());

app.listen(PORT, () => {
  logger.info(
    `Visor de plantillas de correo escuchando en http://localhost:${PORT}`,
    "MailPreview",
    { port: PORT, url: `http://localhost:${PORT}` },
  );
});
