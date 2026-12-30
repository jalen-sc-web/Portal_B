import Policies from "../db/Policies.js";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 6;
const MAX_PAGE_SIZE = 50;
const MAX_SEARCH_LENGTH = 100;

const round2 = (value) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

export const calculatePremiumBreakdown = (primaTotal) => {
  const primaAnual = round2(primaTotal);
  const primaMensualEstimada = round2(primaAnual / 12);
  return { primaAnual, primaMensualEstimada };
};

export const enforceLegalValMask = (policy) => {
  if (!policy || typeof policy !== "object") return policy;
  const isWaiting = String(policy.status || "").trim().toUpperCase() === "VAL";
  if (!isWaiting) return policy;
  return {
    ...policy,
    esEnEspera: true,
    mostrarNumeroPoliza: false,
    numPol: null,
    numeroPoliza: null,
  };
};

const enrichPolicyItem = (item) => {
  const masked = enforceLegalValMask(item);
  const { primaAnual, primaMensualEstimada } = calculatePremiumBreakdown(
    masked.primaTotal,
  );
  return {
    ...masked,
    primaAnual,
    primaMensualEstimada,
  };
};

const extractDigits = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "").trim();
  return digits || null;
};

const resolveTargetNumId = ({ user = {}, queryNumId = null } = {}) => {
  const isAdmin = String(user?.role || "").trim().toUpperCase() === "ADMIN";
  if (isAdmin && queryNumId != null && String(queryNumId).trim() !== "") {
    return { numid: extractDigits(queryNumId), isAdmin };
  }
  if (isAdmin) {
    return { numid: extractDigits(user?.numid || user?.username), isAdmin };
  }
  return { numid: extractDigits(user?.numid || user?.username), isAdmin: false };
};

const sanitizePagination = ({ page, pageSize } = {}) => {
  const parsedPage = parseInt(page, 10);
  const parsedSize = parseInt(pageSize, 10);
  const safePage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : DEFAULT_PAGE;
  const safePageSize =
    Number.isFinite(parsedSize) && parsedSize >= 1
      ? Math.min(parsedSize, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;
  return { page: safePage, pageSize: safePageSize };
};

const sanitizeStatus = (status) => {
  const raw = String(status ?? "MAIN").trim().toUpperCase();
  if (!raw) return "MAIN";
  if (raw === "MAIN" || raw === "OTHER" || raw === "ALL") return raw;
  if (/^[A-Z0-9]{2,6}$/.test(raw)) return raw;
  return "MAIN";
};

export const listInsuredPolicies = async ({ user = {}, query = {} } = {}) => {
  const { numid } = resolveTargetNumId({ user, queryNumId: query?.numid ?? null });
  const { page, pageSize } = sanitizePagination({
    page: query?.page,
    pageSize: query?.pageSize,
  });
  const status = sanitizeStatus(query?.status);
  const codprod = String(query?.codprod || "ALL").trim().toUpperCase() || "ALL";
  const search = String(query?.search || "").trim().slice(0, MAX_SEARCH_LENGTH);

  if (!numid) {
    return {
      items: [],
      pagination: {
        page,
        pageSize,
        totalItems: 0,
        totalPages: 0,
        hasNext: false,
        hasPrev: false,
      },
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
      appliedFilters: { status, codprod, search },
    };
  }

  const dbResult = await Policies.getPoliciesByInsured({
    numid,
    search,
    status,
    codprod,
    page,
    pageSize,
  });

  const totalItems = Number(dbResult?.totalItems || 0);
  const totalPages = totalItems > 0 ? Math.ceil(totalItems / pageSize) : 0;

  return {
    items: (dbResult?.items || []).map(enrichPolicyItem),
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1 && totalPages > 0,
    },
    stats: dbResult?.stats || {
      total: 0,
      activas: 0,
      enEspera: 0,
      anuladas: 0,
      otros: 0,
      totalGeneral: 0,
      porEstatus: {},
    },
    products: dbResult?.products || [],
    appliedFilters: { status, codprod, search },
  };
};

export const getPolicyDetail = async ({
  idepol,
  user = {},
  queryNumId = null,
} = {}) => {
  const policyId = Number(idepol);
  if (!Number.isInteger(policyId) || policyId <= 0) {
    const error = new Error(
      "El identificador de póliza debe ser un número entero válido.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const { numid, isAdmin } = resolveTargetNumId({ user, queryNumId });
  if (!isAdmin && !numid) {
    const error = new Error("Póliza no encontrada.");
    error.statusCode = 404;
    error.isOperational = true;
    throw error;
  }

  const detail = await Policies.getPolicyDetail({
    idepol: policyId,
    numid,
    allowAny: isAdmin,
  });

  if (!detail) {
    const error = new Error(
      "Póliza no encontrada o sin permisos para consultarla.",
    );
    error.statusCode = 404;
    error.isOperational = true;
    throw error;
  }

  return enrichPolicyItem(detail);
};

export default {
  listInsuredPolicies,
  getPolicyDetail,
};
