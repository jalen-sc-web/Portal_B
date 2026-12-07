import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/db/Emision.js", () => ({
  default: {
    findActiveByCodCoti: vi.fn(),
    create: vi.fn(),
    updateCoreResult: vi.fn(),
    markError: vi.fn(),
    findByDocument: vi.fn(),
    getById: vi.fn(),
    registerVerification: vi.fn(),
  },
}));

vi.mock("../../src/db/Auth.js", () => ({
  default: {
    getUser: vi.fn(),
  },
}));

vi.mock("../../src/services/portalService.js", () => ({
  default: {
    getQuoteDetails: vi.fn(),
    getFuneralQuoteDetails: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/coreEmissionAdapter.js", () => ({
  default: {
    getEmissionMode: vi.fn().mockReturnValue("MOCK"),
    emitirEnCore: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/paymentVerifier.js", () => ({
  default: {
    getPaymentVerifyMode: vi.fn().mockReturnValue("SIMULATED"),
    verifyPayment: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/emisionCronService.js", () => ({
  default: {
    triggerProvisioningAsync: vi.fn(),
  },
}));

import Auth from "../../src/db/Auth.js";
import EmisionDB from "../../src/db/Emision.js";
import portalService from "../../src/services/portalService.js";
import coreEmissionAdapter from "../../src/services/emision/coreEmissionAdapter.js";
import paymentVerifier from "../../src/services/emision/paymentVerifier.js";
import emisionCronService from "../../src/services/emision/emisionCronService.js";
import emisionService from "../../src/services/emision/emisionService.js";

describe("EmisionService", () => {
  const validBody = {
    codCoti: 55,
    codProd: "1007",
    holder: { email: "maria@example.com", phone: "04121234567" },
    asegurados: [
      {
        codParent: "0001",
        documentType: "V",
        documentNumber: "19876543",
        firstName: "Maria",
        lastName: "Perez",
        sex: "Femenino",
        birthDate: "1992-05-10",
        civilStatus: "Soltero(a)",
        phone: "04121234567",
        state: "01",
        city: "01",
        municipality: "01",
        address: "Av Principal",
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("debería reutilizar emisión activa existente por idempotencia de codCoti", async () => {
    EmisionDB.findActiveByCodCoti.mockResolvedValue({
      data: {
        CODEMI: 88,
        CODCOTI: 55,
        CODPROD: "1007",
        STSEMI: "PEP",
        NUMRECIBO: "MOCK-000088",
        MONTO_RECIBO: 150,
        MONEDA: "USD",
        MODO_EMISION: "MOCK",
      },
    });

    const res = await emisionService.emitir(validBody);

    expect(res.reutilizada).toBe(true);
    expect(res.codEmi).toBe(88);
    expect(coreEmissionAdapter.emitirEnCore).not.toHaveBeenCalled();
  });

  test("debería marcar ERR en EMISION_WEB si falla el adapter del core", async () => {
    EmisionDB.findActiveByCodCoti.mockResolvedValue({ data: null });
    portalService.getQuoteDetails.mockResolvedValue({
      found: true,
      data: {
        codCoti: 55,
        codProd: "1007",
        prima: 150,
        sumaAseg: 10000,
        hcmPlan: { codPlan: "01", revplan: "01", nombrePlan: "Plan A" },
        coberturas: [],
      },
    });
    EmisionDB.create.mockResolvedValue({ success: true, codEmi: 90 });
    coreEmissionAdapter.emitirEnCore.mockRejectedValue(new Error("Core rechazó"));

    await expect(emisionService.emitir(validBody)).rejects.toThrow("Core rechazó");
    expect(EmisionDB.markError).toHaveBeenCalledWith(90, "Core rechazó");
  });

  test("consultarEstadoPorCedula debe exponer únicamente estatus y referencia sin filtrar datos personales", async () => {
    EmisionDB.findByDocument.mockResolvedValue({
      data: [
        {
          CODEMI: 7,
          CODCOTI: 41,
          CODPROD: "1010",
          NOMBRE: "DATO PRIVADO",
          EMAIL: "privado@example.com",
          TELEFONO: "04140000000",
          STSEMI: "PEP",
          NUMRECIBO: "MOCK-000007",
          MONTO_RECIBO: 45,
          FECHACREA: "2026-12-01T10:00:00Z",
        },
      ],
    });

    const list = await emisionService.consultarEstadoPorCedula({
      tipoId: "V",
      numId: "19876543",
    });

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      codEmi: 7,
      codProd: "1010",
      producto: "Servicios Funerarios",
      referencia: "1010-41",
      estatus: "PEP",
      estatusLabel: "Pendiente de pago",
      puedeValidarPago: true,
    });
    expect(list[0]).not.toHaveProperty("email");
    expect(list[0]).not.toHaveProperty("EMAIL");
    expect(list[0]).not.toHaveProperty("telefono");
    expect(list[0]).not.toHaveProperty("nombre");
  });

  test("verificarPago debe rechazar con 404 si el numid no corresponde a la emisión", async () => {
    EmisionDB.getById.mockResolvedValue({
      data: { CODEMI: 7, NUMID: "19876543", STSEMI: "PEP" },
    });

    await expect(
      emisionService.verificarPago({ codEmi: 7, numid: "99999999", simulacion: "PAGADO" }),
    ).rejects.toMatchObject({ statusCode: 404, isOperational: true });
  });

  test("verificarPago con PAGADO debe registrar verificación y disparar aprovisionamiento asíncrono", async () => {
    EmisionDB.getById.mockResolvedValue({
      data: { CODEMI: 7, NUMID: "19876543", STSEMI: "PEP", IND_USUARIO: "N" },
    });
    paymentVerifier.verifyPayment.mockResolvedValue({
      estado: "PAGADO",
      pagado: true,
      mensaje: "Confirmado",
    });

    const res = await emisionService.verificarPago({
      codEmi: 7,
      numid: "19876543",
      simulacion: "PAGADO",
    });

    expect(res.pagado).toBe(true);
    expect(res.estatus).toBe("PAG");
    expect(EmisionDB.registerVerification).toHaveBeenCalledWith(7, {
      resultado: "PAGADO",
      pagado: true,
    });
    expect(emisionCronService.triggerProvisioningAsync).toHaveBeenCalledTimes(1);
  });

  test("consultarUsuarioBackup debe distinguir usuario existente vs soporte sin exponer correo", async () => {
    Auth.getUser.mockResolvedValueOnce({ data: { CODUSU: "19876543", EMAIL: "secret@mail.com" } });
    const existsRes = await emisionService.consultarUsuarioBackup({ numId: "19876543" });
    expect(existsRes.existe).toBe(true);
    expect(existsRes.instruccion).toBe("INGRESO_EXISTENTE");
    expect(existsRes).not.toHaveProperty("email");

    Auth.getUser.mockResolvedValueOnce({ data: null });
    const missingRes = await emisionService.consultarUsuarioBackup({ numId: "11223344" });
    expect(missingRes.existe).toBe(false);
    expect(missingRes.instruccion).toBe("SOPORTE");
  });

  test("emitir producto funerario (1010) con titular y menor sin cédula debe construir payload para EMITIR_FUN", async () => {
    EmisionDB.findActiveByCodCoti.mockResolvedValue({ data: null });
    portalService.getFuneralQuoteDetails.mockResolvedValue({
      found: true,
      data: {
        codCoti: 77,
        codCotiRef: "1010-77",
        codProd: "1010",
        codInter: "000001",
        codOfiEmi: "100101",
        codUsuCrea: "PORTALASEG",
        prima: 65,
        sumaAseg: 2000,
        funPlan: {
          codPlan: "080",
          revplan: "001",
          nombrePlan: "Funerario Familiar",
        },
        coberturas: [
          {
            codCobert: "GFUN",
            descCobert: "GASTOS FUNERARIOS",
            sumaAsegCob: 2000,
            deducible: 0,
            primaCob: 65,
          },
        ],
      },
    });
    EmisionDB.create.mockResolvedValue({ success: true, codEmi: 120 });
    coreEmissionAdapter.emitirEnCore.mockResolvedValue({
      modoEmision: "ORACLE",
      idecotCore: 77,
      idepol: 5001,
      numpol: 3001,
      numFinanc: null,
      ideop: null,
      codProd: "1010",
      codOfiEmi: "100101",
      stspol: "VAL",
      numRecibo: "1010-100101-3001",
      montoRecibo: 65,
      moneda: "USD",
    });
    EmisionDB.updateCoreResult.mockResolvedValue({ success: true });

    const funeralBody = {
      codCoti: 77,
      codProd: "1010",
      holder: { email: "maria@example.com", phone: "04121234567" },
      asegurados: [
        ...validBody.asegurados,
        {
          codParent: "0005",
          documentType: "M",
          documentNumber: "",
          firstName: "Lucas",
          lastName: "Perez",
          sex: "Masculino",
          birthDate: "2018-04-12",
          civilStatus: "Soltero(a)",
          phone: "04121234567",
          state: "01",
          city: "01",
          municipality: "01",
          address: "Av Principal",
        },
      ],
    };

    const res = await emisionService.emitir(funeralBody);

    expect(EmisionDB.findActiveByCodCoti).toHaveBeenCalledWith(77, "1010");
    expect(portalService.getFuneralQuoteDetails).toHaveBeenCalledWith({ codCoti: 77 });
    expect(coreEmissionAdapter.emitirEnCore).toHaveBeenCalledWith(
      expect.objectContaining({
        codEmi: 120,
        codProd: "1010",
        payloadCore: expect.objectContaining({
          cotizacion: expect.objectContaining({
            codcoti: 77,
            codprod: "1010",
            codmoneda: "DL",
            codplan: "080",
            revplan: "001",
            indtipoplan: "G",
          }),
          titular: expect.objectContaining({
            tipoid: "V",
            numid: "19876543",
          }),
          asegurados: expect.arrayContaining([
            expect.objectContaining({ nroase: 1, tipoid: "V", indasegtitular: "S" }),
            expect.objectContaining({ nroase: 2, tipoid: "M", numid: "19876543", indasegtitular: "N" }),
          ]),
          coberturas: [
            expect.objectContaining({
              codcobert: "GFUN",
              indsel: "S",
              sumaaseg: 2000,
              prima: 65,
            }),
          ],
        }),
      }),
    );
    expect(res).toMatchObject({
      codEmi: 120,
      codCoti: 77,
      codProd: "1010",
      estatus: "PEP",
      numRecibo: "1010-100101-3001",
      modoEmision: "ORACLE",
    });
  });
});
