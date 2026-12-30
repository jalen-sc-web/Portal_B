import Portal from "../db/Portal.js";
import { buildPasarelaUrl } from "./emision/emisionService.js";
import { isReceiptPaid } from "./emision/config/paymentVerification.config.js";
import {
  createQuoteResumeLink,
  verifyQuoteResumeToken,
  isQuoteExpired,
  getQuoteValidityDays,
  buildQuoteResumeUrl,
} from "./quoteResumeToken.js";
import {
  sendQuoteResumeEmail,
  sendPendingQuotesDigestEmail,
} from "./emision/emisionMailer.js";
import { logger, serializeError } from "../utils/logger.js";

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const quoteEmailCooldowns = new Map();
const getQuoteEmailCooldownMs = () =>
  Number(process.env.QUOTE_EMAIL_COOLDOWN_SECONDS || 120) * 1000;

const quoteCooldownCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, expiresAt] of quoteEmailCooldowns.entries()) {
    if (now >= expiresAt) {
      quoteEmailCooldowns.delete(key);
    }
  }
}, 5 * 60 * 1000);

if (quoteCooldownCleanup.unref) {
  quoteCooldownCleanup.unref();
}

const parsePdfAttachment = (pdfBase64, rawFilename) => {
  if (!pdfBase64) {
    return { pdfBuffer: null, pdfFilename: null };
  }

  if (typeof pdfBase64 !== "string") {
    const error = new Error(
      "El archivo PDF adjunto no es válido o excede el tamaño máximo permitido (5 MB).",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const cleaned = pdfBase64
    .trim()
    .replace(/^data:application\/pdf;base64,/i, "")
    .replace(/\s+/g, "");

  if (!cleaned) {
    return { pdfBuffer: null, pdfFilename: null };
  }

  const buf = Buffer.from(cleaned, "base64");
  const isPdfHeader =
    buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-";
  if (!isPdfHeader || buf.length > MAX_PDF_BYTES) {
    const error = new Error(
      "El archivo PDF adjunto no es válido o excede el tamaño máximo permitido (5 MB).",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const sanitizedBase = String(rawFilename || "cotizacion.pdf")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.pdf$/i, "");
  const pdfFilename = `${sanitizedBase || "cotizacion"}.pdf`;

  return { pdfBuffer: buf, pdfFilename };
};

function createHttpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.isOperational = true;
  return error;
}

export const getOwnerDetails = async ({ tipoid, numid, dvid }) => {
  if (!tipoid || !numid) {
    const error = new Error("Los campos tipoid y numid son requeridos.");
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const cleanDvid =
    dvid == null || dvid === "" || dvid === undefined ? 0 : dvid;

  const result = await Portal.getOwner({ tipoid, numid, dvid: cleanDvid });

  if (result.permissionError) {
    const error = new Error(result.permissionError);
    error.statusCode = 403;
    error.isOperational = true;
    throw error;
  }

  if (result.error) {
    const error = new Error(
      result.error,
      result.rawError ? { cause: result.rawError } : undefined,
    );
    error.statusCode = 500;
    error.isOperational = true;
    throw error;
  }

  let tipocli;
  switch (tipoid) {
    case "V":
    case "E":
      tipocli = "P";
      break;
    case "G":
      tipocli = "G";
      break;
    case "M":
      tipocli = "P";
      break;
    default:
      tipocli = "E";
      break;
  }

  if (!result || !result.data) {
    return {
      found: false,
      data: {
        tipocli,
        indnacional: "N",
        edocivil: "S",
      },
      message: "No se encontró el titular con los datos proporcionados.",
    };
  }

  const d = result.data;

  return {
    found: true,
    data: {
      numid,
      nomter: d.NOMTER ?? "",
      apeter: d.APETER ?? "",
      direc: d.DIREC ?? null,
      email: (d.EMAIL ?? null)?.toLowerCase(),
      codpais: d.CODPAIS ?? "001",
      descpais: d.DESCPAIS ?? null,
      codestado: d.CODESTADO ?? null,
      descestado: d.DESCESTADO ?? null,
      codciudad: d.CODCIUDAD ?? null,
      descciudad: d.DESCCIUDAD ?? null,
      codmunicipio: d.CODMUNICIPIO ?? null,
      descmunicipio: d.DESCMUNICIPIO ?? null,
      sexo: d.SEXO ?? null,
      fecnac: d.FECNAC ?? null,
      tipoid: d.TIPOID,
      indnacional: d.INDNACIONAL ?? "N",
      edocivil: d.EDOCIVIL ?? "S",
      titular: `${d.NOMTER ?? ""} ${d.APETER ?? ""}`.trim(),
      zip: d.ZIP ?? null,
      zip_desc: d.DESCZONAPOSTAL ?? null,
      codcli: d.CODCLI ?? null,
      telef1: d.TELEF1 ?? null,
      telef2: d.TELEF2 ?? null,
      indactcorreo: d.INDACTCORREO ?? null,
      indacttlf: d.INDACTTLF ?? null,
      fecmodcorreo: d.FECMODCORREO ?? null,
      fecmodtlf: d.FECMODTLF ?? null,
      tipocli,
      dvid: cleanDvid,
    },
    message: "Titular obtenido exitosamente.",
  };
};

const resolveFechaNacAndEdad = (fam) => {
  const rawDate = fam.fechanac ?? fam.fecnac;
  if (
    rawDate &&
    typeof rawDate === "string" &&
    /^\d{4}-\d{2}-\d{2}/.test(rawDate.trim())
  ) {
    const fecnac = rawDate.trim().slice(0, 10);
    const [y, m, d] = fecnac.split("-").map(Number);
    const birth = new Date(y, m - 1, d);
    if (isNaN(birth.getTime())) {
      const error = new Error(
        "La fecha de nacimiento proporcionada no es válida.",
      );
      error.statusCode = 400;
      error.isOperational = true;
      throw error;
    }
    const hoy = new Date();
    let edad = hoy.getFullYear() - birth.getFullYear();
    const mDiff = hoy.getMonth() - birth.getMonth();
    if (mDiff < 0 || (mDiff === 0 && hoy.getDate() < birth.getDate())) {
      edad--;
    }
    if (edad < 0) {
      const error = new Error("La fecha de nacimiento no puede ser futura.");
      error.statusCode = 400;
      error.isOperational = true;
      throw error;
    }
    // Edad actuarial (cumpleaños más cercano: +1 si han pasado >= 6 meses desde el último cumpleaños)
    let mesesDesdeCumple = (hoy.getMonth() - birth.getMonth() + 12) % 12;
    if (hoy.getDate() < birth.getDate()) {
      mesesDesdeCumple = (mesesDesdeCumple - 1 + 12) % 12;
    }
    if (mesesDesdeCumple >= 6) {
      edad++;
    }
    return { fecnac, edad };
  }

  if (
    fam.edad !== undefined &&
    fam.edad !== null &&
    fam.edad !== "" &&
    !isNaN(Number(fam.edad))
  ) {
    const edadNum = Number(fam.edad);
    if (edadNum < 0) {
      const error = new Error("La edad del integrante no puede ser negativa.");
      error.statusCode = 400;
      error.isOperational = true;
      throw error;
    }
    const hoy = new Date();
    const anioNac = hoy.getFullYear() - Math.floor(edadNum);
    const mm = String(hoy.getMonth() + 1).padStart(2, "0");
    const dd = String(hoy.getDate()).padStart(2, "0");
    return { fecnac: `${anioNac}-${mm}-${dd}`, edad: edadNum };
  }

  const error = new Error(
    "Cada familiar debe incluir un codParent y una fecha de nacimiento o edad válidos.",
  );
  error.statusCode = 400;
  error.isOperational = true;
  throw error;
};

const buildFuneralRateResponse = async ({ indTipoPlan, normalized }) => {
  const tipoPlan = String(indTipoPlan || (normalized.length > 1 ? "G" : "I"))
    .trim()
    .toUpperCase();
  if (tipoPlan !== "I" && tipoPlan !== "G") {
    const error = new Error(
      "El tipo de plan funerario debe ser 'I' (Individual) o 'G' (Grupo Familiar).",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const titulares = normalized.filter(
    (f) => f.codParent === "0001" || f.codParent === "0002",
  );
  if (titulares.length !== 1) {
    const error = new Error(
      "Debe incluir exactamente un asegurado titular (Masculino o Femenino).",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  if (titulares[0].edad < 18) {
    const error = new Error(
      "El asegurado titular debe ser mayor de edad (mínimo 18 años).",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  if (tipoPlan === "I" && normalized.length > 1) {
    const error = new Error(
      "El plan funerario individual solo admite al asegurado titular.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  if (tipoPlan === "G" && normalized.length > 6) {
    const error = new Error(
      "El plan funerario familiar admite hasta un máximo de 6 asegurados (titular y 5 familiares).",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const familiaresString = normalized
    .map((f) => `${f.codParent}:${f.fecnac}`)
    .join(",");
  const result = await Portal.getFuneralRate({
    indTipoPlan: tipoPlan,
    familiares: familiaresString,
  });

  if (result.permissionError) {
    const error = new Error(result.permissionError);
    error.statusCode = 403;
    error.isOperational = true;
    throw error;
  }

  if (result.error) {
    const error = new Error(
      result.error,
      result.rawError ? { cause: result.rawError } : undefined,
    );
    error.statusCode = 500;
    error.isOperational = true;
    throw error;
  }

  const rows = result.data || [];
  if (rows.length === 0) {
    return {
      found: false,
      data: { planes: [], coberturas: [], tarifasIndividuales: [] },
      message:
        "No existen planes funerarios disponibles para las edades o parentescos ingresados.",
    };
  }

  const parentCounts = new Map();
  for (const fam of normalized) {
    parentCounts.set(fam.codParent, (parentCounts.get(fam.codParent) || 0) + 1);
  }

  const planGroups = new Map();
  for (const row of rows) {
    const key = `${row.CODPLAN}-${row.REVPLAN}`;
    if (!planGroups.has(key)) {
      planGroups.set(key, {
        codPlan: row.CODPLAN,
        revPlan: row.REVPLAN,
        descPlan: row.DESCPLAN,
        indTipoPlan: row.INDTIPOPLAN || tipoPlan,
        rows: [],
      });
    }
    planGroups.get(key).rows.push(row);
  }

  const planes = [];
  const coberturas = [];
  const tarifasIndividuales = [];

  for (const group of planGroups.values()) {
    const matchedIds = new Set();
    let eligible = true;

    for (const row of group.rows) {
      if (row.PRIMACOBERT === null || row.PRIMACOBERT === undefined) {
        eligible = false;
        break;
      }
      const maxParent =
        row.MAXPARENT !== null && row.MAXPARENT !== undefined
          ? Number(row.MAXPARENT)
          : 99;
      if ((parentCounts.get(row.CODPARENT) || 0) > maxParent) {
        eligible = false;
        break;
      }
      matchedIds.add(Number(row.ID_FAMILIAR));
    }

    if (!eligible || matchedIds.size !== normalized.length) {
      continue;
    }

    const cobMap = new Map();
    const indMap = new Map();
    let primaTotal = 0;
    let sumaAsegurada = 0;

    for (const row of group.rows) {
      const primaRow = Number(row.PRIMACOBERT || 0);
      const sumaRow = Number(row.SUMAASEG || 0);
      const dedRow = Number(row.DEDUCIBLE || 0);

      primaTotal += primaRow;

      if (
        (row.CODPARENT === "0001" || row.CODPARENT === "0002") &&
        (row.CODCOBERT === "1001" || sumaAsegurada === 0)
      ) {
        sumaAsegurada = sumaRow;
      }

      const cobKey = String(row.CODCOBERT);
      if (!cobMap.has(cobKey)) {
        cobMap.set(cobKey, {
          codPlan: group.codPlan,
          revPlan: group.revPlan,
          codCobert: cobKey,
          descCobert: row.DESCCOBERT,
          prima: 0,
          sumaAseg: sumaRow,
          deducible: dedRow,
        });
      }
      const cobEntry = cobMap.get(cobKey);
      cobEntry.prima += primaRow;
      if (
        (row.CODPARENT === "0001" || row.CODPARENT === "0002") &&
        sumaRow > 0
      ) {
        cobEntry.sumaAseg = sumaRow;
      }

      const indKey = Number(row.ID_FAMILIAR);
      if (!indMap.has(indKey)) {
        indMap.set(indKey, {
          codParent: row.CODPARENT,
          edadFamiliar: Number(row.EDADFAMILIAR || 0),
          codPlan: group.codPlan,
          revPlan: group.revPlan,
          descPlan: group.descPlan,
          primaTotalIndividual: 0,
          sumaAseguradaPlan: sumaRow,
        });
      }
      indMap.get(indKey).primaTotalIndividual += primaRow;
    }

    planes.push({
      codPlan: group.codPlan,
      revPlan: group.revPlan,
      descPlan: group.descPlan,
      indTipoPlan: group.indTipoPlan,
      primaTotal,
      sumaAsegurada,
      deducible: 0,
    });

    coberturas.push(...cobMap.values());
    tarifasIndividuales.push(...indMap.values());
  }

  if (planes.length === 0) {
    return {
      found: false,
      data: { planes: [], coberturas: [], tarifasIndividuales: [] },
      message:
        "No existen planes funerarios disponibles para las edades o parentescos ingresados.",
    };
  }

  return {
    found: true,
    data: { planes, coberturas, tarifasIndividuales },
    message: "Tarifas funerarias obtenidas exitosamente.",
  };
};

const normalizeFamiliaresInput = (familiares) => {
  if (!familiares || !Array.isArray(familiares) || familiares.length === 0) {
    const error = new Error(
      "El campo familiares es requerido y debe ser un array con al menos un integrante.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  return familiares.map((fam) => {
    if (!fam.codParent) {
      const error = new Error(
        "Cada familiar debe incluir un codParent y una fecha de nacimiento o edad válidos.",
      );
      error.statusCode = 400;
      error.isOperational = true;
      throw error;
    }
    const resolved = resolveFechaNacAndEdad(fam);
    return {
      codParent: String(fam.codParent).trim(),
      fecnac: resolved.fecnac,
      edad: resolved.edad,
    };
  });
};

export const getFuneralRateDetails = async ({ indTipoPlan, familiares }) => {
  const normalized = normalizeFamiliaresInput(familiares);
  return buildFuneralRateResponse({ indTipoPlan, normalized });
};

export const getFullRateDetails = async ({ familiares }) => {
  const normalized = normalizeFamiliaresInput(familiares);

  const familiaresString = normalized
    .map((f) => `${f.codParent}:${f.fecnac}`)
    .join(",");

  const result = await Portal.getFullRate({ familiares: familiaresString });

  if (result.permissionError) {
    const error = new Error(result.permissionError);
    error.statusCode = 403;
    error.isOperational = true;
    throw error;
  }

  if (result.error) {
    const error = new Error(
      result.error,
      result.rawError ? { cause: result.rawError } : undefined,
    );
    error.statusCode = 500;
    error.isOperational = true;
    throw error;
  }

  // Validamos que result.data contenga las estructuras (completa e individual)
  const rowsCompleta = result.data?.completa || [];
  const rowsIndividual = result.data?.individual || [];

  if (rowsCompleta.length === 0 && rowsIndividual.length === 0) {
    return {
      found: false,
      data: {
        planes: [],
        coberturas: [],
        coberturasPorParentesco: [],
        tarifasIndividuales: [],
      },
      message:
        "No se encontraron tarifas disponibles para los familiares proporcionados.",
    };
  }

  // ==========================================
  // 1. Procesar y agrupar para la lista de planes
  // ==========================================
  const planesMap = new Map();

  rowsCompleta.forEach((row) => {
    const key = `${row.CODPLAN}-${row.REVPLAN}`;

    if (!planesMap.has(key)) {
      planesMap.set(key, {
        codPlan: row.CODPLAN,
        revPlan: row.REVPLAN,
        descPlan: row.DESCPLAN,
        primaTotal: 0,
        sumaAsegurada: 0,
        deducible: row.DEDUCIBLE || row.VALDED || 0,
      });
    }

    const planData = planesMap.get(key);

    // Sumamos la prima de esta cobertura al total del plan
    planData.primaTotal += Number(row.PRIMA || 0);

    // Si esta fila corresponde a la cobertura 8064, capturamos su suma asegurada para el plan
    if (row.CODCOBERT === "8064") {
      planData.sumaAsegurada = Number(row.SUMAASEG || 0);
      planData.deducible = row.DEDUCIBLE || row.VALDED || planData.deducible;
    }
  });

  const planes = Array.from(planesMap.values());

  // ==========================================
  // 2. Coberturas SUMADAS (compatible con frontend actual)
  // ==========================================
  const coberturasMap = new Map();

  rowsCompleta.forEach((row) => {
    const cobKey = `${row.CODPLAN}-${row.REVPLAN}-${row.CODCOBERT}`;
    const primaRow = Number(row.PRIMA || 0);
    const sumaRow = Number(row.SUMAASEG || 0);
    const dedRow = Number(row.DEDUCIBLE || row.VALDED || 0);

    if (!coberturasMap.has(cobKey)) {
      coberturasMap.set(cobKey, {
        codPlan: row.CODPLAN,
        revPlan: row.REVPLAN,
        codCobert: row.CODCOBERT,
        descCobert: row.DESCCOBERT,
        prima: primaRow,
        sumaAseg: sumaRow,
        deducible: dedRow,
      });
    } else {
      const cobItem = coberturasMap.get(cobKey);
      cobItem.prima += primaRow;
      if (sumaRow > cobItem.sumaAseg) {
        cobItem.sumaAseg = sumaRow;
      }
      if (dedRow > cobItem.deducible) {
        cobItem.deducible = dedRow;
      }
    }
  });

  const coberturas = Array.from(coberturasMap.values());

  // ==========================================
  // 3. Lista aparte: Coberturas SEPARADAS por integrante/parentesco
  // ==========================================
  const coberturasPorParentesco = rowsCompleta.map((row) => ({
    codPlan: row.CODPLAN,
    revPlan: row.REVPLAN,
    codCobert: row.CODCOBERT,
    nroAse: Number(row.IDFAMILIAR),
    codParent: row.CODPARENT,
    descCobert: row.DESCCOBERT,
    prima: Number(row.PRIMA || 0),
    sumaAseg: Number(row.SUMAASEG || 0),
    deducible: Number(row.DEDUCIBLE || row.VALDED || 0),
  }));

  // ==========================================
  // 4. Procesar las tarifas individuales
  // ==========================================
  const tarifasIndividuales = rowsIndividual.map((row) => ({
    codParent: row.CODPARENT,
    edadFamiliar: row.EDADFAMILIAR,
    codPlan: row.CODPLAN || null,
    revPlan: row.REVPLAN || null,
    descPlan: row.DESCPLAN,
    primaTotalIndividual: Number(row.PRIMATOTALINDIVIDUAL || 0),
    sumaAseguradaPlan: Number(row.SUMAASEGURADAPLAN || 0),
  }));

  return {
    found: true,
    data: {
      planes,
      coberturas,
      coberturasPorParentesco,
      tarifasIndividuales,
    },
    message: "Tarifas agrupadas y obtenidas exitosamente.",
  };
};

const buildValidatedQuotePayload = ({
  codProd,
  nombreAseg,
  telefono,
  email,
  prima,
  sumaAseg,
  codInter,
  codOfiEmi,
  plan,
  asegurados,
  coberturas,
  coberturasPorParentesco,
  codUsuCrea,
}) => {
  if (
    !codProd ||
    !nombreAseg ||
    prima === undefined ||
    prima === null ||
    !plan
  ) {
    const error = new Error(
      "Los datos de cabecera y del plan son obligatorios.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  if (!asegurados || !Array.isArray(asegurados) || asegurados.length === 0) {
    const error = new Error(
      "Debe incluir al menos un asegurado (titular o dependiente) en la cotización.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const fuenteCoberturas =
    Array.isArray(coberturasPorParentesco) && coberturasPorParentesco.length > 0
      ? coberturasPorParentesco
      : coberturas;

  // 2. Empaquetamos el objeto estructurado para enviarlo al modelo de Oracle (Portal.saveQuote)
  const quotePayload = {
    codProd,
    nombreAseg: nombreAseg.trim(),
    telefono: telefono || null,
    email: email || null,
    prima: Number(prima),
    sumaAseg: Number(sumaAseg || 0),
    codInter: codInter || null,
    codOfiEmi: codOfiEmi || null,
    stscot: "VAL",
    codUsuCrea,

    hcmPlan: {
      codProd: plan.codProd || codProd,
      codPlan: plan.codPlan,
      revPlan: plan.revplan || plan.revPlan || "01",
      nombrePlan: plan.nombrePlan,
      prima: Number(plan.prima),
      sumaAseg: Number(plan.sumaAseg),
      deducible: Number(plan.deducible || 0),
    },

    asegurados: asegurados.map((fam) => {
      const resolved = resolveFechaNacAndEdad(fam);
      return {
        codParent: String(fam.codParent),
        fecnac: resolved.fecnac,
        edad: resolved.edad,
        prima: Number(fam.prima || 0),
      };
    }),

    // Desglose de coberturas separado por parentesco y número de asegurado
    coberturas: (fuenteCoberturas || []).map((cob) => {
      const nroAseRaw = cob.nroAse ?? cob.nroase;
      const nroAseVal =
        nroAseRaw !== undefined && nroAseRaw !== null && nroAseRaw !== ""
          ? Number(nroAseRaw)
          : null;

      return {
        codPlan: cob.codPlan ?? null,
        revPlan: cob.revPlan ?? null,
        codCobert: String(cob.codCobert ?? cob.cod),
        codParent:
          cob.codParent !== undefined && cob.codParent !== null
            ? String(cob.codParent)
            : cob.codparent !== undefined && cob.codparent !== null
              ? String(cob.codparent)
              : null,
        nroAse: Number.isNaN(nroAseVal) ? null : nroAseVal,
        descCobert: String(cob.descCobert ?? cob.desc ?? ""),
        sumaAsegCob:
          cob.sumaAsegCob !== undefined && cob.sumaAsegCob !== null
            ? Number(cob.sumaAsegCob)
            : cob.sumaAseg !== undefined && cob.sumaAseg !== null
              ? Number(cob.sumaAseg)
              : null,
        deducible:
          cob.deducible !== undefined && cob.deducible !== null
            ? Number(cob.deducible)
            : null,
        primaCob:
          cob.primaCob !== undefined && cob.primaCob !== null
            ? Number(cob.primaCob)
            : cob.prima !== undefined && cob.prima !== null
              ? Number(cob.prima)
              : null,
      };
    }),
  };

  return quotePayload;
};

const handleSaveQuoteResult = (result) => {
  if (result.permissionError) {
    const error = new Error(result.permissionError);
    error.statusCode = 403;
    error.isOperational = true;
    throw error;
  }

  if (result.error) {
    const error = new Error(
      result.error,
      result.rawError ? { cause: result.rawError } : undefined,
    );
    error.statusCode = 500;
    error.isOperational = true;
    throw error;
  }

  if (!result.status) {
    return {
      success: false,
      message: result.message || "No se pudo guardar la cotización.",
    };
  }

  return {
    success: true,
    data: {
      codCoti: result.data?.codCoti,
      codCotiRef: result.data?.codCotiRef,
    },
    message:
      "Cotización almacenada satisfactoriamente en el esquema WEBPORTAL.",
  };
};

export const saveQuoteDetails = async ({
  codProd,
  nombreAseg,
  telefono,
  email,
  prima,
  sumaAseg,
  codInter,
  codOfiEmi,
  hcmPlan,
  asegurados,
  coberturas,
  codUsuCrea,
}) => {

  const quotePayload = buildValidatedQuotePayload({
    codProd,
    nombreAseg,
    telefono,
    email,
    prima,
    sumaAseg,
    codInter,
    codOfiEmi,
    plan: hcmPlan,
    asegurados,
    coberturas,
    codUsuCrea,
  });

  const result = await Portal.saveQuote(quotePayload);
  const response = handleSaveQuoteResult(result);
  if (response.success && response.data?.codCoti) {
    const resumeLink = createQuoteResumeLink({
      codCoti: response.data.codCoti,
      codProd,
      email,
    });
    response.data.resumeToken = resumeLink.token;
    response.data.resumeUrl = resumeLink.url;
  }
  return response;
};

export const saveFuneralQuoteDetails = async ({
  nombreAseg,
  telefono,
  email,
  prima,
  sumaAseg,
  codInter,
  codOfiEmi,
  funPlan,
  hcmPlan,
  asegurados,
  coberturas,
  codUsuCrea,
}) => {
  const quotePayload = buildValidatedQuotePayload({
    codProd: "1010",
    nombreAseg,
    telefono,
    email,
    prima,
    sumaAseg,
    codInter,
    codOfiEmi,
    plan: funPlan || hcmPlan,
    asegurados,
    coberturas,
    codUsuCrea,
  });
  console.log("Payload para guardar cotización funeraria:", quotePayload);
  const result = await Portal.saveFuneralQuote(quotePayload);
  const response = handleSaveQuoteResult(result);
  if (response.success && response.data?.codCoti) {
    const resumeLink = createQuoteResumeLink({
      codCoti: response.data.codCoti,
      codProd: "1010",
      email,
    });
    response.data.resumeToken = resumeLink.token;
    response.data.resumeUrl = resumeLink.url;
  }
  return response;
};

export const getQuoteDetails = async ({ codCoti }) => {
  // 1. Validación de parámetros de entrada
  if (!codCoti || isNaN(Number(codCoti))) {
    const error = new Error(
      "El código de cotización (codCoti) es requerido y debe ser numérico.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  // 2. Llamada directa a la función que consulta la base de datos
  const result = await Portal.getQuoteById({ codCoti: Number(codCoti) });

  // 3. Si la base de datos indicó que no se encontró
  if (!result.found) {
    return {
      found: false,
      data: null,
      message:
        result.message ||
        "No se encontró la cotización especificada para el proceso de emisión.",
    };
  }

  // 4. Retornamos el resultado directamente ya que getQuoteById ya estructuró los datos perfectamente
  return {
    found: true,
    data: result.data,
    message:
      result.message || "Cotización recuperada exitosamente para la emisión.",
  };
};

export const emitPolicyDetails = async (payload) => {
  const codCoti = payload?.cotizacion?.codcoti ?? payload?.codCoti;
  const asegurados = payload?.asegurados;
  const coberturas = payload?.coberturas;

  if (!payload || !codCoti || isNaN(Number(codCoti))) {
    const error = new Error(
      "El código de cotización (codcoti) es requerido y debe ser numérico para emitir.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  if (!Array.isArray(asegurados) || asegurados.length === 0) {
    const error = new Error(
      "Debe incluir al menos un asegurado en la solicitud de emisión.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  if (!Array.isArray(coberturas) || coberturas.length === 0) {
    const error = new Error(
      "Debe incluir las coberturas asociadas a los asegurados para emitir.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const normalizedPayload = {
    ...payload,
    cotizacion: {
      ...(payload.cotizacion || {}),
      codcoti: Number(codCoti),
      codusucrea: String(
        payload?.cotizacion?.codusucrea || "PORTALASEG",
      ).toUpperCase(),
    },
    asegurados: asegurados.map((ase, idx) => ({
      ...ase,
      nroase: Number(ase.nroase ?? idx + 1),
    })),
    coberturas: coberturas.map((cob) => ({
      ...cob,
      nroase: Number(cob.nroase ?? 1),
      indsel: cob.indsel || "S",
      sumaaseg: Number(cob.sumaaseg ?? 0),
      tasa: Number(cob.tasa ?? 0),
      prima: Number(cob.prima ?? 0),
    })),
  };

  // Verificar idempotencia y vencimiento antes de emitir en el core
  if (typeof Portal.getQuoteHeaderByCodCoti === "function") {
    const headerRes = await Portal.getQuoteHeaderByCodCoti(Number(codCoti));
    const header = headerRes?.data || null;

    if (header?.IDEPOL != null) {
      const policyRes =
        typeof Portal.getPolicyReceiptInfoByIdepol === "function"
          ? await Portal.getPolicyReceiptInfoByIdepol(header.IDEPOL)
          : { data: null };
      const policy = policyRes?.data || null;
      const stspol = policy?.STSPOL ?? null;
      const isVal = String(stspol || "").trim().toUpperCase() === "VAL";
      const isPaid =
        String(header.STSCOT || "").trim().toUpperCase() === "EMI" ||
        isReceiptPaid(policy?.STSREC);
      const activada = !isVal;
      const enRevision = isVal && !isPaid;
      const codProdHeader = String(
        header.CODPROD || normalizedPayload.cotizacion.codprod || "1007",
      );
      const numRecibo =
        policy?.NUMREC != null
          ? `${policy.CODREC || codProdHeader}-${policy.REC_CODOFIEMI || policy.CODOFIEMI || "100101"}-${policy.NUMREC}`
          : policy?.NUMPOL != null
            ? `${codProdHeader}-${policy.CODOFIEMI || "100101"}-${policy.NUMPOL}`
            : `POL-${header.IDEPOL}`;
      const montoRecibo = Number(policy?.MTOMONEDA ?? header.PRIMA ?? 0);

      return {
        success: true,
        data: {
          codCoti: Number(codCoti),
          idepol: Number(header.IDEPOL),
          numfinanc: null,
          numpolFull: policy?.NUMPOL != null ? String(policy.NUMPOL) : null,
          numpol: policy?.NUMPOL ?? null,
          numpolArmado: policy?.NUMPOL != null ? String(policy.NUMPOL) : null,
          ideop: null,
          stspol,
          activada,
          enRevision,
          reutilizada: true,
          pagoUrl:
            enRevision || isPaid
              ? null
              : buildPasarelaUrl({
                  numRecibo,
                  montoRecibo,
                  referencia:
                    header.CODCOTI_REF || `${codProdHeader}-${codCoti}`,
                  codEmi: header.IDEPOL,
                  tipoid: policy?.TIPOID || payload.titular?.tipoid || "V",
                  numid: policy?.NUMID || payload.titular?.numid || "",
                }),
          cuadro: null,
        },
        message: "La cotización ya posee una póliza emitida.",
      };
    }

    if (
      header &&
      isQuoteExpired({ stscot: header.STSCOT, fechaCrea: header.FECHACREA })
    ) {
      const error = new Error(
        `La cotización se encuentra vencida (supera los ${getQuoteValidityDays()} días de validez) y no puede ser emitida.`,
      );
      error.statusCode = 400;
      error.isOperational = true;
      throw error;
    }
  }

  const result = await Portal.emitPolicy(normalizedPayload);

  if (result.permissionError) {
    const error = new Error(result.permissionError);
    error.statusCode = 403;
    error.isOperational = true;
    throw error;
  }

  if (result.error) {
    const error = new Error(
      result.error,
      result.rawError ? { cause: result.rawError } : undefined,
    );
    error.statusCode = 500;
    error.isOperational = true;
    throw error;
  }

  const data = result.data || {};
  const idepol = data.idepol ?? null;
  const numfinanc = data.numfinanc ?? null;
  const numpolFull = data.numpolFull ?? null;
  const numpolFinal = data.numpol ?? numpolFull ?? null;
  const numpolArmado = data.numpolArmado ?? numpolFull ?? numpolFinal ?? null;
  const ideopFinal = data.ideop ?? null;
  const stspolFinal = data.stspol ?? null;
  const activada =
    typeof data.activada === "boolean"
      ? data.activada
      : Boolean(idepol != null && numpolFinal);
  const enRevision =
  typeof data.enRevision === "boolean" ? data.enRevision : !activada;
  const cuadro = enRevision ? null : (data.cuadro ?? null);
  const montoTotal = Number(
      normalizedPayload.coberturas
        .reduce((acc, c) => acc + (Number.isFinite(c.prima) ? c.prima : 0), 0)
        .toFixed(2),
    );
  const pagoUrl = enRevision
    ? null
    : buildPasarelaUrl({
        numRecibo: numpolArmado || numpolFinal || "",
        montoRecibo: data.montoRecibo ?? montoTotal,
        referencia:
          data.codCotiRef ||
          `${normalizedPayload.cotizacion.codprod || "1007"}-${codCoti}`,
        codEmi: idepol,
        tipoid: payload.titular?.tipoid,
        numid: payload.titular?.numid,
      });

  if (result.data?.idepol != null) {
    await Portal.updateQuoteIdepol(Number(codCoti), result.data.idepol);
  }

  return {
    success: true,
    data: {
      codCoti: Number(codCoti),
      idepol: idepol !== null ? Number(idepol) : null,
      numfinanc: numfinanc !== null ? Number(numfinanc) : null,
      numpolFull,
      numpol: numpolFinal,
      numpolArmado,
      ideop: ideopFinal,
      stspol: stspolFinal,
      activada,
      enRevision,
      pagoUrl,
      cuadro
    },
    message: result.message || "Póliza emitida exitosamente.",
  };
};

export const getFuneralQuoteDetails = async ({ codCoti }) => {
  if (!codCoti || isNaN(Number(codCoti))) {
    const error = new Error(
      "El código de cotización (codCoti) es requerido y debe ser numérico.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const result = await Portal.getFuneralQuoteById({ codCoti: Number(codCoti) });

  if (!result.found) {
    return {
      found: false,
      data: null,
      message:
        result.message ||
        "No se encontró la cotización funeraria especificada para el proceso de emisión.",
    };
  }

  return {
    found: true,
    data: result.data,
    message:
      result.message ||
      "Cotización funeraria recuperada exitosamente para la emisión.",
  };
};

export const getQuoteForResume = async (token) => {
  const validityDays = getQuoteValidityDays();
  const verified = verifyQuoteResumeToken(token);

  if (!verified.valid) {
    if (verified.reason === "EXPIRED") {
      return {
        resumeState: "EXPIRED",
        emittable: false,
        validityDays,
        quote: null,
        emission: null,
        message: `El enlace de esta cotización ha vencido (validez de ${validityDays} días) y ya no puede ser emitida. Por favor genera una nueva cotización.`,
      };
    }
    return {
      resumeState: "INVALID_TOKEN",
      emittable: false,
      validityDays,
      quote: null,
      emission: null,
      message: "El enlace de cotización no es válido.",
    };
  }

  const result = await Portal.getAnyQuoteById(verified.payload.codCoti);
  if (!result?.found || !result?.data) {
    return {
      resumeState: "INVALID_TOKEN",
      emittable: false,
      validityDays,
      quote: null,
      emission: null,
      message: "No se encontró la cotización asociada a este enlace.",
    };
  }

  const quote = result.data;
  const stscot = String(quote.stscot || "VAL").trim().toUpperCase();
  const idepol = quote.idepol ?? null;
  const codProd = String(quote.codProd || "");
  const producto = codProd === "1010" ? "Servicios Funerarios" : "Salud HCM";
  const quoteSummary = {
    codCoti: quote.codCoti,
    codCotiRef: quote.codCotiRef,
    codProd,
    nombrePlan:
      quote.hcmPlan?.nombrePlan || quote.funPlan?.nombrePlan || null,
    fechaCrea: quote.fechaCrea || null,
    stscot,
  };

  if (idepol != null) {
    const policyRes =
      typeof Portal.getPolicyReceiptInfoByIdepol === "function"
        ? await Portal.getPolicyReceiptInfoByIdepol(idepol)
        : { data: null };
    const policy = policyRes?.data || null;
    const numRecibo =
      policy?.NUMREC != null
        ? `${policy.CODREC || codProd || "POL"}-${policy.REC_CODOFIEMI || policy.CODOFIEMI || "100101"}-${policy.NUMREC}`
        : policy?.NUMPOL != null
          ? `${codProd || "POL"}-${policy.CODOFIEMI || "100101"}-${policy.NUMPOL}`
          : `POL-${idepol}`;
    const rawMonto = policy?.MTOMONEDA ?? quote.prima ?? null;
    const montoRecibo = rawMonto != null ? Number(rawMonto) : null;
    const codMoneda = policy?.CODMONEDA;
    const moneda = !codMoneda || codMoneda === "DL" ? "USD" : codMoneda;
    const baseEmission = {
      codEmi: quote.codCoti,
      codCoti: quote.codCoti,
      codCotiRef: quote.codCotiRef,
      codProd,
      producto,
      idepol: Number(idepol),
      numpol: policy?.NUMPOL ?? null,
      numRecibo,
      montoRecibo,
      moneda,
      numid: policy?.NUMID ? String(policy.NUMID) : "",
      modoEmision: "ORACLE",
      reutilizada: true,
    };

    if (stscot === "EMI" || isReceiptPaid(policy?.STSREC)) {
      return {
        resumeState: "ALREADY_PAID",
        emittable: false,
        validityDays,
        quote: quoteSummary,
        emission: {
          ...baseEmission,
          estatus: "PAG",
          estatusLabel: "Pagado",
          pagoUrl: null,
        },
        message:
          "Esta cotización ya fue emitida y su pago se encuentra confirmado.",
      };
    }

    if (String(policy?.STSPOL || "").trim().toUpperCase() === "VAL") {
      return {
        resumeState: "IN_REVIEW",
        emittable: false,
        validityDays,
        quote: quoteSummary,
        emission: {
          ...baseEmission,
          estatus: "PRO",
          estatusLabel: "En proceso",
          pagoUrl: null,
        },
        message:
          "Tu solicitud ya fue registrada y se encuentra en revisión por suscripción.",
      };
    }

    return {
      resumeState: "PENDING_PAYMENT",
      emittable: false,
      validityDays,
      quote: quoteSummary,
      emission: {
        ...baseEmission,
        estatus: "PEP",
        estatusLabel: "Pendiente de pago",
        pagoUrl: buildPasarelaUrl({
          numRecibo,
          montoRecibo,
          referencia: quote.codCotiRef,
          codEmi: quote.codCoti,
          tipoid: policy?.TIPOID || "V",
          numid: policy?.NUMID || "",
        }),
      },
      message: "Tu póliza ya fue emitida y está pendiente de pago.",
    };
  }

  if (isQuoteExpired({ stscot, fechaCrea: quote.fechaCrea, validityDays })) {
    return {
      resumeState: "EXPIRED",
      emittable: false,
      validityDays,
      quote: quoteSummary,
      emission: null,
      message: `Esta cotización se encuentra vencida (supera los ${validityDays} días de validez) y no puede ser emitida. Por favor genera una nueva cotización.`,
    };
  }

  return {
    resumeState: "READY_TO_EMIT",
    emittable: true,
    validityDays,
    quote,
    emission: null,
    message: "Cotización vigente lista para continuar con la emisión.",
  };
};

export const resendQuoteResumeLink = async ({
  codCoti,
  sendEmail = false,
  emailOverride = null,
}) => {
  const idNum = Number(codCoti);
  if (!Number.isFinite(idNum) || idNum <= 0) {
    const error = new Error(
      "El código de cotización (codCoti) es requerido y debe ser numérico positivo.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const result = await Portal.getAnyQuoteById(idNum);
  if (!result?.found || !result?.data) {
    const error = new Error("No se encontró la cotización especificada.");
    error.statusCode = 404;
    error.isOperational = true;
    throw error;
  }

  const quote = result.data;
  if (quote.idepol != null) {
    const error = new Error(
      "Esta cotización ya fue emitida y no requiere enlace de emisión.",
    );
    error.statusCode = 409;
    error.isOperational = true;
    throw error;
  }

  const validityDays = getQuoteValidityDays();
  if (
    isQuoteExpired({
      stscot: quote.stscot,
      fechaCrea: quote.fechaCrea,
      validityDays,
    })
  ) {
    const error = new Error(
      `La cotización se encuentra vencida (supera los ${validityDays} días de validez) y no puede ser emitida.`,
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const codProd = String(quote.codProd || "");
  const producto = codProd === "1010" ? "Servicios Funerarios" : "Salud HCM";
  const recipientEmail =
    String(emailOverride || quote.email || "").trim().toLowerCase() || null;

  const resumeLink = createQuoteResumeLink({
    codCoti: quote.codCoti,
    codProd,
    email: recipientEmail,
  });

  let mailResult = null;
  if (sendEmail) {
    if (!recipientEmail) {
      const error = new Error(
        "La cotización no tiene un correo electrónico registrado para enviar el enlace.",
      );
      error.statusCode = 400;
      error.isOperational = true;
      throw error;
    }

    try {
      mailResult = await sendQuoteResumeEmail({
        to: recipientEmail,
        nombre: quote.nombreAseg,
        codCotiRef: quote.codCotiRef,
        producto,
        nombrePlan:
          quote.hcmPlan?.nombrePlan || quote.funPlan?.nombrePlan || null,
        prima: quote.prima,
        sumaAseg: quote.sumaAseg,
        resumeUrl: resumeLink.url,
        validityDays: resumeLink.validityDays,
      });
    } catch (mailErr) {
      logger.error(
        "Error al enviar correo con enlace de emisión de cotización",
        "PortalService.resendQuoteResumeLink",
        { codCoti: quote.codCoti, error: serializeError(mailErr) },
      );
      mailResult = { sent: false, blocked: false, reason: mailErr.message };
    }
  }

  return {
    codCoti: quote.codCoti,
    codCotiRef: quote.codCotiRef,
    codProd,
    producto,
    resumeToken: resumeLink.token,
    resumeUrl: resumeLink.url,
    expiresIn: resumeLink.expiresIn,
    validityDays: resumeLink.validityDays,
    emailSent: Boolean(mailResult?.sent),
    emailBlocked: Boolean(mailResult?.blocked),
    emailReason: mailResult?.reason || null,
  };
};

export const sendQuoteEmailByResumeToken = async ({
  token,
  pdfBase64 = null,
  pdfFilename = null,
}) => {
  const verified = verifyQuoteResumeToken(token);
  const validityDays = getQuoteValidityDays();

  if (!verified.valid) {
    const error = new Error(
      verified.reason === "EXPIRED"
        ? `El enlace de esta cotización ha vencido (validez de ${validityDays} días) y ya no puede enviarse ni emitirse.`
        : "El token de la cotización no es válido.",
    );
    error.statusCode = verified.reason === "EXPIRED" ? 400 : 401;
    error.isOperational = true;
    throw error;
  }

  const result = await Portal.getAnyQuoteById(verified.payload.codCoti);
  if (!result?.found || !result?.data) {
    const error = new Error("No se encontró la cotización especificada.");
    error.statusCode = 404;
    error.isOperational = true;
    throw error;
  }

  const quote = result.data;
  if (quote.idepol != null) {
    const error = new Error("Esta cotización ya fue emitida.");
    error.statusCode = 409;
    error.isOperational = true;
    throw error;
  }

  if (
    isQuoteExpired({
      stscot: quote.stscot,
      fechaCrea: quote.fechaCrea,
      validityDays,
    })
  ) {
    const error = new Error(
      `La cotización se encuentra vencida (supera los ${validityDays} días de validez) y no es emitible.`,
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const recipientEmail = String(quote.email || "").trim().toLowerCase();
  if (!recipientEmail) {
    const error = new Error(
      "La cotización no tiene un correo electrónico registrado.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const { pdfBuffer, pdfFilename: safeFilename } = parsePdfAttachment(
    pdfBase64,
    pdfFilename || `cotizacion-${quote.codCotiRef || quote.codCoti}.pdf`,
  );

  const codProd = String(quote.codProd || "");
  const producto = codProd === "1010" ? "Servicios Funerarios" : "Salud HCM";
  const resumeUrl = buildQuoteResumeUrl(token);

  let mailResult = null;
  try {
    mailResult = await sendQuoteResumeEmail({
      to: recipientEmail,
      nombre: quote.nombreAseg,
      codCotiRef: quote.codCotiRef,
      producto,
      nombrePlan:
        quote.hcmPlan?.nombrePlan || quote.funPlan?.nombrePlan || null,
      prima: quote.prima,
      sumaAseg: quote.sumaAseg,
      resumeUrl,
      validityDays,
      pdfBuffer,
      pdfFilename: safeFilename,
    });
  } catch (mailErr) {
    logger.error(
      "Error al enviar correo de cotización por resumeToken",
      "PortalService.sendQuoteEmailByResumeToken",
      { codCoti: quote.codCoti, error: serializeError(mailErr) },
    );
    mailResult = { sent: false, blocked: false, reason: mailErr.message };
  }

  return {
    codCoti: quote.codCoti,
    codCotiRef: quote.codCotiRef,
    emailSent: Boolean(mailResult?.sent),
    emailBlocked: Boolean(mailResult?.blocked),
    emailReason: mailResult?.reason || null,
    hasAttachment: Boolean(pdfBuffer),
  };
};

const formatExpiredQuoteDateEs = (fechaCrea, referenceDate = new Date()) => {
  if (!fechaCrea) return "";
  const d = fechaCrea instanceof Date ? fechaCrea : new Date(fechaCrea);
  if (Number.isNaN(d.getTime())) return "";
  const ref =
    referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const sameYear =
    !Number.isNaN(ref.getTime()) && d.getFullYear() === ref.getFullYear();

  return new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  })
    .format(d)
    .replace(/,/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

export const requestPendingQuotesByEmail = async ({ email }) => {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    const error = new Error("Debe ingresar un correo electrónico válido.");
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  const now = Date.now();
  const existingCooldown = quoteEmailCooldowns.get(cleanEmail);
  if (existingCooldown && now < existingCooldown) {
    const remainingSeconds = Math.max(
      1,
      Math.ceil((existingCooldown - now) / 1000),
    );
    const error = new Error(
      `Ya enviamos un correo recientemente a esta dirección. Por favor espera ${remainingSeconds} segundos antes de intentarlo nuevamente.`,
    );
    error.statusCode = 429;
    error.isOperational = true;
    error.retryAfter = remainingSeconds;
    throw error;
  }

  const validityDays = getQuoteValidityDays();

  const res = await Portal.getValidPendingQuotesByEmail({
    email: cleanEmail,
    validityDays,
  });
  if (res?.error) {
    logger.error(
      "Error consultando cotizaciones vigentes por correo",
      "PortalService.requestPendingQuotesByEmail",
      { error: res.error },
    );
  }

  const rows = Array.isArray(res?.data) ? res.data : [];
  if (rows.length > 0) {
    quoteEmailCooldowns.set(cleanEmail, now + getQuoteEmailCooldownMs());

    const enriched = rows.map((q) => {
      const link = createQuoteResumeLink({
        codCoti: q.codCoti,
        codProd: q.codProd,
        email: cleanEmail,
      });
      let daysLeft = validityDays;
      if (q.fechaCrea) {
        const created = new Date(q.fechaCrea);
        if (!Number.isNaN(created.getTime())) {
          const elapsedDays = (now - created.getTime()) / MS_PER_DAY;
          daysLeft = Math.max(1, Math.ceil(validityDays - elapsedDays));
        }
      }
      return {
        ...q,
        daysLeft,
        resumeUrl: link.url,
      };
    });

    try {
      await sendPendingQuotesDigestEmail({
        to: cleanEmail,
        nombre: rows[0].nombreAseg || "",
        quotes: enriched,
        validityDays,
      });
    } catch (mailErr) {
      logger.error(
        "Error enviando correo digest de cotizaciones pendientes",
        "PortalService.requestPendingQuotesByEmail",
        { error: serializeError(mailErr) },
      );
    }

    return {
      requested: true,
      outcome: "EMAIL_SENT",
      emailSent: true,
      validityDays,
      message: `Hemos enviado un correo con el enlace para retomar tus cotizaciones pendientes y vigentes (últimos ${validityDays} días).`,
    };
  }

  // Sin cotizaciones vigentes: NO enviar correo y verificar si solo tiene vencidas
  const expiredRes = await Portal.getLatestExpiredQuoteByEmail({
    email: cleanEmail,
    validityDays,
  });
  if (expiredRes?.error) {
    logger.error(
      "Error consultando última cotización vencida por correo",
      "PortalService.requestPendingQuotesByEmail",
      { error: expiredRes.error },
    );
  }

  const expiredQuote = expiredRes?.data || null;
  if (expiredQuote) {
    const fechaTexto = formatExpiredQuoteDateEs(expiredQuote.fechaCrea, new Date(now));
    const message = fechaTexto
      ? `La cotización del ${fechaTexto} se encuentra vencida (supera los ${validityDays} días de validez), por lo que te invitamos a cotizar nuevamente.`
      : `Tu última cotización registrada se encuentra vencida (supera los ${validityDays} días de validez), por lo que te invitamos a cotizar nuevamente.`;

    return {
      requested: true,
      outcome: "ONLY_EXPIRED",
      emailSent: false,
      validityDays,
      latestExpiredQuote: {
        codCoti: expiredQuote.codCoti,
        codCotiRef: expiredQuote.codCotiRef,
        codProd: expiredQuote.codProd,
        producto: expiredQuote.producto,
        nombrePlan: expiredQuote.nombrePlan,
        fechaCrea: expiredQuote.fechaCrea,
        fechaTexto,
      },
      message,
    };
  }

  return {
    requested: true,
    outcome: "NO_QUOTES",
    emailSent: false,
    validityDays,
    message:
      "No encontramos ninguna cotización asociada a este correo electrónico. Verifica la dirección ingresada o realiza una nueva cotización.",
  };
};

export const getAutoFullRate = async ({
  codmarca,
  codmodelo,
  codversion,
  anoveh,
  codMoneda = "DL",
}) => {
  const year = Number(anoveh);
  const currentYear = new Date().getFullYear() + 1;

  if (!codmarca || !codmodelo || !codversion) {
    throw createHttpError(
      "Los campos codmarca, codmodelo y codversion son requeridos.",
      400,
    );
  }

  if (!Number.isInteger(year) || year < 1950 || year > currentYear) {
    throw createHttpError(
      "El año del vehículo (anoveh) debe ser un entero válido.",
      400,
    );
  }

  const currency = String(codMoneda || "DL").trim().toUpperCase();
  const result = await Portal.getAutoFullRate({
    codmarca: String(codmarca).trim(),
    codmodelo: String(codmodelo).trim(),
    codversion: String(codversion).trim(),
    anoveh: year,
    codMoneda: currency,
  });

  if (result?.ok === false) {
    throw createHttpError(
      result.message || "No se pudieron calcular las tarifas de automóvil.",
      422,
    );
  }

  return {
    found: true,
    data: {
      planes: result?.planes ?? [],
      coberturas: result?.coberturas ?? [],
    },
    message: result?.message || "Tarifas de automóvil calculadas exitosamente.",
  };
};

export const saveAutoQuote = async (payload = {}) => {
  const {
    codProd = "3001",
    nombreAseg,
    telefono,
    email,
    vehiculo,
    plan,
    usuarioId = null,
  } = payload;

  const cleanName = String(nombreAseg || "").trim().toUpperCase();
  const cleanEmail = String(email || "").trim().toUpperCase();
  const cleanPhone = String(telefono || "").replace(/\D/g, "");
  const year = Number(vehiculo?.anoveh);

  if (cleanName.length < 3) {
    throw createHttpError("El nombre del asegurado es requerido.", 400);
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw createHttpError("El correo electrónico no es válido.", 400);
  }

  if (!/^\d{10,11}$/.test(cleanPhone)) {
    throw createHttpError(
      "El teléfono debe contener código de área y 7 dígitos.",
      400,
    );
  }

  if (
    !vehiculo?.codmarca ||
    !vehiculo?.codmodelo ||
    !vehiculo?.codversion ||
    !Number.isInteger(year) ||
    year < 1950
  ) {
    throw createHttpError(
      "Los datos del vehículo (marca, modelo, versión y año) son obligatorios.",
      400,
    );
  }

  if (!plan || !plan.codPlan) {
    throw createHttpError("Debe seleccionar un plan válido para guardar.", 400);
  }

  const result = await Portal.saveAutoQuote({
    codProd: String(codProd).trim(),
    nombreAseg: cleanName,
    telefono: cleanPhone,
    email: cleanEmail,
    vehiculo: {
      codmarca: String(vehiculo.codmarca).trim(),
      codmodelo: String(vehiculo.codmodelo).trim(),
      codversion: String(vehiculo.codversion).trim(),
      anoveh: year,
    },
    plan,
    usuarioId,
  });

  if (result?.ok === false) {
    throw createHttpError(
      result.message || "No se pudo guardar la cotización de automóvil.",
      422,
    );
  }

  return {
    saved: true,
    data: {
      codCoti: Number(result?.codCoti || 0),
      codCotiRef: result?.codCotiRef || "",
      resumeToken: result?.resumeToken || "",
    },
    message:
      result?.message || "Cotización de automóvil guardada exitosamente.",
  };
};

export const getAutoQuoteDetails = async ({ codCoti }) => {
  if (!codCoti || isNaN(Number(codCoti))) {
    throw createHttpError(
      "El código de cotización (codCoti) es requerido y debe ser numérico.",
      400,
    );
  }

  const result = await Portal.getAutoQuoteById({ codCoti: Number(codCoti) });

  if (!result?.found) {
    return {
      found: false,
      data: null,
      message:
        result?.message ||
        "No se encontró la cotización de automóvil especificada.",
    };
  }

  return {
    found: true,
    data: result.data,
    message:
      result.message || "Cotización de automóvil recuperada exitosamente.",
  };
};

export { createQuoteResumeLink };

export default {
  getOwnerDetails,
  getFullRateDetails,
  getFuneralRateDetails,
  saveQuoteDetails,
  saveFuneralQuoteDetails,
  getQuoteDetails,
  emitPolicyDetails,
  getFuneralQuoteDetails,
  getQuoteForResume,
  resendQuoteResumeLink,
  sendQuoteEmailByResumeToken,
  requestPendingQuotesByEmail,
  createQuoteResumeLink,
  getAutoFullRate,
  saveAutoQuote,
  getAutoQuoteDetails
};
