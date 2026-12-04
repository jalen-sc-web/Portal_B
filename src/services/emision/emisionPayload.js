export const cleanDigits = (value) => String(value || "").replace(/\D/g, "");

export const normalizeSexo = (raw) => {
  const val = String(raw || "").trim().toUpperCase();
  if (val === "M" || val.startsWith("MASC")) return "M";
  if (val === "F" || val.startsWith("FEM")) return "F";
  return val.slice(0, 1);
};

export const normalizeEdoCivil = (raw) => {
  const val = String(raw || "").trim().toUpperCase();
  if (val === "S" || val.startsWith("SOLT")) return "S";
  if (val === "C" || val.startsWith("CAS")) return "C";
  if (val === "D" || val.startsWith("DIV")) return "D";
  if (val === "V" || val.startsWith("VIU")) return "V";
  return val.slice(0, 1);
};

export const normalizeDateYmd = (raw) => {
  const str = String(raw || "").trim();
  if (!str) return "";
  return str.includes("T") ? str.slice(0, 10) : str.slice(0, 10);
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validationError = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  error.isOperational = true;
  return error;
};

export const buildEmissionPayload = (body = {}, quoteData = {}, product = {}) => {
  const rawAsegurados = Array.isArray(body.asegurados) ? body.asegurados : [];
  if (rawAsegurados.length === 0) {
    throw validationError("Debe incluir al menos un asegurado (titular) para emitir.");
  }

  const titularRaw = rawAsegurados[0];
  const tipoId = String(titularRaw.documentType || titularRaw.tipoId || "V")
    .trim()
    .toUpperCase();
  const numId = cleanDigits(titularRaw.documentNumber || titularRaw.numId);

  if (!numId || numId.length < 6 || numId.length > 15) {
    throw validationError("El número de documento del titular debe tener entre 6 y 15 dígitos.");
  }

  const nombres = String(titularRaw.firstName || titularRaw.nombres || "").trim();
  const apellidos = String(titularRaw.lastName || titularRaw.apellidos || "").trim();
  if (!nombres || !apellidos) {
    throw validationError("Los nombres y apellidos del titular son obligatorios.");
  }

  const email = String(body.holder?.email || body.email || quoteData.email || "")
    .trim()
    .toLowerCase();
  if (!email || !EMAIL_REGEX.test(email)) {
    throw validationError("Debe proporcionar un correo electrónico válido para el titular.");
  }

  const telefonoTitular = cleanDigits(
    titularRaw.phone || body.holder?.phone || quoteData.telefono || "",
  );
  if (!telefonoTitular || telefonoTitular.length < 7) {
    throw validationError("Debe proporcionar un teléfono de contacto válido para el titular.");
  }

  const aseguradosNormalizados = rawAsegurados.map((p, idx) => {
    const docNum = cleanDigits(p.documentNumber || p.numId);
    const fName = String(p.firstName || p.nombres || "").trim();
    const lName = String(p.lastName || p.apellidos || "").trim();
    const fecNac = normalizeDateYmd(p.birthDate || p.fecNac);
    const sexo = normalizeSexo(p.sex || p.sexo);
    const edoCivil = normalizeEdoCivil(p.civilStatus || p.edoCivil);

    if (!docNum || docNum.length < 6) {
      throw validationError(`El asegurado #${idx + 1} requiere un número de documento válido.`);
    }
    if (!fName || !lName) {
      throw validationError(`El asegurado #${idx + 1} requiere nombres y apellidos.`);
    }
    if (!fecNac) {
      throw validationError(`El asegurado #${idx + 1} requiere fecha de nacimiento.`);
    }

    return {
      nroAse: idx + 1,
      codParent: String(p.codParent || (idx === 0 ? "0001" : "0003")),
      tipoId: String(p.documentType || p.tipoId || "V").trim().toUpperCase(),
      numId: docNum,
      nombres: fName.toUpperCase(),
      apellidos: lName.toUpperCase(),
      sexo,
      fecNac,
      edoCivil,
      telefono: cleanDigits(p.phone || telefonoTitular),
      direccion: {
        codPais: String(p.country || "001"),
        codEstado: String(p.state || "").trim(),
        codCiudad: String(p.city || "").trim(),
        codMunicipio: String(p.municipality || "").trim(),
        direc: String(p.address || "").trim().toUpperCase(),
      },
    };
  });

  // Plan, prima y coberturas se toman de la cotización guardada en WEBPORTAL (fuente de verdad)
  const plan = quoteData.hcmPlan || quoteData.funPlan || {};
  const payloadCore = {
    version: "1.0",
    origen: "PORTAL_WEB",
    codCotiWeb: Number(quoteData.codCoti || body.codCoti),
    codCotiRef: quoteData.codCotiRef || `${product.codProd}-${quoteData.codCoti || body.codCoti}`,
    codProd: String(product.codProd || quoteData.codProd),
    codPlan: String(plan.codPlan || ""),
    revPlan: String(plan.revplan || plan.revPlan || "01"),
    nombrePlan: String(plan.nombrePlan || ""),
    codInter: String(quoteData.codInter || "000001"),
    codOfiEmi: String(quoteData.codOfiEmi || "100101"),
    prima: Number(quoteData.prima ?? plan.prima ?? 0),
    sumaAseg: Number(quoteData.sumaAseg ?? plan.sumaAseg ?? 0),
    tomador: {
      tipoId,
      numId,
      nombres: nombres.toUpperCase(),
      apellidos: apellidos.toUpperCase(),
      sexo: normalizeSexo(titularRaw.sex || titularRaw.sexo),
      fecNac: normalizeDateYmd(titularRaw.birthDate || titularRaw.fecNac),
      edoCivil: normalizeEdoCivil(titularRaw.civilStatus || titularRaw.edoCivil),
      telefono: telefonoTitular,
      email,
      direccion: aseguradosNormalizados[0].direccion,
    },
    asegurados: aseguradosNormalizados,
    coberturas: Array.isArray(quoteData.coberturas) ? quoteData.coberturas : [],
  };

  return {
    titular: {
      tipoId,
      numId,
      nombreCompleto: `${nombres} ${apellidos}`.trim().toUpperCase(),
      email,
      telefono: telefonoTitular,
    },
    payloadCore,
  };
};

export default {
  cleanDigits,
  normalizeSexo,
  normalizeEdoCivil,
  normalizeDateYmd,
  buildEmissionPayload,
};
