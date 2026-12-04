import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/config/database.js", () => ({
  getAcselConnection: vi.fn(),
  getPortalConnection: vi.fn(),
  acselTable: (t) => `CONSSEG.${t}`,
  portalTable: (t) => `WEBPORTAL.${t}`,
}));

import { getAcselConnection } from "../../src/config/database.js";
import coreEmissionAdapter from "../../src/services/emision/coreEmissionAdapter.js";

describe("CoreEmissionAdapter", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: "test" };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  test("debería generar respuesta MOCK coherente cuando EMISION_MODE=MOCK", async () => {
    process.env.EMISION_MODE = "MOCK";

    const res = await coreEmissionAdapter.emitirEnCore({
      codEmi: 42,
      codProd: "1007",
      payloadCore: { prima: 185.5, codOfiEmi: "100101" },
    });

    expect(res.modoEmision).toBe("MOCK");
    expect(res.idecotCore).toBe(900000042);
    expect(res.idepol).toBe(800000042);
    expect(res.numpol).toBe(42);
    expect(res.numRecibo).toBe("MOCK-000042");
    expect(res.montoRecibo).toBe(185.5);
    expect(res.stspol).toBe("ACT");
  });

  test("debería lanzar 501 si EMISION_MODE=ORACLE usa procedure PLACEHOLDER", async () => {
    process.env.EMISION_MODE = "ORACLE";
    delete process.env.EMISION_CORE_PROC_1007;
    delete process.env.EMISION_CORE_PROC_DEFAULT;

    await expect(
      coreEmissionAdapter.emitirEnCore({
        codEmi: 10,
        codProd: "1007",
        payloadCore: { prima: 100 },
      }),
    ).rejects.toMatchObject({ statusCode: 501, isOperational: true });
  });

  test("debería traducir ORA-20001 de CONSSEG a error operativo 422", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1007 = "CONSSEG.PKG_REAL.EMITIR_HCM";

    const mockConn = {
      execute: vi.fn().mockRejectedValue({
        errorNum: 20001,
        message: "ORA-20001: La edad del titular supera el máximo permitido\nORA-06512",
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getAcselConnection.mockResolvedValue(mockConn);

    await expect(
      coreEmissionAdapter.emitirEnCore({
        codEmi: 11,
        codProd: "1007",
        payloadCore: { prima: 120 },
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      isOperational: true,
      message: "La edad del titular supera el máximo permitido",
    });
    expect(mockConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería mapear binds OUT cuando ORACLE responde exitosamente", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1010 = "CONSSEG.PKG_REAL.EMITIR_FUN";

    const mockConn = {
      execute: vi.fn().mockResolvedValue({
        outBinds: {
          p_idecot: 551,
          p_idepol: 7788,
          p_numfinanc: null,
          p_codprod: "1010",
          p_codofiemi: "100101",
          p_numpol: 9012,
          p_ideop: 3344,
          p_stspol: "ACT",
          p_numrecibo: "REC-9012",
          p_mtorecibo: 75.25,
          p_codmoneda: "USD",
        },
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getAcselConnection.mockResolvedValue(mockConn);

    const res = await coreEmissionAdapter.emitirEnCore({
      codEmi: 12,
      codProd: "1010",
      payloadCore: { prima: 75.25 },
    });

    expect(res.modoEmision).toBe("ORACLE");
    expect(res.idecotCore).toBe(551);
    expect(res.idepol).toBe(7788);
    expect(res.numRecibo).toBe("REC-9012");
    expect(res.montoRecibo).toBe(75.25);
    expect(mockConn.close).toHaveBeenCalledTimes(1);
  });
});
