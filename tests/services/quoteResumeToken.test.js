import { describe, test, expect, beforeEach, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "../../src/middlewares/authMiddleware.js";
import {
  QUOTE_RESUME_PURPOSE,
  getQuoteValidityDays,
  getQuoteResumeTtl,
  isQuoteExpired,
  signQuoteResumeToken,
  verifyQuoteResumeToken,
  buildQuoteResumeUrl,
  createQuoteResumeLink,
} from "../../src/services/quoteResumeToken.js";

describe("quoteResumeToken - Firma, validación (10 días) y expiración de cotizaciones", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.QUOTE_VALIDITY_DAYS;
    delete process.env.QUOTE_RESUME_TTL;
    delete process.env.FRONTEND_BASE_PATH;
    process.env.FRONTEND_URL = "https://portal.example.com/";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("debe usar 10 días de validez y TTL '10d' por defecto", () => {
    expect(getQuoteValidityDays()).toBe(10);
    expect(getQuoteResumeTtl()).toBe("10d");
  });

  test("createQuoteResumeLink debe firmar token con purpose quote_emission y armar URL limpia", () => {
    const link = createQuoteResumeLink({
      codCoti: 123,
      codProd: "1007",
      email: "Cliente@Correo.com",
    });

    expect(link.validityDays).toBe(10);
    expect(link.expiresIn).toBe("10d");
    expect(link.url).toBe(
      `https://portal.example.com/portal/emitir/${encodeURIComponent(link.token)}`,
    );

    const verified = verifyQuoteResumeToken(link.token);
    expect(verified.valid).toBe(true);
    expect(verified.reason).toBeNull();
    expect(verified.payload).toMatchObject({
      codCoti: 123,
      codProd: "1007",
      email: "cliente@correo.com",
      purpose: QUOTE_RESUME_PURPOSE,
    });
  });

  test("verifyQuoteResumeToken debe rechazar token ausente, alterado o con otro propósito", () => {
    expect(verifyQuoteResumeToken("")).toEqual({
      valid: false,
      reason: "INVALID_TOKEN",
      payload: null,
    });

    expect(verifyQuoteResumeToken("token-alterado")).toEqual({
      valid: false,
      reason: "INVALID_TOKEN",
      payload: null,
    });

    const wrongPurpose = jwt.sign(
      { codCoti: 123, purpose: "password_reset" },
      getJwtSecret(),
      { expiresIn: "1d" },
    );
    expect(verifyQuoteResumeToken(wrongPurpose)).toEqual({
      valid: false,
      reason: "INVALID_TOKEN",
      payload: null,
    });
  });

  test("verifyQuoteResumeToken debe detectar token expirado con reason EXPIRED", () => {
    const expiredToken = jwt.sign(
      { codCoti: 123, codProd: "1010", purpose: QUOTE_RESUME_PURPOSE },
      getJwtSecret(),
      { expiresIn: -10 },
    );

    expect(verifyQuoteResumeToken(expiredToken)).toEqual({
      valid: false,
      reason: "EXPIRED",
      payload: null,
    });
  });

  test("signQuoteResumeToken debe validar codCoti numérico positivo", () => {
    expect(() => signQuoteResumeToken({ codCoti: 0 })).toThrow();
    expect(() => signQuoteResumeToken({ codCoti: "abc" })).toThrow();
  });

  test("isQuoteExpired debe marcar vencida si STSCOT='VEN' o supera 10 días", () => {
    const now = new Date("2026-12-20T12:00:00Z");

    expect(
      isQuoteExpired({
        stscot: "VEN",
        fechaCrea: "2026-12-19T12:00:00Z",
        now,
      }),
    ).toBe(true);

    expect(
      isQuoteExpired({
        stscot: "VAL",
        fechaCrea: "2026-12-09T11:59:59Z", // 10 días + 1 seg
        now,
      }),
    ).toBe(true);

    expect(
      isQuoteExpired({
        stscot: "VAL",
        fechaCrea: "2026-12-10T12:00:00Z", // exactamente 10 días
        now,
      }),
    ).toBe(false);

    expect(
      isQuoteExpired({
        stscot: "VAL",
        fechaCrea: "2026-12-15T12:00:00Z", // 5 días
        now,
      }),
    ).toBe(false);
  });

  test("buildQuoteResumeUrl debe respetar baseHref '/portal/' sin duplicarlo", () => {
    delete process.env.FRONTEND_URL;
    expect(buildQuoteResumeUrl("abc.def")).toBe(
      "http://localhost:4200/portal/emitir/abc.def",
    );

    process.env.FRONTEND_URL = "https://portal.example.com/portal/";
    expect(buildQuoteResumeUrl("abc.def")).toBe(
      "https://portal.example.com/portal/emitir/abc.def",
    );

    process.env.FRONTEND_URL = "https://portal.example.com";
    process.env.FRONTEND_BASE_PATH = "";
    expect(buildQuoteResumeUrl("abc.def")).toBe(
      "https://portal.example.com/emitir/abc.def",
    );
  });
});
