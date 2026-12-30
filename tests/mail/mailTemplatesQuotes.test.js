import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import nodemailer from "nodemailer";
import { LOGO_CID, LOGO_FILENAME } from "../../src/mail/mailConfig.js";
import { clearTemplateCache } from "../../src/mail/templateEngine.js";
import {
  sendQuoteResumeEmail,
  sendPendingQuotesDigestEmail,
  formatFechaEs,
  buildPendingQuotesGroups,
} from "../../src/mail/index.js";
import emisionMailerFacade from "../../src/services/emision/emisionMailer.js";

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(),
  },
}));

describe("Mail Templates - Cotizaciones", () => {
  const originalEnv = { ...process.env };
  const sendMailMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    clearTemplateCache();
    nodemailer.createTransport.mockReturnValue({
      sendMail: sendMailMock,
    });
    process.env.SMTP_USER = "noreply@constitucion.com";
    process.env.SMTP_PASS = "app-password";
    process.env.EMAIL_WHITELIST = "*@constitucion.com";
    delete process.env.EMAIL_LOGO_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("[S001-MQT] sendQuoteResumeEmail debería renderizar datos, CTA, CID inline y escapar XSS", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<quote-1>" });

    const res = await emisionMailerFacade.sendQuoteResumeEmail({
      to: "maria@constitucion.com",
      nombre: '<img src=x onerror="alert(1)"> María',
      codCotiRef: "1007-1124",
      producto: "Salud <HCM>",
      nombrePlan: "CONSTISALUD & PLUS",
      prima: 315,
      sumaAseg: 20000,
      resumeUrl: "http://localhost:4200/portal/emitir/tok-123",
      validityDays: 10,
    });

    expect(res).toEqual({ sent: true, messageId: "<quote-1>" });
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain("1007-1124");
    expect(payload.html).toContain("Salud &lt;HCM&gt;");
    expect(payload.html).toContain("CONSTISALUD &amp; PLUS");
    expect(payload.html).toContain("USD 20,000.00");
    expect(payload.html).toContain("USD 315.00");
    expect(payload.html).toContain("Continuar emisión");
    expect(payload.html).toContain(
      "http://localhost:4200/portal/emitir/tok-123",
    );
    expect(payload.html).toContain(`src="cid:${LOGO_CID}"`);
    expect(payload.html).not.toContain("<img src=x");
    expect(payload.html).not.toContain("adjuntamos el detalle en PDF");
    expect(payload.text).toContain("USD 315.00");
    expect(payload.text).not.toContain("adjuntamos el detalle en PDF");
    expect(payload.attachments).toHaveLength(1);
    expect(payload.attachments[0]).toMatchObject({
      cid: LOGO_CID,
      filename: LOGO_FILENAME,
      contentDisposition: "inline",
    });
  });

  test("[S002-MQT] sendQuoteResumeEmail debería adjuntar PDF junto al logo CID inline", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<quote-pdf-1>" });
    const pdfBuffer = Buffer.from("%PDF-1.4\ncontenido");

    const res = await sendQuoteResumeEmail({
      to: "maria@constitucion.com",
      nombre: "María",
      codCotiRef: "1007-1124",
      producto: "Salud HCM",
      nombrePlan: "Plan A",
      prima: 315,
      sumaAseg: 20000,
      resumeUrl: "http://localhost:4200/portal/emitir/tok-123",
      pdfBuffer,
      pdfFilename: "cotizacion-1007-1124.pdf",
    });

    expect(res.sent).toBe(true);
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain("adjuntamos el detalle en PDF");
    expect(payload.text).toContain("adjuntamos el detalle en PDF");
    expect(payload.attachments).toHaveLength(2);
    expect(payload.attachments[0]).toEqual({
      filename: "cotizacion-1007-1124.pdf",
      content: pdfBuffer,
      contentType: "application/pdf",
    });
    expect(payload.attachments[1]).toMatchObject({
      cid: LOGO_CID,
      contentDisposition: "inline",
    });
  });

  test("[S003-MQT] sendPendingQuotesDigestEmail debería separar productos en tablas distintas y formatear fecha en español", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<digest-1>" });

    const fechaEjemplo = "2026-12-29T12:00:00";
    expect(formatFechaEs(fechaEjemplo)).toBe("martes, 29 de diciembre de 2026");

    const quotes = [
      {
        codCotiRef: "1010-1138",
        codProd: "1010",
        producto: "Servicios Funerarios",
        nombrePlan: "1.000$ TITULAR SOLO",
        prima: 21,
        sumaAseg: 1000,
        daysLeft: 10,
        fechaCrea: fechaEjemplo,
        resumeUrl: "http://localhost:4200/portal/emitir/f1",
      },
      {
        codCotiRef: "1007-1124",
        codProd: "1007",
        producto: "Salud HCM",
        nombrePlan: "CONSTISALUD 20K",
        prima: 315,
        sumaAseg: 20000,
        daysLeft: 1,
        fechaCrea: fechaEjemplo,
        resumeUrl: "http://localhost:4200/portal/emitir/h1",
      },
      {
        codCotiRef: "1010-1137",
        codProd: "1010",
        nombrePlan: "3.000$ <FAMILIAR>",
        prima: 34,
        sumaAseg: 3000,
        daysLeft: 9,
        fechaCrea: fechaEjemplo,
        resumeUrl: "http://localhost:4200/portal/emitir/f2",
      },
    ];

    const groups = buildPendingQuotesGroups(quotes, 10);
    expect(groups).toHaveLength(2);
    expect(groups[0].productName).toBe("Servicios Funerarios");
    expect(groups[0].countLabel).toBe("2 cotizaciones");
    expect(groups[1].productName).toBe("Salud HCM");
    expect(groups[1].countLabel).toBe("1 cotización");

    const res = await sendPendingQuotesDigestEmail({
      to: "carlos@constitucion.com",
      nombre: "Carlos",
      quotes,
      validityDays: 10,
    });

    expect(res).toEqual({ sent: true, messageId: "<digest-1>" });
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain("max-width: 680px");
    expect(payload.html).toContain("Servicios Funerarios");
    expect(payload.html).toContain("2 cotizaciones");
    expect(payload.html).toContain("Salud HCM");
    expect(payload.html).toContain("1 cotización");
    expect(payload.html).toContain("martes, 29 de diciembre de 2026");
    expect(payload.html).toContain("1 día");
    expect(payload.html).toContain("3.000$ &lt;FAMILIAR&gt;");
    expect(payload.html).toContain(`src="cid:${LOGO_CID}"`);
    expect(payload.text).toContain("Servicios Funerarios");
    expect(payload.text).toContain("2 cotizaciones");
    expect(payload.text).toContain("Salud HCM");
    expect(payload.text).toContain("1 cotización");
    expect(payload.text).toContain("martes, 29 de diciembre de 2026");
    expect(payload.text).toContain("http://localhost:4200/portal/emitir/h1");
    expect(payload.attachments).toHaveLength(1);

    const funIdx = payload.html.indexOf("Servicios Funerarios");
    const hcmIdx = payload.html.indexOf("Salud HCM");
    const refFun2Idx = payload.html.indexOf("1010-1137");
    expect(funIdx).toBeLessThan(hcmIdx);
    expect(refFun2Idx).toBeLessThan(hcmIdx);
  });

  test("[S004-MQT] sendPendingQuotesDigestEmail debería manejar arreglo vacío sin fallar", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<digest-empty>" });

    const res = await sendPendingQuotesDigestEmail({
      to: "carlos@constitucion.com",
      nombre: "Carlos",
      quotes: [],
      validityDays: 10,
    });

    expect(res.sent).toBe(true);
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain(
      "No tienes cotizaciones vigentes pendientes por emitir en este momento.",
    );
    expect(payload.text).toContain(
      "No tienes cotizaciones vigentes pendientes por emitir en este momento.",
    );
  });
});
