import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/db/Portal.js", () => ({
  default: {
    updateQuoteIdepol: vi.fn(),
    getEmittedQuotesByDocument: vi.fn(),
    getEmittedQuoteByCodCoti: vi.fn(),
    getPolicyReceiptInfoByIdepol: vi.fn(),
    getQuoteHeaderByCodCoti: vi.fn(),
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
    verifyPayment: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/emisionCronService.js", () => ({
  default: {
    triggerProvisioningAsync: vi.fn(),
  },
}));

import Auth from "../../src/db/Auth.js";
import PortalDB from "../../src/db/Portal.js";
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
    delete process.env.PAGO_PASARELA_URL;
    delete process.env.EMISION_CRON_TRIGGER_ON_PAY;
  });

  test("getPublicConfig debe retornar solo emisionMode y pasarelaConfigurada sin modo simulación", () => {
    process.env.PAGO_PASARELA_URL = "https://pasarela.example/pagar";
    const config = emisionService.getPublicConfig();

    expect(config).toEqual({
      emisionMode: "MOCK",
      pasarelaConfigurada: true,
    });
    expect(config).not.toHaveProperty("paymentVerifyMode");
    expect(config).not.toHaveProperty("simulaciones");
  });

  test("emitir debe propagar el error del adapter del core sin actualizar IDEPOL", async () => {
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
    coreEmissionAdapter.emitirEnCore.mockRejectedValue(new Error("Core rechazó"));

    await expect(emisionService.emitir(validBody)).rejects.toThrow("Core rechazó");
    expect(PortalDB.updateQuoteIdepol).not.toHaveBeenCalled();
  });

  test("consultarEstadoPorCedula debe mapear COTIZACIONES + RECIBO sin filtrar datos personales", async () => {
    process.env.PAGO_PASARELA_URL =
      "https://pasarela.example/pagar?recibo={numRecibo}&monto={monto}&ref={ref}&emi={codEmi}";

    PortalDB.getEmittedQuotesByDocument.mockResolvedValue({
      data: [
        {
          CODCOTI: 41,
          CODCOTI_REF: "1010-41",
          CODPROD: "1010",
          CODOFIEMI: "100101",
          PRIMA: 45,
          STSCOT: "VAL",
          FECHACREA: "2026-12-01T10:00:00Z",
          IDEPOL: 5001,
          NUMPOL: 3001,
          CODMONEDA: "DL",
          CODREC: "REC",
          REC_CODOFIEMI: "100101",
          NUMREC: 7788,
          MTOMONEDA: 45,
          STSREC: "ACT",
          EMAIL: "privado@example.com",
          NUMID: "19876543",
          NOMBRE_ASEG: "DATO PRIVADO",
        },
        {
          CODCOTI: 42,
          CODCOTI_REF: "1007-42",
          CODPROD: "1007",
          CODOFIEMI: "100101",
          PRIMA: 120,
          STSCOT: "VAL",
          FECHACREA: "2026-12-02T10:00:00Z",
          IDEPOL: 5002,
          STSREC: "COB",
        },
        {
          CODCOTI: 43,
          CODCOTI_REF: "1007-43",
          CODPROD: "1007",
          CODOFIEMI: "100101",
          PRIMA: 130,
          STSCOT: "EMI",
          FECHACREA: "2026-12-03T10:00:00Z",
          IDEPOL: 5003,
          STSREC: "ACT",
        },
        {
          CODCOTI: 44,
          CODCOTI_REF: "1007-44",
          CODPROD: "1007",
          CODOFIEMI: "100101",
          PRIMA: 140,
          STSCOT: "VAL",
          FECHACREA: "2026-12-04T10:00:00Z",
          IDEPOL: 5004,
          CODMONEDA: "BS",
          STSREC: "PAG",
        },
        {
          CODCOTI: 45,
          CODCOTI_REF: "1007-45",
          CODPROD: "1007",
          CODOFIEMI: "100101",
          PRIMA: 150,
          STSCOT: "VAL",
          FECHACREA: "2026-12-05T10:00:00Z",
          IDEPOL: 5005,
          STSREC: "COBRADO",
        },
      ],
    });

    const list = await emisionService.consultarEstadoPorCedula({
      tipoId: "V",
      numId: "19876543",
    });

    expect(PortalDB.getEmittedQuotesByDocument).toHaveBeenCalledWith({
      tipoId: "V",
      numId: "19876543",
    });
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({
      codEmi: 41,
      codProd: "1010",
      producto: "Servicios Funerarios",
      referencia: "1010-41",
      estatus: "PEP",
      estatusLabel: "Pendiente de pago",
      numpol: 3001,
      numRecibo: "REC-100101-7788",
      montoRecibo: 45,
      moneda: "USD",
      puedeValidarPago: true,
      pagoUrl:
        "https://pasarela.example/pagar?recibo=REC-100101-7788&monto=45&ref=1010-41&emi=41",
    });
    expect(list[1]).toMatchObject({
      codEmi: 42,
      estatus: "PAG",
      estatusLabel: "Pagado",
      numRecibo: "POL-5002",
      montoRecibo: 120,
      moneda: "USD",
      puedeValidarPago: false,
      pagoUrl: null,
    });
    expect(list[2]).toMatchObject({
      codEmi: 43,
      estatus: "PAG",
      estatusLabel: "Pagado",
      puedeValidarPago: false,
      pagoUrl: null,
    });
    expect(list[3]).toMatchObject({
      codEmi: 44,
      estatus: "PEP",
      estatusLabel: "Pendiente de pago",
      moneda: "BS",
      puedeValidarPago: true,
    });
    expect(list[4]).toMatchObject({
      codEmi: 45,
      estatus: "PEP",
      estatusLabel: "Pendiente de pago",
      puedeValidarPago: true,
    });
    expect(list[0]).not.toHaveProperty("email");
    expect(list[0]).not.toHaveProperty("EMAIL");
    expect(list[0]).not.toHaveProperty("telefono");
    expect(list[0]).not.toHaveProperty("nombre");
    expect(list[0]).not.toHaveProperty("NUMID");
    expect(list[0]).not.toHaveProperty("numid");
  });

  test("verificarPago debe rechazar con 404 si no existe cotización emitida", async () => {
    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValue({ data: null });

    await expect(
      emisionService.verificarPago({ codEmi: 7, numid: "19876543" }),
    ).rejects.toMatchObject({ statusCode: 404, isOperational: true });
    expect(PortalDB.getPolicyReceiptInfoByIdepol).not.toHaveBeenCalled();
  });

  test("verificarPago debe rechazar con 404 si la cotización no tiene IDEPOL o si el numid no corresponde", async () => {
    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValueOnce({
      data: { CODCOTI: 7, IDEPOL: null, STSCOT: "VAL" },
    });

    await expect(
      emisionService.verificarPago({ codEmi: 7, numid: "19876543" }),
    ).rejects.toMatchObject({ statusCode: 404, isOperational: true });

    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValueOnce({
      data: { CODCOTI: 7, IDEPOL: 500, STSCOT: "VAL" },
    });
    PortalDB.getPolicyReceiptInfoByIdepol.mockResolvedValueOnce({
      data: { IDEPOL: 500, NUMID: "19876543", NUMREC: 999 },
    });

    await expect(
      emisionService.verificarPago({ codEmi: 7, numid: "99999999" }),
    ).rejects.toMatchObject({ statusCode: 404, isOperational: true });
  });

  test("verificarPago debe retornar PAGADO inmediatamente cuando STSCOT ya es EMI", async () => {
    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValue({
      data: { CODCOTI: 7, IDEPOL: 500, STSCOT: "EMI" },
    });
    PortalDB.getPolicyReceiptInfoByIdepol.mockResolvedValue({
      data: { IDEPOL: 500, NUMID: "19876543", NUMREC: 999 },
    });

    const res = await emisionService.verificarPago({
      codEmi: 7,
      numid: "19876543",
    });

    expect(res).toMatchObject({
      codEmi: 7,
      estado: "PAGADO",
      pagado: true,
      estatus: "PAG",
    });
    expect(paymentVerifier.verifyPayment).not.toHaveBeenCalled();
    expect(emisionCronService.triggerProvisioningAsync).not.toHaveBeenCalled();
  });

  test("verificarPago con PAGADO debe pasar NUMREC crudo a paymentVerifier y disparar aprovisionamiento asíncrono", async () => {
    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValue({
      data: { CODCOTI: 7, IDEPOL: 500, STSCOT: "VAL" },
    });
    PortalDB.getPolicyReceiptInfoByIdepol.mockResolvedValue({
      data: {
        IDEPOL: 500,
        NUMID: "19876543",
        CODREC: "1007",
        REC_CODOFIEMI: "100101",
        NUMREC: 999123,
      },
    });
    paymentVerifier.verifyPayment.mockResolvedValue({
      estado: "PAGADO",
      pagado: true,
      mensaje: "Confirmado",
    });

    const res = await emisionService.verificarPago({
      codEmi: 7,
      numid: "19876543",
    });

    expect(paymentVerifier.verifyPayment).toHaveBeenCalledWith({
      emision: {
        CODEMI: 7,
        CODCOTI: 7,
        IDEPOL: 500,
        NUMRECIBO: 999123,
        NUMID: "19876543",
      },
    });
    expect(res.pagado).toBe(true);
    expect(res.estatus).toBe("PAG");
    expect(emisionCronService.triggerProvisioningAsync).toHaveBeenCalledTimes(1);
  });

  test("verificarPago con PENDIENTE debe retornar PEP sin disparar aprovisionamiento", async () => {
    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValue({
      data: { CODCOTI: 7, IDEPOL: 500, STSCOT: "VAL" },
    });
    PortalDB.getPolicyReceiptInfoByIdepol.mockResolvedValue({
      data: { IDEPOL: 500, NUMID: "19876543", NUMREC: 999123 },
    });
    paymentVerifier.verifyPayment.mockResolvedValue({
      estado: "PENDIENTE",
      pagado: false,
      mensaje: "Pendiente",
    });

    const res = await emisionService.verificarPago({
      codEmi: 7,
      numid: "19876543",
    });

    expect(res).toMatchObject({
      codEmi: 7,
      estado: "PENDIENTE",
      pagado: false,
      estatus: "PEP",
    });
    expect(emisionCronService.triggerProvisioningAsync).not.toHaveBeenCalled();
  });

  test("consultarEstadoPorCedula debe marcar pólizas en STSPOL VAL pendientes como PRO sin permitir validar pago", async () => {
    process.env.PAGO_PASARELA_URL = "https://pasarela.example/pagar?emi={codEmi}";
    PortalDB.getEmittedQuotesByDocument.mockResolvedValue({
      data: [
        {
          CODCOTI: 61,
          CODCOTI_REF: "1007-61",
          CODPROD: "1007",
          STSCOT: "VAL",
          STSPOL: "VAL",
          STSREC: null,
          IDEPOL: 6001,
          PRIMA: 100,
        },
        {
          CODCOTI: 62,
          CODCOTI_REF: "1007-62",
          CODPROD: "1007",
          STSCOT: "VAL",
          STSPOL: "VAL",
          STSREC: "ACT",
          IDEPOL: 6002,
          PRIMA: 110,
        },
        {
          CODCOTI: 63,
          CODCOTI_REF: "1007-63",
          CODPROD: "1007",
          STSCOT: "VAL",
          STSPOL: "VAL",
          STSREC: "COB",
          IDEPOL: 6003,
          PRIMA: 120,
        },
      ],
    });

    const list = await emisionService.consultarEstadoPorCedula({
      tipoId: "V",
      numId: "19876543",
    });

    expect(list[0]).toMatchObject({
      codEmi: 61,
      estatus: "PRO",
      estatusLabel: "En proceso",
      puedeValidarPago: false,
      pagoUrl: null,
    });
    expect(list[1]).toMatchObject({
      codEmi: 62,
      estatus: "PRO",
      estatusLabel: "En proceso",
      puedeValidarPago: false,
      pagoUrl: null,
    });
    expect(list[2]).toMatchObject({
      codEmi: 63,
      estatus: "PAG",
      estatusLabel: "Pagado",
      puedeValidarPago: false,
      pagoUrl: null,
    });
  });

  test("verificarPago debe retornar PRO en proceso si la póliza sigue en STSPOL VAL sin pago", async () => {
    PortalDB.getEmittedQuoteByCodCoti.mockResolvedValue({
      data: { CODCOTI: 8, IDEPOL: 600, STSCOT: "VAL" },
    });
    PortalDB.getPolicyReceiptInfoByIdepol.mockResolvedValue({
      data: { IDEPOL: 600, NUMID: "19876543", STSPOL: "VAL", STSREC: null, NUMREC: null },
    });

    const res = await emisionService.verificarPago({
      codEmi: 8,
      numid: "19876543",
    });

    expect(res).toMatchObject({
      codEmi: 8,
      estado: "PENDIENTE",
      pagado: false,
      estatus: "PRO",
      estatusLabel: "En proceso",
    });
    expect(res.mensaje).toContain("en proceso");
    expect(res.mensaje).toContain("15 días");
    expect(paymentVerifier.verifyPayment).not.toHaveBeenCalled();
    expect(emisionCronService.triggerProvisioningAsync).not.toHaveBeenCalled();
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

  test("emitir producto funerario (1010) con titular y menor sin cédula debe construir payload para EMITIR_FUN y guardar IDEPOL", async () => {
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
    PortalDB.updateQuoteIdepol.mockResolvedValue({ success: true });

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

    expect(portalService.getFuneralQuoteDetails).toHaveBeenCalledWith({ codCoti: 77 });
    expect(coreEmissionAdapter.emitirEnCore).toHaveBeenCalledWith(
      expect.objectContaining({
        codEmi: 77,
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
    expect(PortalDB.updateQuoteIdepol).toHaveBeenCalledWith(77, 5001);
    expect(res).toMatchObject({
      codEmi: 77,
      codCoti: 77,
      codProd: "1010",
      estatus: "PEP",
      numRecibo: "1010-100101-3001",
      modoEmision: "ORACLE",
    });
  });

  test("emitir debe ser idempotente si la cotización ya tiene IDEPOL y rechazar cotizaciones vencidas (>10 días)", async () => {
    portalService.getQuoteDetails.mockResolvedValue({
      found: true,
      data: {
        codCoti: 80,
        codCotiRef: "1007-80",
        codProd: "1007",
        prima: 120,
        sumaAseg: 10000,
        hcmPlan: { codPlan: "01", revplan: "01", nombrePlan: "Plan A" },
        coberturas: [],
      },
    });

    PortalDB.getQuoteHeaderByCodCoti.mockResolvedValueOnce({
      found: true,
      data: {
        CODCOTI: 80,
        CODCOTI_REF: "1007-80",
        CODPROD: "1007",
        IDEPOL: 9999,
        STSCOT: "VAL",
        PRIMA: 120,
      },
    });
    PortalDB.getPolicyReceiptInfoByIdepol.mockResolvedValueOnce({
      data: { IDEPOL: 9999, NUMPOL: 555, STSPOL: "ACT", STSREC: "ACT", TIPOID: "V", NUMID: "19876543" },
    });

    const reused = await emisionService.emitir({ ...validBody, codCoti: 80 });
    expect(reused.reutilizada).toBe(true);
    expect(reused.idepol).toBe(9999);
    expect(coreEmissionAdapter.emitirEnCore).not.toHaveBeenCalled();

    const hace12Dias = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString();
    PortalDB.getQuoteHeaderByCodCoti.mockResolvedValueOnce({
      found: true,
      data: {
        CODCOTI: 81,
        CODPROD: "1007",
        IDEPOL: null,
        STSCOT: "VAL",
        FECHACREA: hace12Dias,
      },
    });

    await expect(
      emisionService.emitir({ ...validBody, codCoti: 81 }),
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining("vencida") });
    expect(coreEmissionAdapter.emitirEnCore).not.toHaveBeenCalled();
  });
});
