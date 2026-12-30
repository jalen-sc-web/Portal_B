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

export const formatUsd = (val, prefix = "$") =>
  val != null && Number.isFinite(Number(val))
    ? `${prefix}${Number(val).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : "—";

export const formatFechaEs = (fechaCrea) => {
  if (!fechaCrea) return "";
  const d = fechaCrea instanceof Date ? fechaCrea : new Date(fechaCrea);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
};

export const buildPendingQuotesGroups = (quotes = [], validityDays = 10) => {
  const groups = new Map();

  for (const q of Array.isArray(quotes) ? quotes : []) {
    const prodName =
      q.producto ||
      (String(q.codProd || "") === "1010"
        ? "Servicios Funerarios"
        : "Salud HCM");
    if (!groups.has(prodName)) {
      groups.set(prodName, []);
    }
    groups.get(prodName).push(q);
  }

  return Array.from(groups.entries()).map(([productName, items]) => ({
    productName,
    countLabel:
      items.length === 1 ? "1 cotización" : `${items.length} cotizaciones`,
    items: items.map((q) => {
      const daysVal = q.daysLeft ?? validityDays;
      return {
        ref: q.codCotiRef || "—",
        plan: q.nombrePlan || "Plan cotizado",
        fechaEs: formatFechaEs(q.fechaCrea),
        daysLabel: daysVal === 1 ? "1 día" : `${daysVal} días`,
        sumaFmt: formatUsd(q.sumaAseg, "$"),
        primaFmt: formatUsd(q.prima, "$"),
        resumeUrl: q.resumeUrl || "",
      };
    }),
  }));
};

export const sendQuoteResumeEmail = async ({
  to,
  nombre,
  codCotiRef,
  producto,
  nombrePlan,
  prima,
  sumaAseg,
  resumeUrl,
  validityDays = 10,
  pdfBuffer = null,
  pdfFilename = null,
}) => {
  const safeName = nombre || "Asegurado";
  const safeProduct = producto || "Seguros Constitución";
  const safePlan = nombrePlan || "Plan cotizado";
  const safeRef = codCotiRef || "—";
  const primaFmt = formatUsd(prima, "USD ");
  const sumaFmt = formatUsd(sumaAseg, "USD ");
  const hasPdf = Buffer.isBuffer(pdfBuffer) && pdfBuffer.length > 0;
  const attachments = hasPdf
    ? [
        {
          filename: pdfFilename || "cotizacion.pdf",
          content: pdfBuffer,
          contentType: "application/pdf",
        },
      ]
    : [];

  const subject = `Continúa la emisión de tu cotización ${codCotiRef || ""} - Seguros Constitución`;
  const quoteRows = [
    { label: "Referencia", value: safeRef, isCode: false },
    { label: "Producto", value: safeProduct, isCode: false },
    { label: "Plan", value: safePlan, isCode: false },
    { label: "Suma asegurada", value: sumaFmt, isCode: false },
    { label: "Prima total", value: primaFmt, isCode: false },
  ];

  const { html, text } = renderTemplate("quote-resume", {
    subject,
    preheader: `Continúa la emisión de tu cotización ${safeRef}.`,
    nombre: safeName,
    codCotiRef: safeRef,
    producto: safeProduct,
    nombrePlan: safePlan,
    sumaFmt,
    primaFmt,
    validityDays,
    hasPdf,
    quoteRows,
    resumeUrl,
    fallbackUrl: resumeUrl,
  });

  return sendEmailSafely({
    to,
    subject,
    text,
    html,
    context: "EmisionMailer.sendQuoteResumeEmail",
    attachments,
  });
};

export const sendPendingQuotesDigestEmail = async ({
  to,
  nombre,
  quotes = [],
  validityDays = 10,
}) => {
  const safeName = nombre || "Asegurado";
  const groups = buildPendingQuotesGroups(quotes, validityDays);
  const subject =
    "Tus cotizaciones vigentes listas para emitir - Seguros Constitución";

  const { html, text } = renderTemplate("pending-quotes-digest", {
    subject,
    preheader: "Revisa tus cotizaciones vigentes y continúa la emisión en línea.",
    cardMaxWidth: "680px",
    nombre: safeName,
    validityDays,
    groups,
  });

  return sendEmailSafely({
    to,
    subject,
    text,
    html,
    context: "EmisionMailer.sendPendingQuotesDigestEmail",
  });
};

export default {
  isEmailAllowed,
  formatUsd,
  formatFechaEs,
  buildPendingQuotesGroups,
  sendPasswordResetEmail,
  sendWelcomeCredentialsEmail,
  sendPaymentConfirmedExistingUserEmail,
  sendQuoteResumeEmail,
  sendPendingQuotesDigestEmail,
};
