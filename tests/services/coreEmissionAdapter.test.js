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

  test("debería traducir ORA-20230 de EMITIR_FUN a error operativo 422", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1010 = "WEBPORTAL.PR_PORTAL.EMITIR_FUN";

    const mockConn = {
      execute: vi.fn().mockRejectedValue({
        errorNum: 20230,
        message: "ORA-20230: PASO [VALIDACION $.asegurados FUN]: El plan funerario familiar admite máximo 6 asegurados.",
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getAcselConnection.mockResolvedValue(mockConn);

    await expect(
      coreEmissionAdapter.emitirEnCore({
        codEmi: 13,
        codProd: "1010",
        payloadCore: { prima: 75.25 },
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      isOperational: true,
      message: "El plan funerario familiar admite máximo 6 asegurados.",
    });
    expect(mockConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería mapear binds IN OUT de PR_PORTAL.EMITIR_FUN y enriquecer desde CONSSEG.POLIZA y CONSSEG.RECIBO", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1010 = "WEBPORTAL.PR_PORTAL.EMITIR_FUN";

    const mockConn = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({
          outBinds: {
            nidepol: 7788,
            nnumfinanc: null,
          },
        })
        .mockResolvedValueOnce({
          outBinds: {
            p_ideop: 267484566,
            p_stspol: "ACT",
          },
        })
        .mockResolvedValueOnce({
          rows: [
            {
              IDEPOL: 7788,
              NUMPOL: 9012,
              CODPROD: "1010",
              CODOFIEMI: "100101",
              STSPOL: "ACT",
              IDECOT: 551,
              CODMONEDA: "DL",
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              IDEREC: 38125015,
              CODREC: "1010",
              NUMREC: 1733,
              CODOFIEMI: "100101",
              MTOMONEDA: 75.25,
              IDEOP: 267484566,
              NUMFINANC: 2601479296,
              STSREC: "ACT",
            },
          ],
        }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getAcselConnection.mockResolvedValue(mockConn);

    const res = await coreEmissionAdapter.emitirEnCore({
      codEmi: 12,
      codProd: "1010",
      payloadCore: { codCotiWeb: 551, codProd: "1010", prima: 75.25 },
    });

    expect(res.modoEmision).toBe("ORACLE");
    expect(res.idecotCore).toBe(551);
    expect(res.idepol).toBe(7788);
    expect(res.numpol).toBe(9012);
    expect(res.ideop).toBe(267484566);
    expect(res.numFinanc).toBe(2601479296);
    expect(res.codProd).toBe("1010");
    expect(res.stspol).toBe("ACT");
    expect(res.numRecibo).toBe("1010-100101-1733");
    expect(res.montoRecibo).toBe(75.25);
    expect(res.moneda).toBe("USD");
    expect(mockConn.execute).toHaveBeenCalledTimes(4);
    expect(mockConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería rechazar con 502 si producto 1010 queda en VAL en lugar de ACT", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1010 = "WEBPORTAL.PR_PORTAL.EMITIR_FUN";

    const mockConn = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({ outBinds: { nidepol: 7789, nnumfinanc: null } })
        .mockResolvedValueOnce({ outBinds: { p_ideop: null, p_stspol: "VAL" } })
        .mockResolvedValueOnce({
          rows: [
            {
              IDEPOL: 7789,
              NUMPOL: 9013,
              CODPROD: "1010",
              CODOFIEMI: "100101",
              STSPOL: "VAL",
              IDECOT: 552,
              CODMONEDA: "DL",
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getAcselConnection.mockResolvedValue(mockConn);

    await expect(
      coreEmissionAdapter.emitirEnCore({
        codEmi: 14,
        codProd: "1010",
        payloadCore: { codCotiWeb: 552, codProd: "1010", prima: 75.25 },
      }),
    ).rejects.toMatchObject({ statusCode: 502, isOperational: true });
    expect(mockConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería traducir ORA-20242 de activar_poliza a error operativo 422", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1010 = "WEBPORTAL.PR_PORTAL.EMITIR_FUN";

    const mockConn = {
      execute: vi.fn().mockRejectedValue({
        errorNum: 20242,
        message: "ORA-20242: PASO [CONSSEG.PR_POLIZA.INCLUIR idepol=7789]: La Poliza es Invalida!",
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getAcselConnection.mockResolvedValue(mockConn);

    await expect(
      coreEmissionAdapter.emitirEnCore({
        codEmi: 15,
        codProd: "1010",
        payloadCore: { prima: 75.25 },
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      isOperational: true,
      message: "La Poliza es Invalida!",
    });
    expect(mockConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería extraer solo el mensaje interno ante ORA-20100 anidados (con o sin PASO y cola ORA-06512)", async () => {
    process.env.EMISION_MODE = "ORACLE";
    process.env.EMISION_CORE_PROC_1010 = "WEBPORTAL.PR_PORTAL.EMITIR_FUN";

    const expectedMessage =
      "En el Cert. # 1 para el Asegurado 00000029720376 el CÂ¿digo de Parentesco 0001 y el Sexo (F) NO concuerdan";

    const samples = [
      `ORA-20100: IdePol 3438299 Cert. 1 cTipoMovP (D) Error. ORA-20100: ${expectedMessage}`,
      `ORA-20100: PASO [CONSSEG.PR_CERT]: IdePol 3438299 Cert. 1 cTipoMovP (D) Error. ORA-20100: ${expectedMessage} ORA-06512: at "CONSSEG.PKG_X", line 10`,
    ];

    for (const rawMessage of samples) {
      const mockConn = {
        execute: vi.fn().mockRejectedValue({
          errorNum: 20100,
          message: rawMessage,
        }),
        close: vi.fn().mockResolvedValue(undefined),
      };
      getAcselConnection.mockResolvedValueOnce(mockConn);

      await expect(
        coreEmissionAdapter.emitirEnCore({
          codEmi: 16,
          codProd: "1010",
          payloadCore: { prima: 75.25 },
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        isOperational: true,
        message: expectedMessage,
      });
      expect(mockConn.close).toHaveBeenCalledTimes(1);
    }
  });
});
