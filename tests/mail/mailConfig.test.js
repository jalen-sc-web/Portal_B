import { describe, test, expect, afterEach } from "vitest";
import {
  LOGO_CID,
  isEmailAllowed,
  buildFrontendUrl,
  getFrontendBaseUrl,
  getEmailLogoSource,
  getMailerConfig,
} from "../../src/mail/mailConfig.js";

describe("mailConfig - configuración centralizada del mailer", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("[S001-MCFG] isEmailAllowed debería permitir todo cuando la lista está vacía, indefinida o es '*'", () => {
    expect(isEmailAllowed("user@cualquiera.com", "")).toBe(true);
    expect(isEmailAllowed("user@cualquiera.com", "*")).toBe(true);
    expect(isEmailAllowed("user@cualquiera.com", undefined)).toBe(true);
  });

  test("[S002-MCFG] isEmailAllowed debería validar exactos y comodines (*@dominio, @dominio, *.dominio)", () => {
    const whitelist = "dev@empresa.com, *@constitucion.com, @seguros.com, *.qa.local";
    expect(isEmailAllowed("DEV@EMPRESA.COM", whitelist)).toBe(true);
    expect(isEmailAllowed("ana@constitucion.com", whitelist)).toBe(true);
    expect(isEmailAllowed("luis@seguros.com", whitelist)).toBe(true);
    expect(isEmailAllowed("test@qa.local", whitelist)).toBe(true);
    expect(isEmailAllowed("test@app.qa.local", whitelist)).toBe(true);
    expect(isEmailAllowed("externo@gmail.com", whitelist)).toBe(false);
    expect(isEmailAllowed("", whitelist)).toBe(false);
    expect(isEmailAllowed(null, whitelist)).toBe(false);
  });

  test("[S003-MCFG] buildFrontendUrl debería aplicar /portal por defecto sin duplicarlo", () => {
    process.env.FRONTEND_URL = "http://localhost:4200";
    delete process.env.FRONTEND_BASE_PATH;

    expect(getFrontendBaseUrl()).toBe("http://localhost:4200/portal");
    expect(buildFrontendUrl("/login")).toBe("http://localhost:4200/portal/login");
    expect(buildFrontendUrl("?reset_token=abc")).toBe(
      "http://localhost:4200/portal/?reset_token=abc",
    );
    expect(buildFrontendUrl("")).toBe("http://localhost:4200/portal");

    process.env.FRONTEND_URL = "https://portal.ejemplo.com/portal/";
    process.env.FRONTEND_BASE_PATH = "/portal";
    expect(buildFrontendUrl("/emitir/tok")).toBe(
      "https://portal.ejemplo.com/portal/emitir/tok",
    );
  });

  test("[S004-MCFG] buildFrontendUrl debería soportar FRONTEND_BASE_PATH vacío", () => {
    process.env.FRONTEND_URL = "https://mi-dominio.com/";
    process.env.FRONTEND_BASE_PATH = "";

    expect(getFrontendBaseUrl()).toBe("https://mi-dominio.com");
    expect(buildFrontendUrl("/login")).toBe("https://mi-dominio.com/login");
    expect(buildFrontendUrl("?reset_token=xyz")).toBe(
      "https://mi-dominio.com/?reset_token=xyz",
    );
  });

  test("[S005-MCFG] getEmailLogoSource debería usar CID inline por defecto y respetar EMAIL_LOGO_URL", () => {
    delete process.env.EMAIL_LOGO_URL;
    expect(getEmailLogoSource()).toEqual({
      src: `cid:${LOGO_CID}`,
      useCid: true,
      cid: LOGO_CID,
    });

    process.env.EMAIL_LOGO_URL = "  https://cdn.ejemplo.com/logo.png  ";
    expect(getEmailLogoSource()).toEqual({
      src: "https://cdn.ejemplo.com/logo.png",
      useCid: false,
      cid: LOGO_CID,
    });
  });

  test("[S006-MCFG] getMailerConfig debería leer variables de entorno dinámicamente", () => {
    process.env.SMTP_HOST = "smtp.custom.test";
    process.env.SMTP_PORT = "465";
    process.env.SMTP_SECURE = "false";
    process.env.SMTP_USER = "user@test.com";
    process.env.SMTP_PASS = "secret";
    process.env.EMAIL_LOGO_URL = "https://cdn.ejemplo.com/logo.png";

    const cfg = getMailerConfig();
    expect(cfg.host).toBe("smtp.custom.test");
    expect(cfg.port).toBe(465);
    expect(cfg.secure).toBe(true);
    expect(cfg.user).toBe("user@test.com");
    expect(cfg.logoUrl).toBe("https://cdn.ejemplo.com/logo.png");
  });
});
