import { logger } from "../utils/logger.js";
import { buildFrontendUrl, isEmailAllowed } from "./mailConfig.js";
import { sendEmailSafely } from "./mailTransport.js";
import { renderTemplate } from "./templateEngine.js";

export { isEmailAllowed };

export const sendPasswordResetEmail = async ({ to, nombre, resetToken }) => {
  const resetUrl = buildFrontendUrl(
    `?reset_token=${encodeURIComponent(resetToken)}`,
  );
  const safeName = nombre || "Asegurado";
  const subject = "Recuperación de Contraseña - Seguros Constitución";

  logger.info(
    "Enlace de recuperación de contraseña generado",
    "Mailer.sendPasswordResetEmail",
    { to, nombre: nombre || "Usuario", resetUrl },
  );

  const { html, text } = renderTemplate("password-reset", {
    subject,
    preheader: "Restablece tu contraseña de acceso al Portal del Asegurado.",
    nombre: safeName,
    resetUrl,
    fallbackUrl: resetUrl,
  });

  const result = await sendEmailSafely({
    to,
    subject,
    text,
    html,
    context: "Mailer.sendPasswordResetEmail",
  });

  return {
    ...result,
    resetUrl,
  };
};

export const sendWelcomeCredentialsEmail = async ({
  to,
  nombre,
  username,
  tempPassword,
  codCotiRef,
  producto,
}) => {
  const loginUrl = buildFrontendUrl("/login");
  const safeName = nombre || "Asegurado";
  const safeProduct = producto || "Seguros Constitución";
  const safeUsername = username || "";
  const safeTempPassword = tempPassword || safeUsername;
  const subject = "Tu usuario del Portal del Asegurado - Seguros Constitución";

  const credentialRows = [
    { label: "Usuario", value: safeUsername, isCode: false },
    { label: "Contraseña temporal", value: safeTempPassword, isCode: true },
  ];

  const { html, text } = renderTemplate("welcome-credentials", {
    subject,
    preheader: "Tu póliza está activa y tu cuenta del portal ya fue creada.",
    nombre: safeName,
    codCotiRef: codCotiRef || "",
    producto: safeProduct,
    username: safeUsername,
    tempPassword: safeTempPassword,
    credentialRows,
    loginUrl,
    fallbackUrl: loginUrl,
    fallbackLabel: "Enlace directo:",
  });

  return sendEmailSafely({
    to,
    subject,
    text,
    html,
    context: "EmisionMailer.sendWelcomeCredentialsEmail",
  });
};

export const sendPaymentConfirmedExistingUserEmail = async ({
  to,
  nombre,
  codCotiRef,
  producto,
}) => {
  const loginUrl = buildFrontendUrl("/login");
  const safeName = nombre || "Asegurado";
  const safeProduct = producto || "Seguros Constitución";
  const subject = "Pago confirmado de tu póliza - Seguros Constitución";

  const policyRows = [
    { label: "Producto", value: safeProduct, isCode: false },
    ...(codCotiRef
      ? [{ label: "Referencia", value: codCotiRef, isCode: false }]
      : []),
  ];

  const { html, text } = renderTemplate("payment-confirmed", {
    subject,
    preheader: "Confirmamos el pago de tu nueva póliza.",
    nombre: safeName,
    codCotiRef: codCotiRef || "",
    producto: safeProduct,
    policyRows,
    loginUrl,
    fallbackUrl: loginUrl,
    fallbackLabel: "Enlace directo:",
  });

  return sendEmailSafely({
    to,
    subject,
    text,
    html,
    context: "EmisionMailer.sendPaymentConfirmedExistingUserEmail",
  });
};

export default {
  isEmailAllowed,
  sendPasswordResetEmail,
  sendWelcomeCredentialsEmail,
  sendPaymentConfirmedExistingUserEmail,
};
