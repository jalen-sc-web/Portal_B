import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/db/Policies.js", () => ({
  default: {
    getPoliciesByInsured: vi.fn(),
    getPolicyDetail: vi.fn(),
  },
}));

import Policies from "../../src/db/Policies.js";
import policyService, {
  listInsuredPolicies,
  getPolicyDetail,
  calculatePremiumBreakdown,
  enforceLegalValMask,
} from "../../src/services/policyService.js";

describe("PolicyService - Lógica de Negocio, Paginación y Regla Legal VAL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("[S001-POLS] Debe sanitizar paginación, aplicar defaults y calcular primaAnual/primaMensualEstimada", async () => {
    Policies.getPoliciesByInsured.mockResolvedValueOnce({
      items: [
        {
          idePol: 1,
          status: "ACT",
          statusLabel: "Activa",
          numPol: 12661,
          numeroPoliza: "1007-100101-12661",
          mostrarNumeroPoliza: true,
          primaTotal: 1200,
          formaPago: "A",
        },
      ],
      totalItems: 13,
      stats: {
        total: 13,
        activas: 10,
        enEspera: 2,
        anuladas: 1,
        otros: 3,
        totalGeneral: 16,
        porEstatus: { ACT: 10, VAL: 2, ANU: 1, REN: 3 },
      },
      products: [{ codProd: "1007", label: "Salud HCM", descProd: "H.C.M." }],
    });

    const res = await listInsuredPolicies({
      user: { username: "V-27941043", role: "ASEGURADO" },
      query: { page: -3, pageSize: 999, status: "  ", search: "  hcm  " },
    });

    expect(Policies.getPoliciesByInsured).toHaveBeenCalledWith({
      numid: "27941043",
      search: "hcm",
      status: "MAIN",
      codprod: "ALL",
      page: 1,
      pageSize: 50,
    });
    expect(res.pagination).toEqual({
      page: 1,
      pageSize: 50,
      totalItems: 13,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    });
    expect(res.items[0].primaAnual).toBe(1200);
    expect(res.items[0].primaMensualEstimada).toBe(100);
    expect(res.appliedFilters).toEqual({ status: "MAIN", codprod: "ALL", search: "hcm" });
  });

  test("[S002-POLS] Debe calcular totalPages, hasNext y hasPrev con defaults page=1 y pageSize=6", async () => {
    Policies.getPoliciesByInsured.mockResolvedValueOnce({
      items: [],
      totalItems: 14,
      stats: { total: 14, activas: 14, enEspera: 0, anuladas: 0, otros: 0, totalGeneral: 14, porEstatus: { ACT: 14 } },
      products: [],
    });

    const res = await policyService.listInsuredPolicies({
      user: { username: "27941043", role: "ASEGURADO" },
      query: { page: 2 },
    });

    expect(Policies.getPoliciesByInsured).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 6, status: "MAIN" }),
    );
    expect(res.pagination).toEqual({
      page: 2,
      pageSize: 6,
      totalItems: 14,
      totalPages: 3,
      hasNext: true,
      hasPrev: true,
    });
    expect(calculatePremiumBreakdown(1499)).toEqual({
      primaAnual: 1499,
      primaMensualEstimada: 124.92,
    });
  });

  test("[S003-POLS] Debe reforzar la regla legal VAL aunque DB devolviera numPol/numeroPoliza", async () => {
    Policies.getPoliciesByInsured.mockResolvedValueOnce({
      items: [
        {
          idePol: 2,
          status: "VAL",
          numPol: 12660,
          numeroPoliza: "1007-100101-12660",
          mostrarNumeroPoliza: true,
          primaTotal: 315,
        },
      ],
      totalItems: 1,
      stats: { total: 1, activas: 0, enEspera: 1, anuladas: 0, otros: 0, totalGeneral: 1, porEstatus: { VAL: 1 } },
      products: [],
    });

    const res = await listInsuredPolicies({
      user: { username: "27941043", role: "ASEGURADO" },
      query: {},
    });

    expect(res.items[0].esEnEspera).toBe(true);
    expect(res.items[0].mostrarNumeroPoliza).toBe(false);
    expect(res.items[0].numPol).toBeNull();
    expect(res.items[0].numeroPoliza).toBeNull();

    expect(
      enforceLegalValMask({ status: "val", numPol: 999, numeroPoliza: "X", mostrarNumeroPoliza: true }),
    ).toEqual({
      status: "val",
      esEnEspera: true,
      numPol: null,
      numeroPoliza: null,
      mostrarNumeroPoliza: false,
    });
  });

  test("[S004-POLS] ADMIN sin numid retorna lista vacía; con query.numid consulta esa cédula; ASEGURADO ignora query.numid", async () => {
    const emptyAdmin = await listInsuredPolicies({
      user: { username: "admin", role: "ADMIN" },
      query: {},
    });
    expect(emptyAdmin.items).toEqual([]);
    expect(emptyAdmin.pagination.totalItems).toBe(0);
    expect(Policies.getPoliciesByInsured).not.toHaveBeenCalled();

    Policies.getPoliciesByInsured.mockResolvedValueOnce({
      items: [],
      totalItems: 0,
      stats: { total: 0, activas: 0, enEspera: 0, anuladas: 0, otros: 0, totalGeneral: 0, porEstatus: {} },
      products: [],
    });
    await listInsuredPolicies({
      user: { username: "admin", role: "ADMIN" },
      query: { numid: "V-12345678", status: "OTHER" },
    });
    expect(Policies.getPoliciesByInsured).toHaveBeenLastCalledWith(
      expect.objectContaining({ numid: "12345678", status: "OTHER" }),
    );

    Policies.getPoliciesByInsured.mockResolvedValueOnce({
      items: [],
      totalItems: 0,
      stats: { total: 0, activas: 0, enEspera: 0, anuladas: 0, otros: 0, totalGeneral: 0, porEstatus: {} },
      products: [],
    });
    await listInsuredPolicies({
      user: { username: "27941043", role: "ASEGURADO" },
      query: { numid: "99999999" },
    });
    expect(Policies.getPoliciesByInsured).toHaveBeenLastCalledWith(
      expect.objectContaining({ numid: "27941043" }),
    );
  });

  test("[S005-POLS] getPolicyDetail rechaza idepol inválido con 400 y retorna 404 si DB devuelve null", async () => {
    for (const badId of ["abc", 0, -5, 1.5]) {
      await expect(
        getPolicyDetail({ idepol: badId, user: { username: "27941043", role: "ASEGURADO" } }),
      ).rejects.toMatchObject({ statusCode: 400, isOperational: true });
    }

    Policies.getPolicyDetail.mockResolvedValueOnce(null);
    await expect(
      getPolicyDetail({ idepol: 999999, user: { username: "27941043", role: "ASEGURADO" } }),
    ).rejects.toMatchObject({ statusCode: 404, isOperational: true });
  });

  test("[S006-POLS] getPolicyDetail aplica allowAny solo para ADMIN, enriquece prima y enmascara VAL", async () => {
    Policies.getPolicyDetail.mockResolvedValueOnce({
      idePol: 3438447,
      status: "VAL",
      numPol: 12660,
      numeroPoliza: "1007-100101-12660",
      mostrarNumeroPoliza: true,
      primaTotal: 315,
      asegurados: [],
      coberturas: [],
    });

    const detail = await getPolicyDetail({
      idepol: "3438447",
      user: { username: "admin", role: "ADMIN" },
      queryNumId: "27941043",
    });

    expect(Policies.getPolicyDetail).toHaveBeenCalledWith({
      idepol: 3438447,
      numid: "27941043",
      allowAny: true,
    });
    expect(detail.numPol).toBeNull();
    expect(detail.numeroPoliza).toBeNull();
    expect(detail.mostrarNumeroPoliza).toBe(false);
    expect(detail.primaAnual).toBe(315);
    expect(detail.primaMensualEstimada).toBe(26.25);

    Policies.getPolicyDetail.mockResolvedValueOnce({
      idePol: 3438453,
      status: "ACT",
      numPol: 12661,
      numeroPoliza: "1007-100101-12661",
      mostrarNumeroPoliza: true,
      primaTotal: 1499,
      asegurados: [],
      coberturas: [],
    });
    await getPolicyDetail({
      idepol: 3438453,
      user: { username: "27941043", role: "ASEGURADO" },
      queryNumId: "99999999",
    });
    expect(Policies.getPolicyDetail).toHaveBeenLastCalledWith({
      idepol: 3438453,
      numid: "27941043",
      allowAny: false,
    });
  });
});
