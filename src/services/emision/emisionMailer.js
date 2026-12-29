import { sendEmailSafely } from "../../mail/mailTransport.js";
import {
  sendWelcomeCredentialsEmail,
  sendPaymentConfirmedExistingUserEmail,
} from "../../mail/index.js";

export {
  sendWelcomeCredentialsEmail,
  sendPaymentConfirmedExistingUserEmail,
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
  const primaFmt =
    prima != null && Number.isFinite(Number(prima))
      ? `USD ${Number(prima).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : "—";
  const sumaFmt =
    sumaAseg != null && Number.isFinite(Number(sumaAseg))
      ? `USD ${Number(sumaAseg).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : "—";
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

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f4f6fa; margin: 0; padding: 20px; color: #1e3354; }
        .card { max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 32px; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
        .logo { font-size: 20px; font-weight: bold; color: #1f3c6e; margin-bottom: 24px; }
        h1 { font-size: 20px; color: #1f3c6e; margin-top: 0; }
        p { font-size: 14px; line-height: 1.6; color: #526077; }
        .box { background: #f1f6fc; border: 1px solid #c9d9ee; border-radius: 10px; padding: 16px; margin: 18px 0; }
        .box p { margin: 0 0 6px 0; font-size: 13px; color: #1e3354; }
        .box p:last-child { margin-bottom: 0; }
        .btn { display: inline-block; background-color: #103a71; color: #ffffff !important; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: bold; font-size: 14px; margin: 18px 0; }
        .footer { margin-top: 28px; font-size: 11px; color: #8e9bb0; border-top: 1px solid #edf1f7; padding-top: 16px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="logo">Seguros Constitución</div>
        <h1>Continúa la emisión de tu cotización</h1>
        <p>Hola <strong>${safeName}</strong>,</p>
        <p>Tienes una cotización vigente lista para completar los datos oficiales e iniciar la emisión de tu póliza${hasPdf ? " (adjuntamos el detalle en PDF)" : ""}:</p>
        <div class="box">
          <p><strong>Referencia:</strong> ${safeRef}</p>
          <p><strong>Producto:</strong> ${safeProduct}</p>
          <p><strong>Plan:</strong> ${safePlan}</p>
          <p><strong>Suma asegurada:</strong> ${sumaFmt}</p>
          <p><strong>Prima total:</strong> ${primaFmt}</p>
        </div>
        <p>Este enlace y tu cotización tienen una vigencia de <strong>${validityDays} días</strong> a partir de su creación.</p>
        <div style="text-align: center;">
          <a href="${resumeUrl}" class="btn" target="_blank">Continuar emisión</a>
        </div>
        <div class="footer">
          Seguros Constitución · Tu confianza nos mueve.<br>
          Si tienes problemas con el botón, copia y pega este enlace en tu navegador:<br>
          <a href="${resumeUrl}" style="color: #1f3c6e; word-break: break-all;">${resumeUrl}</a>
        </div>
      </div>
    </body>
    </html>
  `;

  const text = `Hola ${safeName},\n\nPuedes continuar la emisión de tu cotización ${safeRef} (${safeProduct} - ${safePlan}).\nSuma asegurada: ${sumaFmt}\nPrima total: ${primaFmt}\nValidez: ${validityDays} días.\n\nIngresa aquí para completar tus datos y emitir: ${resumeUrl}`;

  return sendEmailSafely({
    to,
    subject: `Continúa la emisión de tu cotización ${codCotiRef || ""} - Seguros Constitución`,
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
  const formatUsd = (val) =>
    val != null && Number.isFinite(Number(val))
      ? `$${Number(val).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : "—";

  const formatFechaEs = (fechaCrea) => {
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

  // Agrupar cotizaciones por producto (HCM, Servicios Funerarios, etc.)
  const groups = new Map();
  for (const q of quotes) {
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

  const sectionsHtml = Array.from(groups.entries())
    .map(([prodName, items]) => {
      const countLabel =
        items.length === 1 ? "1 cotización" : `${items.length} cotizaciones`;
      const rowsHtml = items
        .map((q) => {
          const ref = q.codCotiRef || "—";
          const plan = q.nombrePlan || "Plan cotizado";
          const fechaEs = formatFechaEs(q.fechaCrea);
          const daysVal = q.daysLeft ?? validityDays;
          const daysLabel = daysVal === 1 ? "1 día" : `${daysVal} días`;
          return `
            <tr>
              <td style="padding: 10px 8px; border-bottom: 1px solid #e3ebf5; font-size: 12px; color: #1e3354; vertical-align: middle;">
                <div style="font-weight: 700; color: #103a71;">${plan}</div>
                <div style="font-size: 11px; color: #526077;">Ref. ${ref}${fechaEs ? ` · ${fechaEs}` : ""}</div>
              </td>
              <td style="padding: 10px 8px; border-bottom: 1px solid #e3ebf5; font-size: 12px; color: #526077; white-space: nowrap; vertical-align: middle;">
                ${daysLabel}
              </td>
              <td style="padding: 10px 8px; border-bottom: 1px solid #e3ebf5; font-size: 12px; color: #1e3354; text-align: right; white-space: nowrap; vertical-align: middle;">
                ${formatUsd(q.sumaAseg)}
              </td>
              <td style="padding: 10px 8px; border-bottom: 1px solid #e3ebf5; font-size: 12px; font-weight: 700; color: #103a71; text-align: right; white-space: nowrap; vertical-align: middle;">
                ${formatUsd(q.prima)}
              </td>
              <td style="padding: 10px 8px; border-bottom: 1px solid #e3ebf5; text-align: right; white-space: nowrap; vertical-align: middle;">
                <a href="${q.resumeUrl}" target="_blank" style="display: inline-block; background-color: #103a71; color: #ffffff !important; padding: 7px 14px; border-radius: 6px; text-decoration: none; font-weight: 700; font-size: 11px;">Emitir</a>
              </td>
            </tr>
          `;
        })
        .join("\n");

      return `
        <div style="margin-top: 20px;">
          <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 6px;">
            <tr>
              <td style="font-size: 14px; font-weight: 800; color: #103a71;">${prodName}</td>
              <td align="right" style="font-size: 11px; font-weight: 600; color: #6d93c1;">${countLabel}</td>
            </tr>
          </table>
          <table cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse: collapse; border: 1px solid #dce7f5; border-radius: 8px; overflow: hidden;">
            <thead>
              <tr style="background-color: #eef4fc;">
                <th align="left" style="padding: 9px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #103a71; border-bottom: 1px solid #c9d9ee;">Plan / Referencia</th>
                <th align="left" style="padding: 9px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #103a71; border-bottom: 1px solid #c9d9ee; white-space: nowrap;">Vigencia</th>
                <th align="right" style="padding: 9px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #103a71; border-bottom: 1px solid #c9d9ee; white-space: nowrap;">Suma aseg.</th>
                <th align="right" style="padding: 9px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #103a71; border-bottom: 1px solid #c9d9ee; white-space: nowrap;">Prima</th>
                <th align="right" style="padding: 9px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #103a71; border-bottom: 1px solid #c9d9ee; white-space: nowrap;">Acción</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      `;
    })
    .join("\n");

  const textSections = Array.from(groups.entries()).map(([prodName, items]) => {
    const lines = items.map((q) => {
      const daysVal = q.daysLeft ?? validityDays;
      const daysLabel = daysVal === 1 ? "1 día" : `${daysVal} días`;
      const fechaEs = formatFechaEs(q.fechaCrea);
      return `  - ${q.nombrePlan || "Plan"} (Ref. ${q.codCotiRef || "—"}${fechaEs ? ` · ${fechaEs}` : ""}) | Vigencia: ${daysLabel} | Suma: ${formatUsd(q.sumaAseg)} | Prima: ${formatUsd(q.prima)}\n    Emitir: ${q.resumeUrl}`;
    });
    return `${prodName}:\n${lines.join("\n")}`;
  });

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f4f6fa; margin: 0; padding: 20px; color: #1e3354; }
        .card { max-width: 680px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 28px; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
        .logo { font-size: 19px; font-weight: bold; color: #1f3c6e; margin-bottom: 18px; }
        h1 { font-size: 19px; color: #1f3c6e; margin: 0 0 8px 0; }
        p { font-size: 13px; line-height: 1.5; color: #526077; margin: 0 0 10px 0; }
        .footer { margin-top: 24px; font-size: 11px; color: #8e9bb0; border-top: 1px solid #edf1f7; padding-top: 14px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="logo">Seguros Constitución</div>
        <h1>Tus cotizaciones vigentes</h1>
        <p>Hola <strong>${safeName}</strong>, estas son tus cotizaciones pendientes y válidas (máximo <strong>${validityDays} días</strong> desde su creación):</p>
        ${sectionsHtml}
        <div class="footer">
          Seguros Constitución · Tu confianza nos mueve.<br>
          Si no solicitaste este correo, puedes ignorarlo de forma segura.
        </div>
      </div>
    </body>
    </html>
  `;

  const text = `Hola ${safeName},\n\nTus cotizaciones pendientes y vigentes (validez ${validityDays} días):\n\n${textSections.join("\n\n")}\n\nSeguros Constitución.`;

  return sendEmailSafely({
    to,
    subject: "Tus cotizaciones vigentes listas para emitir - Seguros Constitución",
    text,
    html,
    context: "EmisionMailer.sendPendingQuotesDigestEmail",
  });
};

export default {
  sendWelcomeCredentialsEmail,
  sendPaymentConfirmedExistingUserEmail,
  sendQuoteResumeEmail,
  sendPendingQuotesDigestEmail,
};
