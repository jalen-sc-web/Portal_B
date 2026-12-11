import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/config/database.js", () => ({
  getAcselConnection: vi.fn(),
  getPortalConnection: vi.fn(),
  acselTable: (t) => `CONSSEG.${t}`,
  portalTable: (t) => `WEBPORTAL.${t}`,
}));

import paymentVerifier from "../../src/services/emision/paymentVerifier.js";

describe("PaymentVerifier", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: "test" };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  test.each([
    ["PAGADO", true],
    ["PENDIENTE", false],
    ["NO_ENCONTRADO", false],
    ["ERROR", false],
    ["TIMEOUT", false],
  ])("en modo SIMULATED debería responder %s con pagado=%s", async (estado, expectedPaid) => {
    process.env.PAGO_VERIFY_MODE = "SIMULATED";

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 1 },
      simulacion: estado,
    });

    expect(res.estado).toBe(estado);
    expect(res.pagado).toBe(expectedPaid);
    expect(res.modo).toBe("SIMULATED");
  });

  test("en modo SIMULATED sin parámetro simulacion debería usar PENDIENTE por defecto", async () => {
    process.env.PAGO_VERIFY_MODE = "SIMULATED";

    const res = await paymentVerifier.verifyPayment({ emision: { CODEMI: 1 } });
    expect(res.estado).toBe("PENDIENTE");
    expect(res.pagado).toBe(false);
  });

  test("en modo ORACLE debería ignorar simulacion=PAGADO y retornar ERROR si no está configurado", async () => {
    process.env.PAGO_VERIFY_MODE = "ORACLE";
    process.env.PAGO_ORACLE_CONFIGURED = "false";

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 2, IDEPOL: 100 },
      simulacion: "PAGADO",
    });

    expect(res.modo).toBe("ORACLE");
    expect(res.estado).toBe("ERROR");
    expect(res.pagado).toBe(false);
  });
});
