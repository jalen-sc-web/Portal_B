import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import oracledb from "oracledb";

const mockGetAcselConnection = vi.fn();

vi.mock("../../src/config/database.js", () => ({
  getAcselConnection: (...args) => mockGetAcselConnection(...args),
  getPortalConnection: vi.fn(),
  acselTable: (t) => `CONSSEG.${t}`,
  portalTable: (t) => `WEBPORTAL.${t}`,
}));

import paymentVerifier from "../../src/services/emision/paymentVerifier.js";

describe("PaymentVerifier (Oracle)", () => {
  const originalEnv = { ...process.env };
  let mockConnection;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: "test" };
    mockConnection = {
      callTimeout: 0,
      execute: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
    mockGetAcselConnection.mockResolvedValue(mockConnection);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  test.each(["COB", " cob "])(
    "debe retornar PAGADO cuando STSREC es %j",
    async (stsrec) => {
      mockConnection.execute.mockResolvedValue({
        rows: [{ ESTATUS_RECIBO: stsrec, NUMRECIBO: 555 }],
      });

      const res = await paymentVerifier.verifyPayment({
        emision: { CODEMI: 1, IDEPOL: 100, NUMRECIBO: 555, NUMID: "12345678" },
      });

      expect(res.estado).toBe("PAGADO");
      expect(res.pagado).toBe(true);
      expect(res).not.toHaveProperty("modo");

      const [sql, binds, options] = mockConnection.execute.mock.calls[0];
      expect(sql).toContain("CONSSEG.RECIBO");
      expect(sql).toContain("AND r.NUMREC = :numrecibo");
      expect(sql).not.toContain(":numid");
      expect(binds).toEqual({ idepol: 100, numrecibo: 555 });
      expect(options).toEqual({ outFormat: oracledb.OUT_FORMAT_OBJECT });
      expect(mockConnection.close).toHaveBeenCalledTimes(1);
    },
  );

  test.each(["PAG", "PAGADO", "COBRADO", "ACT", "PEN", "EMI", ""])(
    "debe retornar PENDIENTE cuando STSREC es %j (solo COB es pagado)",
    async (stsrec) => {
      mockConnection.execute.mockResolvedValue({
        rows: [{ ESTATUS_RECIBO: stsrec, NUMRECIBO: 555 }],
      });

      const res = await paymentVerifier.verifyPayment({
        emision: { CODEMI: 1, IDEPOL: 100, NUMRECIBO: 555 },
      });

      expect(res.estado).toBe("PENDIENTE");
      expect(res.pagado).toBe(false);
      expect(mockConnection.close).toHaveBeenCalledTimes(1);
    },
  );

  test("debe retornar NO_ENCONTRADO cuando la consulta no devuelve filas", async () => {
    mockConnection.execute.mockResolvedValue({ rows: [] });

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 2, IDEPOL: 100, NUMRECIBO: 555 },
    });

    expect(res.estado).toBe("NO_ENCONTRADO");
    expect(res.pagado).toBe(false);
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });

  test("debe retornar NO_ENCONTRADO sin abrir conexión cuando IDEPOL es null", async () => {
    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 3, IDEPOL: null },
    });

    expect(res.estado).toBe("NO_ENCONTRADO");
    expect(res.pagado).toBe(false);
    expect(mockGetAcselConnection).not.toHaveBeenCalled();
  });

  test("debe omitir numrecibo del SQL y binds cuando NUMRECIBO es null", async () => {
    mockConnection.execute.mockResolvedValue({
      rows: [{ ESTATUS_RECIBO: "COB", NUMRECIBO: 999 }],
    });

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 4, IDEPOL: 200, NUMRECIBO: null },
    });

    expect(res.pagado).toBe(true);
    const [sql, binds] = mockConnection.execute.mock.calls[0];
    expect(sql).not.toContain(":numrecibo");
    expect(binds).toEqual({ idepol: 200 });
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });

  test("debe ignorar DPI-1050 si callTimeout no es soportado y completar la consulta", async () => {
    const thickConn = {
      execute: vi.fn().mockResolvedValue({
        rows: [{ ESTATUS_RECIBO: "COB", NUMRECIBO: 777 }],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    Object.defineProperty(thickConn, "callTimeout", {
      set() {
        throw new Error("DPI-1050: Oracle Client library is too old");
      },
    });
    mockGetAcselConnection.mockResolvedValue(thickConn);

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 5, IDEPOL: 300, NUMRECIBO: 777 },
    });

    expect(res.estado).toBe("PAGADO");
    expect(res.pagado).toBe(true);
    expect(thickConn.close).toHaveBeenCalledTimes(1);
  });

  test.each([
    { code: "NJS-123", message: "NJS-123: connection timeout" },
    { errorNum: 3156, message: "ORA-03156: timeout" },
    { errorNum: 1013, message: "ORA-01013: user requested cancel" },
  ])("debe retornar TIMEOUT para errores de timeout %o", async (errObj) => {
    mockConnection.execute.mockRejectedValue(Object.assign(new Error(errObj.message), errObj));

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 6, IDEPOL: 100, NUMRECIBO: 555 },
    });

    expect(res.estado).toBe("TIMEOUT");
    expect(res.pagado).toBe(false);
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });

  test("debe retornar ERROR ante fallos genéricos de Oracle y cerrar conexión", async () => {
    mockConnection.execute.mockRejectedValue(new Error("ORA-00942: table or view does not exist"));

    const res = await paymentVerifier.verifyPayment({
      emision: { CODEMI: 7, IDEPOL: 100, NUMRECIBO: 555 },
    });

    expect(res.estado).toBe("ERROR");
    expect(res.pagado).toBe(false);
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });
});
