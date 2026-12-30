import { describe, test, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

vi.mock("../../src/services/policyService.js", () => ({
  default: {
    listInsuredPolicies: vi.fn(),
    getPolicyDetail: vi.fn(),
  },
}));

import policyService from "../../src/services/policyService.js";
import app from "../../src/portal.js";
import { getJwtSecret } from "../../src/middlewares/authMiddleware.js";

describe("Policy Routes - Rutas Autenticadas de Pólizas (HTTP)", () => {
  const validToken = jwt.sign(
    { username: "27941043", role: "ASEGURADO" },
    getJwtSecret(),
    { expiresIn: "1h" },
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("[C001-POLR] GET /polizas/asegurado debe rechazar sin Bearer token con 401", async () => {
    const res = await request(app).get("/apixportal/api/v1/portal/polizas/asegurado");
    expect(res.status).toBe(401);
    expect(res.body.status).toBe(false);
  });

  test("[C002-POLR] GET /polizas/asegurado debe pasar query params, retornar estructura paginada y respetar regla legal VAL", async () => {
    policyService.listInsuredPolicies.mockResolvedValueOnce({
      items: [
        {
          idePol: 3438453,
          status: "ACT",
          statusLabel: "Activa",
          numeroPoliza: "1007-100101-12661",
          mostrarNumeroPoliza: true,
        },
        {
          idePol: 3438447,
          status: "VAL",
          statusLabel: "En espera",
          numPol: null,
          numeroPoliza: null,
          mostrarNumeroPoliza: false,
        },
      ],
      pagination: {
        page: 2,
        pageSize: 10,
        totalItems: 12,
        totalPages: 2,
        hasNext: false,
        hasPrev: true,
      },
      stats: {
        total: 10,
        activas: 7,
        enEspera: 2,
        anuladas: 1,
        otros: 2,
        totalGeneral: 12,
        porEstatus: { ACT: 7, VAL: 2, ANU: 1, REN: 2 },
      },
      products: [{ codProd: "1007", label: "Salud HCM", descProd: "H.C.M. INDIVIDUAL" }],
      appliedFilters: { status: "OTHER", codprod: "1007", search: "hcm" },
    });

    const res = await request(app)
      .get("/apixportal/api/v1/portal/polizas/asegurado")
      .set("Authorization", `Bearer ${validToken}`)
      .query({ page: "2", pageSize: "10", status: "OTHER", codprod: "1007", search: "hcm" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(policyService.listInsuredPolicies).toHaveBeenCalledWith({
      user: expect.objectContaining({ username: "27941043", role: "ASEGURADO" }),
      query: { page: "2", pageSize: "10", status: "OTHER", codprod: "1007", search: "hcm" },
    });
    expect(res.body.data.items[0].numeroPoliza).toBe("1007-100101-12661");
    expect(res.body.data.items[1].numeroPoliza).toBeNull();
    expect(res.body.data.items[1].mostrarNumeroPoliza).toBe(false);
    expect(res.body.data.pagination.page).toBe(2);
    expect(res.body.data.stats.otros).toBe(2);
  });

  test("[C003-POLR] GET /polizas/:idepol debe rechazar sin Bearer token con 401", async () => {
    const res = await request(app).get("/apixportal/api/v1/portal/polizas/3438453");
    expect(res.status).toBe(401);
    expect(res.body.status).toBe(false);
  });

  test("[C004-POLR] GET /polizas/:idepol debe retornar HTTP 200 con detalle de asegurados y coberturas", async () => {
    policyService.getPolicyDetail.mockResolvedValueOnce({
      idePol: 3438453,
      status: "ACT",
      numeroPoliza: "1007-100101-12661",
      mostrarNumeroPoliza: true,
      asegurados: [{ ideAseg: 10, nombreCompleto: "LUIS COVIS" }],
      coberturas: [{ ideCobert: 1001, codCobert: "8064" }],
    });

    const res = await request(app)
      .get("/apixportal/api/v1/portal/polizas/3438453")
      .set("Authorization", `Bearer ${validToken}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.asegurados).toHaveLength(1);
    expect(res.body.data.coberturas).toHaveLength(1);
    expect(policyService.getPolicyDetail).toHaveBeenCalledWith({
      idepol: "3438453",
      user: expect.objectContaining({ username: "27941043", role: "ASEGURADO" }),
      queryNumId: null,
    });
  });

  test("[C005-POLR] GET /polizas/:idepol debe retornar HTTP 400 y 404 según error operacional", async () => {
    const badReqErr = new Error("El identificador de póliza debe ser un número entero válido.");
    badReqErr.statusCode = 400;
    badReqErr.isOperational = true;
    policyService.getPolicyDetail.mockRejectedValueOnce(badReqErr);

    const badRes = await request(app)
      .get("/apixportal/api/v1/portal/polizas/abc")
      .set("Authorization", `Bearer ${validToken}`);
    expect(badRes.status).toBe(400);
    expect(badRes.body.status).toBe(false);

    const notFoundErr = new Error("Póliza no encontrada o sin permisos para consultarla.");
    notFoundErr.statusCode = 404;
    notFoundErr.isOperational = true;
    policyService.getPolicyDetail.mockRejectedValueOnce(notFoundErr);

    const notFoundRes = await request(app)
      .get("/apixportal/api/v1/portal/polizas/999999")
      .set("Authorization", `Bearer ${validToken}`);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.status).toBe(false);
  });

  test("[C006-POLR] /docs/openapi.json debe documentar los endpoints de pólizas en Scalar", async () => {
    const res = await request(app).get("/docs/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.paths["/apixportal/api/v1/portal/polizas/asegurado"]).toBeDefined();
    expect(res.body.paths["/apixportal/api/v1/portal/polizas/{idepol}"]).toBeDefined();
  });
});
