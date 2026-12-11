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
  const codProd = String(product.codProd || quoteData.codProd || "");
  const rawAsegurados = Array.isArray(body.asegurados) ? body.asegurados : [];
  if (rawAsegurados.length === 0) {
    throw validationError("Debe incluir al menos un asegurado (titular) para emitir.");
  }
  if (codProd === "1010" && rawAsegurados.length > 6) {
    throw validationError(
      "El plan funerario familiar admite máximo 6 asegurados (titular y 5 familiares).",
    );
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
    const pTipoId = String(p.documentType || p.tipoId || "V").trim().toUpperCase();
    const docNum = cleanDigits(p.documentNumber || p.numId);
    const fName = String(p.firstName || p.nombres || "").trim();
    const lName = String(p.lastName || p.apellidos || "").trim();
    const fecNac = normalizeDateYmd(p.birthDate || p.fecNac || p.fchnac);
    const sexo = normalizeSexo(p.sex || p.sexo);
    const edoCivil = normalizeEdoCivil(p.civilStatus || p.edoCivil);
    const esMenorSinCedula = idx > 0 && pTipoId === "M";

    if (!esMenorSinCedula && (!docNum || docNum.length < 6)) {
      throw validationError(`El asegurado #${idx + 1} requiere un número de documento válido.`);
    }
    if (!fName || !lName) {
      throw validationError(`El asegurado #${idx + 1} requiere nombres y apellidos.`);
    }
    if (!fecNac) {
      throw validationError(`El asegurado #${idx + 1} requiere fecha de nacimiento.`);
    }

    const fNameUp = fName.toUpperCase();
    const lNameUp = lName.toUpperCase();
    const codPais = String(p.country || "001");
    const codEstado = String(p.state || "").trim();
    const codCiudad = String(p.city || "").trim();
    const codMunicipio = String(p.municipality || "").trim();
    const direc = String(p.address || "").trim().toUpperCase();
    const telef1 = cleanDigits(p.phone || telefonoTitular);

    return {
      nroase: idx + 1,
      codparent: String(p.codParent || (idx === 0 ? "0001" : "0003")),
      tipoid: pTipoId,
      numid: esMenorSinCedula ? (docNum || numId) : docNum,
      dvid: esMenorSinCedula ? "" : "0",
      nomter: fNameUp,
      apeter: lNameUp,
      nomase: fNameUp,
      apease: lNameUp,
      sexo,
      fchnac: fecNac,
      fecnac: fecNac,
      edocivil: edoCivil,
      indasegtitular: idx === 0 ? "S" : "N",
      indnacional: "S",
      codpais: codPais,
      codestado: codEstado,
      codciudad: codCiudad,
      codmunicipio: codMunicipio,
      direc,
      telef1,
      telef2: null,
      email: idx === 0 ? email : String(p.email || email).trim().toLowerCase(),
    };
  });

  // Plan, prima y coberturas se toman de la cotización guardada en WEBPORTAL (fuente de verdad)
  const plan = quoteData.funPlan || quoteData.hcmPlan || {};
  const codCotiNum = Number(quoteData.codCoti || body.codCoti);
  const codPlan = String(plan.codPlan || "");
  const revPlan = String(plan.revplan || plan.revPlan || "01");
  const codInter = String(quoteData.codInter || "000001");
  const codOfiEmi = String(quoteData.codOfiEmi || "100101");
  const codUsuCrea = String(body.codUsuCrea || quoteData.codUsuCrea || "PORTALASEG").toUpperCase();
  const indTipoPlan = String(
    body.indTipoPlan ||
      plan.indTipoPlan ||
      (aseguradosNormalizados.length > 1 ? "G" : "I"),
  )
    .trim()
    .toUpperCase();

  const titularAseg = aseguradosNormalizados[0];
  const titularCore = {
    tipoper: "N",
    tipoid: tipoId,
    numid: numId,
    dvid: "0",
    nomter: nombres.toUpperCase(),
    apeter: apellidos.toUpperCase(),
    sexo: titularAseg.sexo,
    fecnac: titularAseg.fecnac,
    edocivil: titularAseg.edocivil,
    indnacional: "S",
    codpais: titularAseg.codpais,
    codestado: titularAseg.codestado,
    codciudad: titularAseg.codciudad,
    codmunicipio: titularAseg.codmunicipio,
    direc: titularAseg.direc,
    telef1: titularAseg.telef1,
    telef2: titularAseg.telef2,
    email,
  };

  const rawTomador = body.tomador;
  const tomadorNumId = cleanDigits(rawTomador?.documentNumber || rawTomador?.numId);
  const tomadorCore = tomadorNumId
    ? {
        tipoper: "N",
        tipoid: String(rawTomador.documentType || rawTomador.tipoId || tipoId)
          .trim()
          .toUpperCase(),
        numid: tomadorNumId,
        dvid: String(rawTomador.dvid || "0").trim(),
        nomter: String(rawTomador.firstName || rawTomador.nombres || nombres).trim().toUpperCase(),
        apeter: String(rawTomador.lastName || rawTomador.apellidos || apellidos).trim().toUpperCase(),
        sexo: normalizeSexo(rawTomador.sex || rawTomador.sexo || titularCore.sexo),
        fecnac: normalizeDateYmd(rawTomador.birthDate || rawTomador.fecNac || titularCore.fecnac),
        edocivil: normalizeEdoCivil(rawTomador.civilStatus || rawTomador.edoCivil || titularCore.edocivil),
        indnacional: "S",
        codpais: String(rawTomador.country || titularCore.codpais),
        codestado: String(rawTomador.state || titularCore.codestado).trim(),
        codciudad: String(rawTomador.city || titularCore.codciudad).trim(),
        codmunicipio: String(rawTomador.municipality || titularCore.codmunicipio).trim(),
        direc: String(rawTomador.address || titularCore.direc).trim().toUpperCase(),
        telef1: cleanDigits(rawTomador.phone || titularCore.telef1),
        telef2: null,
        email: String(rawTomador.email || email).trim().toLowerCase(),
      }
    : { ...titularCore };

  const coberturasCore = (Array.isArray(quoteData.coberturas) ? quoteData.coberturas : []).map(
    (c) => ({
      codplan: String(c.codPlan || c.codplan || codPlan),
      revplan: String(c.revPlan || c.revplan || revPlan),
      codramo: c.codRamo || c.codramo || codProd,
      codcobert: String(c.codCobert || c.codcobert || ""),
      indsel: String(c.indSel || c.indsel || "S").trim().toUpperCase(),
      sumaaseg: Number(c.sumaAsegCob ?? c.sumaAseg ?? c.sumaaseg ?? 0),
      tasa: Number(c.tasa ?? 0),
      prima: Number(c.primaCob ?? c.prima ?? 0),
      deducible: Number(c.deducible ?? 0),
    }),
  );

  const payloadCore = {
    version: "1.0",
    origen: "PORTAL_WEB",
    codCotiWeb: codCotiNum,
    codCotiRef: quoteData.codCotiRef || `${codProd}-${codCotiNum}`,
    codProd,
    codPlan,
    revPlan,
    nombrePlan: String(plan.nombrePlan || ""),
    codInter,
    codOfiEmi,
    prima: Number(quoteData.prima ?? plan.prima ?? 0),
    sumaAseg: Number(quoteData.sumaAseg ?? plan.sumaAseg ?? 0),
    cotizacion: {
      codcoti: codCotiNum,
      codprod: codProd,
      codinter: codInter,
      codofiemi: codOfiEmi,
      codusucrea: codUsuCrea,
      codmoneda: "DL",
      codplan: codPlan,
      revplan: revPlan,
      indtipoplan: indTipoPlan,
    },
    titular: titularCore,
    tomador: tomadorCore,
    asegurados: aseguradosNormalizados,
    coberturas: coberturasCore,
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
