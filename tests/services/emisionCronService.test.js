import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/db/Emision.js", () => ({
  default: {
    findPendingPaymentForCron: vi.fn(),
    findPaidUnprovisionedForCron: vi.fn(),
    claimForProvisioning: vi.fn(),
    markProvisioningResult: vi.fn(),
    registerVerification: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/accountProvisioner.js", () => ({
  default: {
    provisionForEmission: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/paymentVerifier.js", () => ({
  default: {
    getPaymentVerifyMode: vi.fn().mockReturnValue("SIMULATED"),
    verifyPayment: vi.fn(),
  },
}));

import EmisionDB from "../../src/db/Emision.js";
import accountProvisioner from "../../src/services/emision/accountProvisioner.js";
import emisionCronService from "../../src/services/emision/emisionCronService.js";

describe("EmisionCronService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    emisionCronService.__resetStateForTests();
  });

  test("debería procesar únicamente registros cuyo claim atómico tenga éxito (sin duplicar)", async () => {
    EmisionDB.findPaidUnprovisionedForCron.mockResolvedValue({
      data: [
        { CODEMI: 1, NUMID: "11111111" },
        { CODEMI: 2, NUMID: "22222222" },
      ],
    });
    // El registro 1 es tomado; el 2 ya fue reclamado por otro worker
    EmisionDB.claimForProvisioning
      .mockResolvedValueOnce({ claimed: true })
      .mockResolvedValueOnce({ claimed: false });
    accountProvisioner.provisionForEmission.mockResolvedValue({
      indUsuario: "S",
      indCorreo: "S",
      msgError: null,
    });
    EmisionDB.markProvisioningResult.mockResolvedValue({ success: true });

    const summary = await emisionCronService.runCycle({ skipPaymentCheck: true });

    expect(summary.skipped).toBe(false);
    expect(summary.usersProcessed).toBe(1);
    expect(summary.usersCreated).toBe(1);
    expect(accountProvisioner.provisionForEmission).toHaveBeenCalledTimes(1);
    expect(EmisionDB.markProvisioningResult).toHaveBeenCalledWith(1, {
      indUsuario: "S",
      indCorreo: "S",
      msgError: null,
    });
  });

  test("debería revertir IND_USUARIO a 'N' si provisionForEmission lanza excepción inesperada", async () => {
    EmisionDB.findPaidUnprovisionedForCron.mockResolvedValue({
      data: [{ CODEMI: 9, NUMID: "99999999" }],
    });
    EmisionDB.claimForProvisioning.mockResolvedValue({ claimed: true });
    accountProvisioner.provisionForEmission.mockRejectedValue(new Error("Fallo temporal DB"));
    EmisionDB.markProvisioningResult.mockResolvedValue({ success: true });

    const summary = await emisionCronService.runCycle({ skipPaymentCheck: true });

    expect(summary.errors).toBe(1);
    expect(EmisionDB.markProvisioningResult).toHaveBeenCalledWith(9, {
      indUsuario: "N",
      indCorreo: "N",
      msgError: "Fallo temporal DB",
    });
  });

  test("debería omitir ejecución concurrente si ya hay un ciclo en curso", async () => {
    let releaseFirst;
    const blocker = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    EmisionDB.findPaidUnprovisionedForCron.mockImplementation(async () => {
      await blocker;
      return { data: [] };
    });

    const firstPromise = emisionCronService.runCycle({ skipPaymentCheck: true });
    const secondResult = await emisionCronService.runCycle({ skipPaymentCheck: true });

    expect(secondResult).toEqual({ skipped: true });

    releaseFirst();
    const firstResult = await firstPromise;
    expect(firstResult.skipped).toBe(false);
  });
});
