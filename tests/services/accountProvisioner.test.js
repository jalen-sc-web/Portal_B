import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/db/Auth.js", () => ({
  default: {
    getUser: vi.fn(),
  },
}));

vi.mock("../../src/services/authService.js", () => ({
  default: {
    createUserByAdmin: vi.fn(),
  },
}));

vi.mock("../../src/services/emision/emisionMailer.js", () => ({
  default: {
    sendWelcomeCredentialsEmail: vi.fn(),
    sendPaymentConfirmedExistingUserEmail: vi.fn(),
  },
}));

import Auth from "../../src/db/Auth.js";
import authService from "../../src/services/authService.js";
import emisionMailer from "../../src/services/emision/emisionMailer.js";
import accountProvisioner from "../../src/services/emision/accountProvisioner.js";

describe("AccountProvisioner", () => {
  const baseRow = {
    CODEMI: 15,
    CODCOTI: 44,
    CODPROD: "1007",
    NUMID: "12345678",
    NOMBRE: "JUAN PEREZ",
    EMAIL: "juan@example.com",
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("debería crear usuario nuevo (cédula/cédula, ASEGURADO) y enviar correo de bienvenida", async () => {
    Auth.getUser.mockResolvedValue({ data: null });
    authService.createUserByAdmin.mockResolvedValue({ username: "12345678" });
    emisionMailer.sendWelcomeCredentialsEmail.mockResolvedValue({ sent: true });

    const res = await accountProvisioner.provisionForEmission(baseRow);

    expect(authService.createUserByAdmin).toHaveBeenCalledWith({
      username: "12345678",
      nombre: "JUAN PEREZ",
      role: "ASEGURADO",
      email: "juan@example.com",
      tempPassword: expect.any(String),
    });
    expect(emisionMailer.sendWelcomeCredentialsEmail).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ indUsuario: "S", indCorreo: "S", msgError: null });
  });

  test("si el usuario ya existe no debe recrearlo y debe enviar correo de confirmación", async () => {
    Auth.getUser.mockResolvedValue({ data: { CODUSU: "12345678" } });
    emisionMailer.sendPaymentConfirmedExistingUserEmail.mockResolvedValue({ sent: true });

    const res = await accountProvisioner.provisionForEmission(baseRow);

    expect(authService.createUserByAdmin).not.toHaveBeenCalled();
    expect(emisionMailer.sendPaymentConfirmedExistingUserEmail).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ indUsuario: "E", indCorreo: "S", msgError: null });
  });

  test("si falla el envío SMTP no debe fallar la creación del usuario", async () => {
    Auth.getUser.mockResolvedValue({ data: null });
    authService.createUserByAdmin.mockResolvedValue({ username: "12345678" });
    emisionMailer.sendWelcomeCredentialsEmail.mockResolvedValue({
      sent: false,
      reason: "SMTP no configurado",
    });

    const res = await accountProvisioner.provisionForEmission(baseRow);

    expect(res).toEqual({
      indUsuario: "S",
      indCorreo: "N",
      msgError: "SMTP no configurado",
    });
  });

  test("ante ORA-00001 concurrente en PK debe resolver idempotentemente como usuario existente (E)", async () => {
    Auth.getUser
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { CODUSU: "12345678" } });
    authService.createUserByAdmin.mockRejectedValue({
      errorNum: 1,
      message: "ORA-00001: unique constraint (WEBPORTAL.PK_WEBPORTAL_USUARIO) violated",
    });
    emisionMailer.sendPaymentConfirmedExistingUserEmail.mockResolvedValue({ sent: true });

    const res = await accountProvisioner.provisionForEmission(baseRow);

    expect(res.indUsuario).toBe("E");
    expect(res.indCorreo).toBe("S");
  });

  test("ante ORA-00001 en UQ_USUARIO_EMAIL (correo duplicado en otra cédula) debe marcar conflicto C", async () => {
    Auth.getUser.mockResolvedValue({ data: null });
    authService.createUserByAdmin.mockRejectedValue({
      errorNum: 1,
      message: "ORA-00001: unique constraint (WEBPORTAL.UQ_USUARIO_EMAIL) violated",
    });

    const res = await accountProvisioner.provisionForEmission(baseRow);

    expect(res.indUsuario).toBe("C");
    expect(res.indCorreo).toBe("N");
    expect(res.msgError).toContain("UQ_USUARIO_EMAIL");
  });
});
