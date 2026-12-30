import { describe, test, expect, vi, beforeEach } from "vitest";

const { mockConnection, mockGetAcselConnection } = vi.hoisted(() => {
  const connection = {
    execute: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return {
    mockConnection: connection,
    mockGetAcselConnection: vi.fn().mockResolvedValue(connection),
  };
});

vi.mock("../../src/config/database.js", () => ({
  getConnection: vi.fn().mockResolvedValue(mockConnection),
  getAcselConnection: mockGetAcselConnection,
  getPortalConnection: vi.fn().mockResolvedValue(mockConnection),
  portalTable: (table) => `WEBPORTAL.${table}`,
  acselTable: (table) => `CONSSEG.${table}`,
  SCHEMAS: { ACSEL: "CONSSEG", PORTAL: "WEBPORTAL" },
}));

import Policies, {
  getPoliciesByInsured,
  getPolicyDetail,
  formatPolicyNumber,
  normalizeCurrency,
} from "../../src/db/Policies.js";

describe("Policies DB - Capa de Acceso a Datos CONSSEG (Mocks)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAcselConnection.mockResolvedValue(mockConnection);
    mockConnection.close.mockResolvedValue(undefined);
  });

  test("[S001-DPOL] Debe retornar estructura vacía sin abrir conexión si numid es inválido o vacío", async () => {
    for (const invalid of [null, undefined, "", "   ", "ABC"]) {
      const res = await getPoliciesByInsured({ numid: invalid });
      expect(res).toEqual({
        items: [],
        totalItems: 0,
        stats: {
          total: 0,
          activas: 0,
          enEspera: 0,
          anuladas: 0,
          otros: 0,
          totalGeneral: 0,
          porEstatus: {},
        },
        products: [],
      });
    }
    expect(mockGetAcselConnection).not.toHaveBeenCalled();
  });

  test("[S002-DPOL] Debe formatear número de póliza como CODPOL-CODOFIEMI-NUMPOL para ACT y ANU y ocultarlo en VAL", () => {
    expect(
      formatPolicyNumber({
        codPol: "1007",
        codOfiEmi: "100101",
        numPol: 12661,
        status: "ACT",
      }),
    ).toBe("1007-100101-12661");

    expect(
      formatPolicyNumber({
        codPol: "1010",
        codOfiEmi: "100102",
        numPol: 2021,
        status: "ANU",
      }),
    ).toBe("1010-100102-2021");

    expect(
      formatPolicyNumber({
        codPol: "1007",
        codOfiEmi: "100101",
        numPol: 12660,
        status: "VAL",
      }),
    ).toBeNull();

    expect(
      formatPolicyNumber({
        codPol: "1007",
        codOfiEmi: "100101",
        numPol: 12660,
        status: "val",
      }),
    ).toBeNull();
  });

  test("[S003-DPOL] Debe normalizar monedas DL -> USD/$ y BS -> BS/Bs.", () => {
    expect(normalizeCurrency("DL")).toEqual({
      codMoneda: "DL",
      moneda: "USD",
      simboloMoneda: "$",
    });
    expect(normalizeCurrency("bs")).toEqual({
      codMoneda: "BS",
      moneda: "BS",
      simboloMoneda: "Bs.",
    });
  });

  test("[S004-DPOL] Debe listar pólizas con filtro MAIN por defecto, calcular stats globales y ocultar NUMPOL en VAL", async () => {
    mockConnection.execute
      // 1. consulta unificada stats + products
      .mockResolvedValueOnce({
        rows: [
          { STSPOL: "ACT", CODPROD: "1007", DESCPROD: "H.C.M. INDIVIDUAL", CNT: 1 },
          { STSPOL: "ACT", CODPROD: "1010", DESCPROD: "SERVICIOS FUNERARIOS INDIVIDUAL", CNT: 1 },
          { STSPOL: "VAL", CODPROD: "1007", DESCPROD: "H.C.M. INDIVIDUAL", CNT: 1 },
          { STSPOL: "ANU", CODPROD: "1010", DESCPROD: "SERVICIOS FUNERARIOS INDIVIDUAL", CNT: 1 },
          { STSPOL: "REN", CODPROD: "1007", DESCPROD: "H.C.M. INDIVIDUAL", CNT: 3 },
          { STSPOL: "MOD", CODPROD: "1007", DESCPROD: "H.C.M. INDIVIDUAL", CNT: 1 },
        ],
      })
      // 2. listado paginado con CTE
      .mockResolvedValueOnce({
        rows: [
          {
            IDEPOL: 100,
            CODPOL: "1007",
            CODOFIEMI: "100101",
            NUMPOL: 12661,
            NUMREN: 0,
            CODPROD: "1007",
            DESCPROD: "H.C.M. INDIVIDUAL",
            STSPOL: "ACT",
            DESC_STSPOL: "ACTIVA",
            CODMONEDA: "DL",
            CODFORMPAGO: "A",
            DESC_FORMPAGO: "ANUAL",
            TIPOVIG: "A",
            FECINIVIG: "2026-12-29",
            FECFINVIG: "2027-12-29",
            FECEMI: "2026-12-29",
            FECANUL: null,
            NOMTER_TIT: "LUIS",
            APETER_TIT: "COVIS",
            CODPLAN: "EML",
            REVPLAN: "012",
            DESCPLANPROD: "CONSTISALUD $20.000",
            RELACION: "TITULAR",
            TOTAL_ASEGURADOS: 2,
            PRIMA_TOTAL: 1499,
            SUMA_ASEGURADA: 20000,
            TOTAL_FILTERED: 4,
          },
          {
            IDEPOL: 101,
            CODPOL: "1007",
            CODOFIEMI: "100101",
            NUMPOL: 12660,
            NUMREN: 0,
            CODPROD: "1007",
            DESCPROD: "H.C.M. INDIVIDUAL",
            STSPOL: "VAL",
            DESC_STSPOL: "VALIDA",
            CODMONEDA: "DL",
            CODFORMPAGO: "M",
            DESC_FORMPAGO: "MENSUAL",
            TIPOVIG: "A",
            FECINIVIG: "2026-12-28",
            FECFINVIG: "2027-12-28",
            FECEMI: "2026-12-28",
            FECANUL: null,
            NOMTER_TIT: "LUIS",
            APETER_TIT: "COVIS",
            CODPLAN: "ECD",
            REVPLAN: "041",
            DESCPLANPROD: "CONSTISALUD $20.000",
            RELACION: "ASEGURADO",
            TOTAL_ASEGURADOS: 1,
            PRIMA_TOTAL: 315,
            SUMA_ASEGURADA: 20000,
            TOTAL_FILTERED: 4,
          },
          {
            IDEPOL: 102,
            CODPOL: "1010",
            CODOFIEMI: "100101",
            NUMPOL: 2010,
            NUMREN: 0,
            CODPROD: "1010",
            DESCPROD: "SERVICIOS FUNERARIOS INDIVIDUAL",
            STSPOL: "ANU",
            DESC_STSPOL: "ANULADA",
            CODMONEDA: "BS",
            CODFORMPAGO: "A",
            DESC_FORMPAGO: "ANUAL",
            TIPOVIG: "A",
            FECINIVIG: "2025-01-10",
            FECFINVIG: "2026-01-10",
            FECEMI: "2025-01-10",
            FECANUL: "2025-06-10",
            NOMTER_TIT: "LUIS",
            APETER_TIT: "COVIS",
            CODPLAN: "80",
            REVPLAN: "003",
            DESCPLANPROD: "3.000$ TITULAR SOLO",
            RELACION: "TITULAR",
            TOTAL_ASEGURADOS: 1,
            PRIMA_TOTAL: 32301.7,
            SUMA_ASEGURADA: 2850150,
            TOTAL_FILTERED: 4,
          },
        ],
      });

    const result = await Policies.getPoliciesByInsured({
      numid: "V-27941043",
      search: "12660",
      page: 1,
      pageSize: 6,
    });

    // Estadísticas globales
    expect(result.totalItems).toBe(4);
    expect(result.stats).toEqual({
      total: 4,
      activas: 2,
      enEspera: 1,
      anuladas: 1,
      otros: 4,
      totalGeneral: 8,
      porEstatus: { ACT: 2, VAL: 1, ANU: 1, REN: 3, MOD: 1 },
    });
    expect(result.products).toEqual([
      { codProd: "1007", label: "Salud HCM", descProd: "H.C.M. INDIVIDUAL" },
      {
        codProd: "1010",
        label: "Servicios Funerarios",
        descProd: "SERVICIOS FUNERARIOS INDIVIDUAL",
      },
    ]);

    // ACT muestra número oficial
    expect(result.items[0].numeroPoliza).toBe("1007-100101-12661");
    expect(result.items[0].numPol).toBe(12661);
    expect(result.items[0].mostrarNumeroPoliza).toBe(true);
    expect(result.items[0].moneda).toBe("USD");
    expect(result.items[0].simboloMoneda).toBe("$");

    // VAL NUNCA expone número
    expect(result.items[1].status).toBe("VAL");
    expect(result.items[1].statusLabel).toBe("En espera");
    expect(result.items[1].esEnEspera).toBe(true);
    expect(result.items[1].numPol).toBeNull();
    expect(result.items[1].numeroPoliza).toBeNull();
    expect(result.items[1].mostrarNumeroPoliza).toBe(false);
    expect(result.items[1].relacion).toBe("ASEGURADO");

    // ANU mantiene número y moneda BS
    expect(result.items[2].numeroPoliza).toBe("1010-100101-2010");
    expect(result.items[2].mostrarNumeroPoliza).toBe(true);
    expect(result.items[2].moneda).toBe("BS");
    expect(result.items[2].simboloMoneda).toBe("Bs.");

    // Solo 2 consultas (meta unificada + listado paginado con CTE)
    expect(mockConnection.execute).toHaveBeenCalledTimes(2);

    // SQL de listado usa CTE indexado (user_cli, UNION ALL, paged), filtro MAIN y protege NUMPOL cuando STSPOL = 'VAL'
    const listCallSql = mockConnection.execute.mock.calls[1][0];
    const listCallBinds = mockConnection.execute.mock.calls[1][1];
    expect(listCallSql).toContain("WITH user_cli AS");
    expect(listCallSql).toContain("UNION ALL");
    expect(listCallSql).toContain("paged AS");
    expect(listCallSql).not.toContain("OR EXISTS");
    expect(listCallSql).toContain("UPPER(TRIM(p.STSPOL)) IN ('ACT', 'VAL', 'ANU')");
    expect(listCallSql).toContain("UPPER(TRIM(p.STSPOL)) <> 'VAL'");
    expect(listCallBinds.numid).toBe(27941043);
    expect(listCallBinds.search).toBe("%12660%");
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });

  test("[S005-DPOL] Debe soportar filtros OTHER, ALL y estatus específico (ej. REN)", async () => {
    const setupEmptyQueries = () => {
      mockConnection.execute
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });
    };

    // OTHER
    setupEmptyQueries();
    await getPoliciesByInsured({ numid: 27941043, status: "OTHER" });
    expect(mockConnection.execute.mock.calls[1][0]).toContain(
      "UPPER(TRIM(p.STSPOL)) NOT IN ('ACT', 'VAL', 'ANU')",
    );

    vi.clearAllMocks();
    // ALL
    setupEmptyQueries();
    await getPoliciesByInsured({ numid: 27941043, status: "ALL" });
    const allSql = mockConnection.execute.mock.calls[1][0];
    expect(allSql).not.toContain("IN ('ACT', 'VAL', 'ANU')");
    expect(allSql).not.toContain("NOT IN ('ACT', 'VAL', 'ANU')");
    expect(allSql).not.toContain("UPPER(TRIM(p.STSPOL)) = :statusFilter");

    vi.clearAllMocks();
    // REN
    setupEmptyQueries();
    await getPoliciesByInsured({ numid: 27941043, status: "ren" });
    expect(mockConnection.execute.mock.calls[1][0]).toContain(
      "UPPER(TRIM(p.STSPOL)) = :statusFilter",
    );
    expect(mockConnection.execute.mock.calls[1][1].statusFilter).toBe("REN");
  });

  test("[S006-DPOL] getPolicyDetail debe retornar null si no existe o no pertenece al usuario", async () => {
    mockConnection.execute.mockResolvedValueOnce({ rows: [] });
    const res = await getPolicyDetail({ idepol: 999999, numid: 27941043 });
    expect(res).toBeNull();
    expect(mockConnection.close).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    const invalidRes = await getPolicyDetail({ idepol: 0, numid: 27941043 });
    expect(invalidRes).toBeNull();
    expect(mockGetAcselConnection).not.toHaveBeenCalled();
  });

  test("[S007-DPOL] getPolicyDetail debe ocultar número en VAL y agrupar asegurados/coberturas con primaIndividual y monedas", async () => {
    mockConnection.execute
      // 1. header
      .mockResolvedValueOnce({
        rows: [
          {
            IDEPOL: 3438447,
            CODPOL: "1007",
            CODOFIEMI: "100101",
            CODOFISUSC: "100101",
            NUMPOL: 12660,
            NUMREN: 0,
            CODPROD: "1007",
            DESCPROD: "H.C.M. INDIVIDUAL",
            STSPOL: "VAL",
            DESC_STSPOL: "VALIDA",
            CODMONEDA: "DL",
            CODFORMPAGO: "A",
            DESC_FORMPAGO: "ANUAL",
            TIPOVIG: "A",
            FECINGPOL: "2026-12-28",
            FECINIVIG: "2026-12-28",
            FECFINVIG: "2027-12-28",
            FECEMI: "2026-12-28",
            FECANUL: null,
            CODMOTVANUL: null,
            TEXTMOTVANUL: null,
            TIPOID_TIT: "V",
            NUMID_TIT: 27941043,
            NOMTER_TIT: "LUIS",
            APETER_TIT: "COVIS",
            EMAIL_TIT: "luis@test.com",
            TELEF_TIT: "04141234567",
            CODPLAN: "ECD",
            REVPLAN: "041",
            DESCPLANPROD: "CONSTISALUD $20.000",
            RELACION: "TITULAR",
            TOTAL_ASEGURADOS: 2,
            PRIMA_TOTAL: 315,
            SUMA_ASEGURADA: 20000,
          },
        ],
      })
      // 2. asegurados
      .mockResolvedValueOnce({
        rows: [
          {
            IDEASEG: 10,
            NUMCERT: 1,
            CODRAMOCERT: "1007",
            INDASEGTITULAR: "S",
            STSASEG: "VAL",
            CODPARENT: "0001",
            DESC_PARENT: "TITULAR MASCULINO",
            CODPLAN: "ECD",
            REVPLAN: "041",
            DESCPLANPROD: "CONSTISALUD $20.000",
            TIPOID: "V",
            NUMID: 27941043,
            SEXO: "M",
            FECNAC: "2001-04-09",
            EDAD: 25,
            FECING: "2026-12-28",
            NOMTER: "LUIS",
            APETER: "COVIS",
          },
          {
            IDEASEG: 11,
            NUMCERT: 1,
            CODRAMOCERT: "1007",
            INDASEGTITULAR: "N",
            STSASEG: "VAL",
            CODPARENT: "0005",
            DESC_PARENT: null,
            CODPLAN: "ECD",
            REVPLAN: "041",
            DESCPLANPROD: "CONSTISALUD $20.000",
            TIPOID: "M",
            NUMID: 27941043,
            SEXO: "M",
            FECNAC: "2022-01-10",
            EDAD: 4,
            FECING: "2026-12-28",
            NOMTER: "MATEO",
            APETER: "COVIS",
          },
        ],
      })
      // 3. coberturas
      .mockResolvedValueOnce({
        rows: [
          {
            IDECOBERT: 1001,
            IDEASEG: 10,
            CODCOBERT: "8064",
            DESCCOBERT: "GASTOS MEDICOS HOSPITALARIOS",
            INDCOBERTBASE: "S",
            STSCOBERT: "VAL",
            SUMAASEG: 18984400,
            SUMAASEGMONEDA: 20000,
            PRIMA: 234457.34,
            PRIMAMONEDA: 247,
            CODMONEDA: "DL",
            MTODEDMIN: 100,
            PORCDED: 0,
            INDPLAZOESPERA: "N",
          },
          {
            IDECOBERT: 1002,
            IDEASEG: 10,
            CODCOBERT: "0708",
            DESCCOBERT: "GASTOS DE ENTIERRO",
            INDCOBERTBASE: "N",
            STSCOBERT: "VAL",
            SUMAASEG: 949220,
            SUMAASEGMONEDA: 1000,
            PRIMA: 19933.62,
            PRIMAMONEDA: 21,
            CODMONEDA: "DL",
            MTODEDMIN: 0,
            PORCDED: 0,
            INDPLAZOESPERA: "S",
          },
          {
            IDECOBERT: 1003,
            IDEASEG: 10,
            CODCOBERT: "9999",
            DESCCOBERT: "COBERTURA EXCLUIDA",
            INDCOBERTBASE: "N",
            STSCOBERT: "EXC",
            SUMAASEG: 0,
            SUMAASEGMONEDA: 0,
            PRIMA: 5000,
            PRIMAMONEDA: 50,
            CODMONEDA: "DL",
            MTODEDMIN: 0,
            PORCDED: 0,
            INDPLAZOESPERA: "N",
          },
          {
            IDECOBERT: 1004,
            IDEASEG: 11,
            CODCOBERT: "8064",
            DESCCOBERT: "GASTOS MEDICOS HOSPITALARIOS",
            INDCOBERTBASE: "S",
            STSCOBERT: "VAL",
            SUMAASEG: 18984400,
            SUMAASEGMONEDA: 20000,
            PRIMA: 44613.34,
            PRIMAMONEDA: 47,
            CODMONEDA: "BS",
            MTODEDMIN: 0,
            PORCDED: 10,
            INDPLAZOESPERA: "N",
          },
        ],
      });

    const detail = await getPolicyDetail({ idepol: 3438447, numid: 27941043 });

    expect(detail).not.toBeNull();
    // Regla legal VAL en detalle
    expect(detail.numPol).toBeNull();
    expect(detail.numeroPoliza).toBeNull();
    expect(detail.mostrarNumeroPoliza).toBe(false);
    expect(detail.titular.documento).toBe("V-27941043");

    // Asegurados y suma de primaIndividual (excluye EXC)
    expect(detail.asegurados).toHaveLength(2);
    expect(detail.asegurados[0].esTitular).toBe(true);
    expect(detail.asegurados[0].primaIndividual).toBe(268);
    expect(detail.asegurados[0].coberturas).toHaveLength(3);
    expect(detail.asegurados[0].coberturas[0].esBase).toBe(true);
    expect(detail.asegurados[0].coberturas[0].deducibleMonto).toBe(100);
    expect(detail.asegurados[0].coberturas[1].plazoEspera).toBe(true);

    // Segundo asegurado con parentesco fallback y moneda BS
    expect(detail.asegurados[1].descParent).toBe("Hijo");
    expect(detail.asegurados[1].primaIndividual).toBe(44613.34);
    expect(detail.asegurados[1].coberturas[0].moneda).toBe("BS");
    expect(detail.asegurados[1].coberturas[0].simboloMoneda).toBe("Bs.");
    expect(detail.asegurados[1].coberturas[0].deduciblePorcentaje).toBe(10);

    // Listado consolidado raíz
    expect(detail.coberturas).toHaveLength(4);
    expect(detail.coberturas[0].nombreAsegurado).toBe("LUIS COVIS");
    expect(detail.coberturas[3].nombreAsegurado).toBe("MATEO COVIS");
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });

  test("[S008-DPOL] Debe relanzar el error de Oracle y garantizar el cierre de conexión", async () => {
    const dbErr = new Error("ORA-03113: end-of-file on communication channel");
    mockConnection.execute.mockRejectedValueOnce(dbErr);

    await expect(getPoliciesByInsured({ numid: 27941043 })).rejects.toThrow("ORA-03113");
    expect(mockConnection.close).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    mockConnection.execute.mockRejectedValueOnce(dbErr);

    await expect(getPolicyDetail({ idepol: 123, numid: 27941043 })).rejects.toThrow("ORA-03113");
    expect(mockConnection.close).toHaveBeenCalledTimes(1);
  });
});
