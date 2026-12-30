import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import nodemailer from "nodemailer";
import { LOGO_CID, LOGO_FILENAME } from "../../src/mail/mailConfig.js";
import { clearTemplateCache } from "../../src/mail/templateEngine.js";
import {
  sendPasswordResetEmail,
  sendWelcomeCredentialsEmail,
  sendPaymentConfirmedExistingUserEmail,
} from "../../src/mail/index.js";
import mailerFacade from "../../src/utils/mailer.js";

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(),
  },
}));

describe("Mail Templates - Auth y Emisión", () => {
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
    process.env.FRONTEND_URL = "http://localhost:4200";
    process.env.FRONTEND_BASE_PATH = "/portal";
    delete process.env.EMAIL_LOGO_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("[S001-MAE] sendPasswordResetEmail debería usar /portal/?reset_token=, CID inline y escapar XSS", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<reset-1>" });

    const res = await sendPasswordResetEmail({
      to: "ana@constitucion.com",
      nombre: '<script>alert("x")</script> Ana',
      resetToken: "tok/123+abc",
    });

    const expectedUrl =
      "http://localhost:4200/portal/?reset_token=tok%2F123%2Babc";
    expect(res).toEqual({
      sent: true,
      messageId: "<reset-1>",
      resetUrl: expectedUrl,
    });

    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.subject).toBe(
      "Recuperación de Contraseña - Seguros Constitución",
    );
    expect(payload.html).toContain(`src="cid:${LOGO_CID}"`);
    expect(payload.html).toContain(expectedUrl);
    expect(payload.html).toContain("Restablecer mi Contraseña");
    expect(payload.html).toContain(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Ana",
    );
    expect(payload.html).not.toContain("<script>");
    expect(payload.text).toContain(expectedUrl);
    expect(payload.attachments).toHaveLength(1);
    expect(payload.attachments[0]).toMatchObject({
      cid: LOGO_CID,
      filename: LOGO_FILENAME,
      contentDisposition: "inline",
    });
  });

  test("[S002-MAE] fachada src/utils/mailer.js debería respetar bloqueo EMAIL_WHITELIST y retornar resetUrl", async () => {
    const res = await mailerFacade.sendPasswordResetEmail({
      to: "externo@gmail.com",
      nombre: "Externo",
      resetToken: "tok-blocked",
    });

    expect(res.sent).toBe(false);
    expect(res.blocked).toBe(true);
    expect(res.resetUrl).toBe(
      "http://localhost:4200/portal/?reset_token=tok-blocked",
    );
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  test("[S003-MAE] sendWelcomeCredentialsEmail debería enlazar a /portal/login, mostrar credenciales y escapar HTML", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<welcome-1>" });

    const res = await sendWelcomeCredentialsEmail({
      to: "luis@constitucion.com",
      nombre: "Luis & <b>Co</b>",
      username: "V12345678",
      tempPassword: "TMP-PASS<1>",
      codCotiRef: "1007-200",
      producto: "Salud <HCM>",
    });

    expect(res).toEqual({ sent: true, messageId: "<welcome-1>" });

    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain("http://localhost:4200/portal/login");
    expect(payload.html).toContain("V12345678");
    expect(payload.html).toContain("TMP-PASS&lt;1&gt;");
    expect(payload.html).toContain("1007-200");
    expect(payload.html).toContain("Luis &amp; &lt;b&gt;Co&lt;/b&gt;");
    expect(payload.html).toContain("Salud &lt;HCM&gt;");
    expect(payload.html).toContain(`src="cid:${LOGO_CID}"`);
    expect(payload.text).toContain("TMP-PASS<1>");
    expect(payload.text).toContain("http://localhost:4200/portal/login");
    expect(payload.attachments).toHaveLength(1);
  });

  test("[S004-MAE] sendPaymentConfirmedExistingUserEmail debería enlazar a /portal/login y renderizar resumen", async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: "<pay-1>" });

    const res = await sendPaymentConfirmedExistingUserEmail({
      to: "maria@constitucion.com",
      nombre: "María",
      codCotiRef: "1010-55",
      producto: "Servicios Funerarios",
    });

    expect(res).toEqual({ sent: true, messageId: "<pay-1>" });

    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain("http://localhost:4200/portal/login");
    expect(payload.html).toContain("Servicios Funerarios");
    expect(payload.html).toContain("1010-55");
    expect(payload.html).toContain("Ir al Portal");
    expect(payload.text).toContain("Servicios Funerarios");
    expect(payload.text).toContain("http://localhost:4200/portal/login");
    expect(payload.attachments).toHaveLength(1);
  });

  test("[S005-MAE] EMAIL_LOGO_URL debería reemplazar CID y omitir adjunto inline", async () => {
    process.env.EMAIL_LOGO_URL = "https://cdn.ejemplo.com/logo.png";
    sendMailMock.mockResolvedValueOnce({ messageId: "<cdn-1>" });

    const res = await sendPaymentConfirmedExistingUserEmail({
      to: "maria@constitucion.com",
      nombre: "María",
      codCotiRef: "1010-55",
      producto: "Servicios Funerarios",
    });

    expect(res.sent).toBe(true);
    const payload = sendMailMock.mock.calls[0][0];
    expect(payload.html).toContain(
      'src="https://cdn.ejemplo.com/logo.png"',
    );
    expect(payload.html).not.toContain(`cid:${LOGO_CID}`);
    expect(payload.attachments).toBeUndefined();
  });
});
