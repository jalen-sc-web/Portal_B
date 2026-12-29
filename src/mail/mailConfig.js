import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const LOGO_CID = "logo-constitucion";
export const LOGO_FILENAME = "logo-seguros-constitucion.png";
export const MAIL_ASSETS_DIR = path.join(__dirname, "assets");
export const MAIL_TEMPLATES_DIR = path.join(__dirname, "templates");
export const LOGO_ASSET_PATH = path.join(MAIL_ASSETS_DIR, LOGO_FILENAME);

export const isEmailAllowed = (email, whitelistConfig) => {
  if (
    !whitelistConfig ||
    typeof whitelistConfig !== "string" ||
    whitelistConfig.trim() === "" ||
    whitelistConfig.trim() === "*"
  ) {
    // Si la lista no está configurada o es '*', se permite todo (comportamiento de producción)
    return true;
  }

  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return false;

  const allowedPatterns = whitelistConfig
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  return allowedPatterns.some((pattern) => {
    if (pattern === "*" || pattern === cleanEmail) {
      return true;
    }
    // Soporta comodines de dominio: '*@dominio.com' o '@dominio.com'
    if (pattern.startsWith("*@")) {
      return cleanEmail.endsWith(pattern.slice(1));
    }
    if (pattern.startsWith("@")) {
      return cleanEmail.endsWith(pattern);
    }
    if (pattern.startsWith("*.")) {
      const domain = pattern.slice(2);
      return cleanEmail.endsWith(`@${domain}`) || cleanEmail.endsWith(`.${domain}`);
    }
    return cleanEmail === pattern;
  });
};

export const getFrontendBaseUrl = () => {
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

  if (
    normalizedPath &&
    !rawBase.toLowerCase().endsWith(normalizedPath.toLowerCase())
  ) {
    return `${rawBase}${normalizedPath}`;
  }

  return rawBase;
};

export const buildFrontendUrl = (relativePath = "") => {
  const base = getFrontendBaseUrl();
  const raw = String(relativePath || "").trim();

  if (!raw) {
    return base;
  }

  if (raw.startsWith("?")) {
    return `${base}/${raw}`;
  }

  const cleanPath = raw.replace(/^\/+/, "");
  return `${base}/${cleanPath}`;
};

export const getEmailLogoSource = () => {
  const logoUrl = (process.env.EMAIL_LOGO_URL || "").trim();
  if (logoUrl) {
    return {
      src: logoUrl,
      useCid: false,
      cid: LOGO_CID,
    };
  }

  return {
    src: `cid:${LOGO_CID}`,
    useCid: true,
    cid: LOGO_CID,
  };
};

export const getMailerConfig = () => {
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from =
    process.env.SMTP_FROM || '"Seguros Constitución" <no-reply@constitucion.com>';
  const frontendUrl = process.env.FRONTEND_URL || "http://localhost:4200";
  const frontendBasePath =
    process.env.FRONTEND_BASE_PATH !== undefined
      ? process.env.FRONTEND_BASE_PATH
      : "/portal";
  const whitelist = process.env.EMAIL_WHITELIST || "";
  const logoUrl = (process.env.EMAIL_LOGO_URL || "").trim();

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    frontendUrl,
    frontendBasePath,
    whitelist,
    logoUrl,
  };
};

export default {
  LOGO_CID,
  LOGO_FILENAME,
  MAIL_ASSETS_DIR,
  MAIL_TEMPLATES_DIR,
  LOGO_ASSET_PATH,
  isEmailAllowed,
  getFrontendBaseUrl,
  buildFrontendUrl,
  getEmailLogoSource,
  getMailerConfig,
};
