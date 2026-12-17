import crypto from "crypto";
import Auth from "../../db/Auth.js";
import authService from "../authService.js";
import emisionMailer from "./emisionMailer.js";
import { PRODUCTS } from "./productRegistry.js";
import { logger, serializeError } from "../../utils/logger.js";

const isOracleUniqueConstraintError = (err) => {
  const msg = String(err?.message || "");
  return err?.errorNum === 1 || /ORA-00001/i.test(msg);
};

export const provisionForEmission = async (emisionRow) => {
  const cleanCedula = String(emisionRow?.NUMID || "").replace(/\D/g, "");
  if (!cleanCedula) {
    return {
      indUsuario: "C",
      indCorreo: "N",
      msgError: "Número de documento inválido para creación de usuario.",
    };
  }

  const codProd = String(emisionRow?.CODPROD || "");
  const producto = PRODUCTS[codProd]?.label || "Seguros Constitución";
  const codCotiRef = emisionRow?.CODCOTI
    ? `${codProd}-${emisionRow.CODCOTI}`
    : "";

  const existing = await Auth.getUser(cleanCedula, { onlyActive: false });
  if (existing?.error) {
    return {
      indUsuario: "N",
      indCorreo: "N",
      msgError: existing.error,
    };
  }

  if (existing?.data) {
    const mailRes = await emisionMailer.sendPaymentConfirmedExistingUserEmail({
      to: emisionRow.EMAIL,
      nombre: emisionRow.NOMBRE,
      codCotiRef,
      producto,
    });

    return {
      indUsuario: "E",
      indCorreo: mailRes.sent ? "S" : "N",
      msgError: mailRes.sent ? null : mailRes.reason || null,
    };
  }

  const tempPassword = crypto.randomBytes(6).toString("base64url");

  try {
    await authService.createUserByAdmin({
      username: cleanCedula,
      nombre: emisionRow.NOMBRE || "Asegurado",
      role: "ASEGURADO",
      email: emisionRow.EMAIL,
      tempPassword,
    });
  } catch (err) {
    // Protección anti-duplicación ante condiciones de carrera o restricción UNIQUE en BD
    const recheck = await Auth.getUser(cleanCedula, { onlyActive: false });
    if (recheck?.data) {
      logger.info(
        "Usuario detectado tras verificación concurrente; se evita duplicación",
        "AccountProvisioner.provisionForEmission",
        { codCoti: emisionRow?.CODCOTI, username: cleanCedula },
      );
      const mailRes = await emisionMailer.sendPaymentConfirmedExistingUserEmail({
        to: emisionRow.EMAIL,
        nombre: emisionRow.NOMBRE,
        codCotiRef,
        producto,
      });
      return {
        indUsuario: "E",
        indCorreo: mailRes.sent ? "S" : "N",
        msgError: mailRes.sent ? null : mailRes.reason || null,
      };
    }

    if (
      isOracleUniqueConstraintError(err) ||
      isOracleUniqueConstraintError(err?.rawError) ||
      /UQ_USUARIO_EMAIL/i.test(String(err?.message || "")) ||
      err?.statusCode === 400
    ) {
      logger.warn(
        "Conflicto de unicidad al crear usuario para emisión",
        "AccountProvisioner.provisionForEmission",
        { codCoti: emisionRow?.CODCOTI, username: cleanCedula, error: serializeError(err) },
      );
      return {
        indUsuario: "C",
        indCorreo: "N",
        msgError:
          err?.message ||
          "Conflicto de unicidad (cédula o correo ya registrado en WEBPORTAL.USUARIO).",
      };
    }

    logger.error(
      "Error inesperado al crear usuario desde emisión",
      "AccountProvisioner.provisionForEmission",
      { codCoti: emisionRow?.CODCOTI, username: cleanCedula, error: serializeError(err) },
    );
    throw err;
  }

  const mailRes = await emisionMailer.sendWelcomeCredentialsEmail({
    to: emisionRow.EMAIL,
    nombre: emisionRow.NOMBRE,
    username: cleanCedula,
    tempPassword,
    codCotiRef,
    producto,
  });

  return {
    indUsuario: "S",
    indCorreo: mailRes.sent ? "S" : "N",
    msgError: mailRes.sent ? null : mailRes.reason || null,
  };
};

export default {
  provisionForEmission,
};
