import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import nodemailer from "nodemailer";
import { LOGO_CID, LOGO_FILENAME } from "../../src/mail/mailConfig.js";
import {
  buildInlineAssetAttachments,
  sendEmailSafely,
} from "../../src/mail/mailTransport.js";

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(),
  },
}));

describe("mailTransport - transporte SMTP unificado y adjuntos inline", () => {
  const originalEnv = { ...process.env };
  const sendMailMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    nodemailer.createTransport.mockReturnValue({
      sendMail: sendMailMock,
    });
    process.env.SMTP_USER = "noreply@constitucion.com";
    process.env.SMTP_PASS = "app-password";
    process.env.EMAIL_WHITELIST = "*@constitucion.com";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("[S001-MTR] debería rechazar destinatario vacío sin crear transporte", async () => {
    const res = await sendEmailSafely({
      to: "",
      subject: "Prueba",
      html: "<p>Hola</p>",
      context: "Test",
    });

    expect(res).toEqual({ sent: false, reason: "Correo destino vacío" });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  test("[S002-MTR] debería bloquear envíos fuera de EMAIL_WHITELIST", async () => {
    const res = await sendEmailSafely({
      to: "externo@gmail.com",
      subject: "Prueba",
      html: "<p>Hola</p>",
      context: "Test",
    });

    expect(res.sent).toBe(false);
    expect(res.blocked).toBe(true);
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  test("[S003-MTR] debería retornar error controlado si SMTP no está configurado", async () => {
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    const res = await sendEmailSafely({
      to: "qa@constitucion.com",
      subject: "Prueba",
      html: "<p>Hola</p>",
      context: "Test",
    });

    expect(res).toEqual({ sent: false, reason: "SMTP no configurado" });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  test("[S004-MTR] debería adjuntar el logo CID inline automáticamente cuando el HTML lo referencia", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<msg-1>" });

    const html = `<img src="cid:${LOGO_CID}" alt="Logo" />`;
    const res = await sendEmailSafely({
      to: "qa@constitucion.com",
      subject: "Con logo",
      text: "Con logo",
      html,
      context: "Test",
    });

    expect(res).toEqual({ sent: true, messageId: "<msg-1>" });
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.attachments).toHaveLength(1);
    expect(payload.attachments[0]).toMatchObject({
      filename: LOGO_FILENAME,
      cid: LOGO_CID,
      contentDisposition: "inline",
    });
  });

  test("[S005-MTR] no debería adjuntar el logo CID si el HTML usa URL externa o no lo referencia", () => {
    expect(
      buildInlineAssetAttachments('<img src="https://cdn.ejemplo.com/logo.png" />'),
    ).toEqual([]);
    expect(buildInlineAssetAttachments("<p>Sin imagen</p>")).toEqual([]);
  });

  test("[S006-MTR] debería conservar adjunto PDF y agregar logo CID inline sin colisiones", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<msg-2>" });

    const pdfAttachment = {
      filename: "cotizacion.pdf",
      content: Buffer.from("%PDF-1.4"),
      contentType: "application/pdf",
    };

    const res = await sendEmailSafely({
      to: "qa@constitucion.com",
      subject: "Cotización PDF",
      text: "Adjunto",
      html: `<img src="cid:${LOGO_CID}" /><p>PDF</p>`,
      attachments: [pdfAttachment],
      context: "Test",
    });

    expect(res.sent).toBe(true);
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.attachments).toHaveLength(2);
    expect(payload.attachments[0]).toEqual(pdfAttachment);
    expect(payload.attachments[1]).toMatchObject({
      cid: LOGO_CID,
      contentDisposition: "inline",
    });
  });

  test("[S007-MTR] debería capturar errores SMTP y retornar sent: false con reason y error", async () => {
    sendMailMock.mockRejectedValueOnce(new Error("Connection refused"));

    const res = await sendEmailSafely({
      to: "qa@constitucion.com",
      subject: "Fallo SMTP",
      html: "<p>Hola</p>",
      context: "Test",
    });

    expect(res).toEqual({
      sent: false,
      reason: "Connection refused",
      error: "Connection refused",
    });
  });
});
