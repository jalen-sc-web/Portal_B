import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/config/database.js", () => ({
  getPortalConnection: vi.fn(),
  getAcselConnection: vi.fn(),
  portalTable: (t) => `WEBPORTAL.${t}`,
  acselTable: (t) => `CONSSEG.${t}`,
}));

vi.mock("../../src/services/emision/accountProvisioner.js", () => ({
  default: {
    provisionForEmission: vi.fn(),
  },
}));

import {
  getPortalConnection,
  getAcselConnection,
} from "../../src/config/database.js";
import accountProvisioner from "../../src/services/emision/accountProvisioner.js";
import emisionCronService from "../../src/services/emision/emisionCronService.js";

describe("EmisionCronService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    emisionCronService.__resetStateForTests();
  });

  test("debería retornar resumen vacío sin abrir conexión Acsel cuando no hay cotizaciones VAL con IDEPOL", async () => {
    const portalConn = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getPortalConnection.mockResolvedValue(portalConn);

    const summary = await emisionCronService.runCycle();

    expect(summary).toEqual({
      skipped: false,
      paymentsChecked: 0,
      paymentsConfirmed: 0,
      usersProcessed: 0,
      usersCreated: 0,
      usersExisting: 0,
      conflicts: 0,
      errors: 0,
    });
    expect(getAcselConnection).not.toHaveBeenCalled();
    expect(portalConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería aprovisionar usuario y marcar STSCOT = 'EMI' cuando el recibo está cobrado (STSREC = 'COB')", async () => {
    const portalConn = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              CODCOTI: 44,
              CODPROD: "1007",
              IDEPOL: 5001,
              NOMBRE: "MARIA PEREZ",
              EMAIL: "maria@example.com",
            },
          ],
        })
        .mockResolvedValueOnce({ rowsAffected: 1 }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const acselConn = {
      execute: vi.fn().mockResolvedValue({
        rows: [
          {
            STSREC: "COB",
            TITULAR_NUMID: "19876543",
            TITULAR_EMAIL: "alt@example.com",
            TITULAR_NOMBRE: "MARIA PEREZ",
          },
        ],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    getPortalConnection.mockResolvedValue(portalConn);
    getAcselConnection.mockResolvedValue(acselConn);
    accountProvisioner.provisionForEmission.mockResolvedValue({
      indUsuario: "S",
      indCorreo: "S",
      msgError: null,
    });

    const summary = await emisionCronService.runCycle();

    expect(summary).toEqual({
      skipped: false,
      paymentsChecked: 1,
      paymentsConfirmed: 1,
      usersProcessed: 1,
      usersCreated: 1,
      usersExisting: 0,
      conflicts: 0,
      errors: 0,
    });
    expect(accountProvisioner.provisionForEmission).toHaveBeenCalledWith({
      CODCOTI: 44,
      CODPROD: "1007",
      IDEPOL: 5001,
      NUMID: "19876543",
      EMAIL: "maria@example.com",
      NOMBRE: "MARIA PEREZ",
    });
    expect(portalConn.execute).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("SET STSCOT = 'EMI'"),
      { codCoti: 44 },
      { autoCommit: true },
    );
    expect(acselConn.close).toHaveBeenCalledTimes(1);
    expect(portalConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería omitir aprovisionamiento y no actualizar STSCOT cuando no existe recibo cobrado", async () => {
    const portalConn = {
      execute: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            CODCOTI: 45,
            CODPROD: "1010",
            IDEPOL: 5002,
            NOMBRE: "PEDRO LOPEZ",
            EMAIL: "pedro@example.com",
          },
        ],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const acselConn = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    getPortalConnection.mockResolvedValue(portalConn);
    getAcselConnection.mockResolvedValue(acselConn);

    const summary = await emisionCronService.runCycle();

    expect(summary.paymentsChecked).toBe(1);
    expect(summary.paymentsConfirmed).toBe(0);
    expect(summary.usersProcessed).toBe(0);
    expect(accountProvisioner.provisionForEmission).not.toHaveBeenCalled();
    expect(portalConn.execute).toHaveBeenCalledTimes(1);
    expect(acselConn.close).toHaveBeenCalledTimes(1);
    expect(portalConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería incrementar errors y no marcar STSCOT = 'EMI' si provisionForEmission falla", async () => {
    const portalConn = {
      execute: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            CODCOTI: 46,
            CODPROD: "1007",
            IDEPOL: 5003,
            NOMBRE: "ANA GOMEZ",
            EMAIL: "ana@example.com",
          },
        ],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const acselConn = {
      execute: vi.fn().mockResolvedValue({
        rows: [
          {
            STSREC: "COB",
            TITULAR_NUMID: "12345678",
            TITULAR_EMAIL: "ana@example.com",
            TITULAR_NOMBRE: "ANA GOMEZ",
          },
        ],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    getPortalConnection.mockResolvedValue(portalConn);
    getAcselConnection.mockResolvedValue(acselConn);
    accountProvisioner.provisionForEmission.mockRejectedValue(
      new Error("Fallo temporal DB"),
    );

    const summary = await emisionCronService.runCycle();

    expect(summary.errors).toBe(1);
    expect(summary.paymentsConfirmed).toBe(1);
    expect(summary.usersProcessed).toBe(1);
    expect(portalConn.execute).toHaveBeenCalledTimes(1);
    expect(acselConn.close).toHaveBeenCalledTimes(1);
    expect(portalConn.close).toHaveBeenCalledTimes(1);
  });

  test("debería omitir ejecución concurrente si ya hay un ciclo en curso", async () => {
    let releaseFirst;
    const blocker = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    const portalConn = {
      execute: vi.fn().mockImplementation(async () => {
        await blocker;
        return { rows: [] };
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getPortalConnection.mockResolvedValue(portalConn);

    const firstPromise = emisionCronService.runCycle();
    const secondResult = await emisionCronService.runCycle();

    expect(secondResult).toEqual({ skipped: true });

    releaseFirst();
    const firstResult = await firstPromise;
    expect(firstResult.skipped).toBe(false);
  });
});
