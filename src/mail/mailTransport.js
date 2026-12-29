import fs from "node:fs";
import nodemailer from "nodemailer";
import { logger, serializeError } from "../utils/logger.js";
import {
  LOGO_ASSET_PATH,
  LOGO_CID,
  LOGO_FILENAME,
  getMailerConfig,
  isEmailAllowed,
} from "./mailConfig.js";

export const buildInlineAssetAttachments = (html, existingAttachments = []) => {
  if (typeof html !== "string" || !html.includes(`cid:${LOGO_CID}`)) {
    return [];
  }

  const safeExisting = Array.isArray(existingAttachments)
    ? existingAttachments
    : [];
  const alreadyAttached = safeExisting.some(
    (item) => item && item.cid === LOGO_CID,
  );

  if (alreadyAttached || !fs.existsSync(LOGO_ASSET_PATH)) {
    return [];
  }

  return [
    {
      filename: LOGO_FILENAME,
      path: LOGO_ASSET_PATH,
      cid: LOGO_CID,
      contentDisposition: "inline",
    },
  ];
};

export const sendEmailSafely = async ({
  to,
  subject,
  text,
  html,
  context = "Mailer",
  attachments = [],
}) => {
  const config = getMailerConfig();

  if (!to) {
    return { sent: false, reason: "Correo destino vacío" };
  }

  if (!isEmailAllowed(to, config.whitelist)) {
    logger.warn(`Envío bloqueado por EMAIL_WHITELIST para '${to}'`, context, {
      to,
      whitelist: config.whitelist,
    });
    return {
      sent: false,
      blocked: true,
      reason: `Destinatario '${to}' bloqueado por EMAIL_WHITELIST`,
    };
  }

  if (!config.user || !config.pass) {
    logger.warn(
      "SMTP_USER o SMTP_PASS no configurados; correo no enviado por red",
      context,
      { to },
    );
    return { sent: false, reason: "SMTP no configurado" };
  }

  const externalAttachments = Array.isArray(attachments) ? attachments : [];
  const inlineAttachments = buildInlineAssetAttachments(
    html,
    externalAttachments,
  );
  const finalAttachments = [...externalAttachments, ...inlineAttachments];

  try {
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass,
      },
    });

    const info = await transporter.sendMail({
      from: config.from,
      to,
      subject,
      text,
      html,
      ...(finalAttachments.length > 0 ? { attachments: finalAttachments } : {}),
    });

    logger.info(`Correo enviado con éxito a ${to}`, context, {
      to,
      messageId: info.messageId,
    });

    return { sent: true, messageId: info.messageId };
  } catch (err) {
    logger.error("Error al enviar correo SMTP", context, {
      to,
      error: serializeError(err),
    });
    return { sent: false, reason: err.message, error: err.message };
  }
};

export default {
  buildInlineAssetAttachments,
  sendEmailSafely,
};
