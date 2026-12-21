import { describe, test, expect, vi, beforeEach } from "vitest";
import request from "supertest";

vi.mock("../../src/services/emision/emisionService.js", () => ({
  default: {
    getPublicConfig: vi.fn(),
    emitir: vi.fn(),
    consultarEstadoPorCedula: vi.fn(),
    verificarPago: vi.fn(),
    consultarUsuarioBackup: vi.fn(),
  },
}));

import emisionService from "../../src/services/emision/emisionService.js";
import app from "../../src/portal.js";

describe("Emision Routes (HTTP)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("GET /apixportal/api/v1/emision/config debería devolver configuración pública", async () => {
    emisionService.getPublicConfig.mockReturnValue({
      emisionMode: "ORACLE",
      pasarelaConfigurada: true,
    });

    const res = await request(app).get("/apixportal/api/v1/emision/config");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data).toEqual({
      emisionMode: "ORACLE",
      pasarelaConfigurada: true,
    });
  });

  test("POST /apixportal/api/v1/emision/emitir debería devolver 201 al emitir", async () => {
    emisionService.emitir.mockResolvedValue({
      codEmi: 101,
      codCoti: 55,
      codCotiRef: "1007-55",
      estatus: "PEP",
      reutilizada: false,
    });

    const res = await request(app)
      .post("/apixportal/api/v1/emision/emitir")
      .send({ codCoti: 55, codProd: "1007" });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe(true);
    expect(res.body.data.codEmi).toBe(101);
  });

  test("GET /apixportal/api/v1/emision/estado debería consultar por cédula", async () => {
    emisionService.consultarEstadoPorCedula.mockResolvedValue([
      { codEmi: 101, estatus: "PEP", referencia: "1007-55" },
    ]);

    const res = await request(app)
      .get("/apixportal/api/v1/emision/estado")
      .query({ tipoid: "V", numid: "12345678" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data).toHaveLength(1);
  });

  test("POST /apixportal/api/v1/emision/:codEmi/verificar-pago debería retornar resultado de verificación", async () => {
    emisionService.verificarPago.mockResolvedValue({
      codEmi: 101,
      estado: "PAGADO",
      pagado: true,
      estatus: "PAG",
      mensaje: "Confirmado",
    });

    const res = await request(app)
      .post("/apixportal/api/v1/emision/101/verificar-pago")
      .send({ numid: "12345678", simulacion: "PAGADO" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.pagado).toBe(true);
    expect(emisionService.verificarPago).toHaveBeenCalledWith({
      codEmi: "101",
      numid: "12345678",
    });
  });

  test("POST /apixportal/api/v1/emision/consultar-usuario debería devolver instrucción de soporte o ingreso", async () => {
    emisionService.consultarUsuarioBackup.mockResolvedValue({
      existe: false,
      instruccion: "SOPORTE",
      mensaje: "Contacta a soporte.",
    });

    const res = await request(app)
      .post("/apixportal/api/v1/emision/consultar-usuario")
      .send({ tipoid: "V", numid: "12345678" });

    expect(res.status).toBe(200);
    expect(res.body.data.instruccion).toBe("SOPORTE");
  });
});
