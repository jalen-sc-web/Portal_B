import jwt from "jsonwebtoken";
import { getJwtSecret } from "../middlewares/authMiddleware.js";

export const QUOTE_RESUME_PURPOSE = "quote_emission";

const DEFAULT_VALIDITY_DAYS = 10;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const getQuoteValidityDays = () => {
  const parsed = Number(process.env.QUOTE_VALIDITY_DAYS);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_VALIDITY_DAYS;
};

export const getQuoteResumeTtl = () => {
  const configured = process.env.QUOTE_RESUME_TTL;
  if (configured && String(configured).trim()) {
    return String(configured).trim();
  }
  return `${getQuoteValidityDays()}d`;
};

export const isQuoteExpired = ({
  stscot,
  fechaCrea,
  now = new Date(),
  validityDays = getQuoteValidityDays(),
} = {}) => {
  if (String(stscot || "").trim().toUpperCase() === "VEN") {
    return true;
  }

  if (fechaCrea) {
    const created = fechaCrea instanceof Date ? fechaCrea : new Date(fechaCrea);
    if (!Number.isNaN(created.getTime())) {
      const refNow = now instanceof Date ? now : new Date(now);
      return refNow.getTime() - created.getTime() > validityDays * MS_PER_DAY;
    }
  }

  return false;
};

export const signQuoteResumeToken = ({ codCoti, codProd, email }) => {
  const idNum = Number(codCoti);
  if (!Number.isFinite(idNum) || idNum <= 0) {
    const error = new Error(
      "El código de cotización (codCoti) es obligatorio y debe ser numérico positivo.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const payload = {
    codCoti: idNum,
    codProd: codProd ? String(codProd).trim() : null,
    email: email ? String(email).trim().toLowerCase() : null,
    purpose: QUOTE_RESUME_PURPOSE,
  };

  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: getQuoteResumeTtl(),
  });
};

export const verifyQuoteResumeToken = (token) => {
  if (!token || typeof token !== "string") {
    return { valid: false, reason: "INVALID_TOKEN", payload: null };
  }

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (err) {
    if (err?.name === "TokenExpiredError") {
      return { valid: false, reason: "EXPIRED", payload: null };
    }
    return { valid: false, reason: "INVALID_TOKEN", payload: null };
  }

  if (
    !decoded ||
    decoded.purpose !== QUOTE_RESUME_PURPOSE ||
    !Number.isFinite(Number(decoded.codCoti)) ||
    Number(decoded.codCoti) <= 0
  ) {
    return { valid: false, reason: "INVALID_TOKEN", payload: null };
  }

  return { valid: true, reason: null, payload: decoded };
};

export const buildQuoteResumeUrl = (token) => {
  const rawBase = (process.env.FRONTEND_URL || "http://localhost:4200").replace(
    /\/+$/,
    "",
  );
  const rawBasePath =
    process.env.FRONTEND_BASE_PATH !== undefined
      ? process.env.FRONTEND_BASE_PATH
      : "/portal";
  const cleanedPath = String(rawBasePath || "").replace(/^\/+|\/+$/g, "");
  const normalizedPath = cleanedPath ? `/${cleanedPath}` : "";

  const baseWithPath =
    normalizedPath && !rawBase.toLowerCase().endsWith(normalizedPath.toLowerCase())
      ? `${rawBase}${normalizedPath}`
      : rawBase;

  return `${baseWithPath}/emitir/${encodeURIComponent(token)}`;
};

/**
 * Función reutilizable para generar el enlace firmado de emisión (10 días por defecto).
 * Lista para pruebas y para ser invocada por el futuro proceso de envío por correo.
 */
export const createQuoteResumeLink = ({ codCoti, codProd, email }) => {
  const token = signQuoteResumeToken({ codCoti, codProd, email });
  const url = buildQuoteResumeUrl(token);
  const validityDays = getQuoteValidityDays();
  const expiresIn = getQuoteResumeTtl();

  return { token, url, expiresIn, validityDays };
};

export default {
  QUOTE_RESUME_PURPOSE,
  getQuoteValidityDays,
  getQuoteResumeTtl,
  isQuoteExpired,
  signQuoteResumeToken,
  verifyQuoteResumeToken,
  buildQuoteResumeUrl,
  createQuoteResumeLink,
};
