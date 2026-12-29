import Auth from "../../db/Auth.js";
import PortalDB from "../../db/Portal.js";
import coreEmissionAdapter from "./coreEmissionAdapter.js";
import emisionCronService from "./emisionCronService.js";
import { buildEmissionPayload, cleanDigits } from "./emisionPayload.js";
import paymentVerifier from "./paymentVerifier.js";
import { isReceiptPaid } from "./config/paymentVerification.config.js";
import { PRODUCTS, resolveProduct } from "./productRegistry.js";
import { isQuoteExpired, getQuoteValidityDays } from "../quoteResumeToken.js";

const STATUS_LABELS = {
  PEP: "Pendiente de pago",
  PRO: "En proceso",
  PAG: "Pagado",
};

const opError = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isOperational = true;
  return err;
};

// export const buildPasarelaUrl = ({ numRecibo, montoRecibo, referencia, codEmi }) => {
//   const template = process.env.PAGO_PASARELA_URL;
//   if (!template || !String(template).trim()) {
//     return null;
//   }
//   return String(template)
//     .replaceAll("{numRecibo}", encodeURIComponent(numRecibo || ""))
//     .replaceAll("{monto}", encodeURIComponent(montoRecibo != null ? String(montoRecibo) : ""))
//     .replaceAll("{ref}", encodeURIComponent(referencia || ""))
//     .replaceAll("{codEmi}", encodeURIComponent(codEmi != null ? String(codEmi) : ""));
// };

export const buildPasarelaUrl = ({
  numRecibo,
  montoRecibo,
  referencia,
  codEmi,
  tipoid,
  numid,
} = {}) => {
  const template = process.env.PAGO_PASARELA_URL;
  if (!template || !String(template).trim()) {
    return null;
  }

  const tipoClean =
    String(tipoid || "V")
      .toUpperCase()
      .replace(/[^A-Z]/g, "") || "V";
  const numClean = String(numid || "").replace(/\D/g, "");

  let built = String(template)
    .replaceAll("{tipoid}", encodeURIComponent(tipoClean))
    .replaceAll("{numid}", encodeURIComponent(numClean))
    .replaceAll("{numRecibo}", encodeURIComponent(numRecibo || ""))
    .replaceAll(
      "{monto}",
      encodeURIComponent(montoRecibo != null ? String(montoRecibo) : ""),
    )
    .replaceAll("{ref}", encodeURIComponent(referencia || ""))
    .replaceAll(
      "{codEmi}",
      encodeURIComponent(codEmi != null ? String(codEmi) : ""),
    );

  // Asegura query string válido si falta '?' tras /pagos/
  if (!built.includes("?") && built.includes("p_identification_type=")) {
    built = built.replace(
      /(\/pagos)\/?(?=p_identification_type=)/i,
      "$1/?",
    );
  }

  return built;
};

export const getPublicConfig = () => {
  const emisionMode = coreEmissionAdapter.getEmissionMode();
  return {
    emisionMode,
    pasarelaConfigurada: Boolean(process.env.PAGO_PASARELA_URL?.trim()),
  };
};

export const emitir = async (body = {}) => {
  const codCoti = Number(body.codCoti);
  if (!codCoti || isNaN(codCoti)) {
    throw opError("El código de cotización (codCoti) es obligatorio y debe ser numérico.", 400);
  }

  const product = resolveProduct(body.codProd);

  // 1. Leer cotización web existente (fuente de verdad de plan, prima, coberturas)
  const quoteRes = await product.getQuote(codCoti);
  if (!quoteRes?.found || !quoteRes?.data) {
    throw opError(
      quoteRes?.message || "No se encontró la cotización especificada para emitir.",
      404,
    );
  }

  // 1.1 Verificar idempotencia y vencimiento (10 días por defecto)
  const headerRes =
    typeof PortalDB.getQuoteHeaderByCodCoti === "function"
      ? await PortalDB.getQuoteHeaderByCodCoti(codCoti)
      : null;
  const header = headerRes?.data || null;
  const existingIdepol = header?.IDEPOL ?? quoteRes.data?.idepol ?? null;
  const stscot = header?.STSCOT ?? quoteRes.data?.stscot;
  const fechaCrea = header?.FECHACREA ?? quoteRes.data?.fechaCrea;

  if (existingIdepol != null) {
    const policyRes =
      typeof PortalDB.getPolicyReceiptInfoByIdepol === "function"
        ? await PortalDB.getPolicyReceiptInfoByIdepol(existingIdepol)
        : { data: null };
    const policy = policyRes?.data || null;
    const referencia =
      header?.CODCOTI_REF ||
      quoteRes.data?.codCotiRef ||
      `${product.codProd}-${codCoti}`;
    const isPaid =
      String(stscot || "").trim().toUpperCase() === "EMI" ||
      isReceiptPaid(policy?.STSREC);
    const isValPending =
      !isPaid && String(policy?.STSPOL || "").trim().toUpperCase() === "VAL";
    const estatus = isPaid ? "PAG" : isValPending ? "PRO" : "PEP";
    const numRecibo =
      policy?.NUMREC != null
        ? `${policy.CODREC || product.codProd}-${policy.REC_CODOFIEMI || policy.CODOFIEMI || "100101"}-${policy.NUMREC}`
        : policy?.NUMPOL != null
          ? `${product.codProd}-${policy.CODOFIEMI || "100101"}-${policy.NUMPOL}`
          : `POL-${existingIdepol}`;
    const montoRecibo = Number(
      policy?.MTOMONEDA ?? header?.PRIMA ?? quoteRes.data?.prima ?? 0,
    );
    const codMoneda = policy?.CODMONEDA;
    const moneda = !codMoneda || codMoneda === "DL" ? "USD" : codMoneda;

    return {
      codEmi: codCoti,
      codCoti,
      codCotiRef: referencia,
      codProd: product.codProd,
      producto: product.label,
      estatus,
      estatusLabel: STATUS_LABELS[estatus] || estatus,
      idepol: Number(existingIdepol),
      numpol: policy?.NUMPOL ?? null,
      ideop: null,
      stspol: policy?.STSPOL ?? null,
      numRecibo,
      montoRecibo,
      moneda,
      pagoUrl:
        estatus === "PEP"
          ? buildPasarelaUrl({
              numRecibo,
              montoRecibo,
              referencia,
              codEmi: codCoti,
              tipoid: policy?.TIPOID || body?.tipoid || "V",
              numid: policy?.NUMID || body?.numid || "",
            })
          : null,
      modoEmision: "ORACLE",
      reutilizada: true,
    };
  }

  if (isQuoteExpired({ stscot, fechaCrea })) {
    throw opError(
      `La cotización se encuentra vencida (supera los ${getQuoteValidityDays()} días de validez) y no puede ser emitida.`,
      400,
    );
  }

  // 2. Normalizar datos del formulario y construir JSON para el core
  const { payloadCore } = buildEmissionPayload(body, quoteRes.data, product);

  const codEmi = codCoti;

  // 3. Invocar adapter de emisión del core (MOCK o ORACLE)
  const coreRes = await coreEmissionAdapter.emitirEnCore({
    codEmi,
    codProd: product.codProd,
    payloadCore,
  });

  if (coreRes.idepol != null) {
    await PortalDB.updateQuoteIdepol(codCoti, coreRes.idepol);
  }

  const titularDoc =
    payloadCore?.titular ||
    payloadCore?.tomador ||
    payloadCore?.cliente ||
    body?.titular ||
    body;

  const tipoid = String(
    titularDoc?.tipoid ||
      titularDoc?.tipoId ||
      titularDoc?.documentType ||
      body?.tipoid ||
      body?.tipoId ||
      "V",
  )
    .toUpperCase()
    .replace(/[^A-Z]/g, "") || "V";

  const numid = String(
    titularDoc?.numid ||
      titularDoc?.numId ||
      titularDoc?.documentNumber ||
      titularDoc?.cedula ||
      body?.numid ||
      body?.numId ||
      "",
  ).replace(/\D/g, "");

  const referencia = payloadCore.codCotiRef;
  return {
    codEmi,
    codCoti,
    codCotiRef: referencia,
    codProd: product.codProd,
    producto: product.label,
    estatus: "PEP",
    estatusLabel: STATUS_LABELS.PEP,
    idepol: coreRes.idepol ?? null,
    numpol: coreRes.numpol ?? null,
    ideop: coreRes.ideop ?? null,
    stspol: coreRes.stspol ?? null,
    numRecibo: coreRes.numRecibo,
    montoRecibo: coreRes.montoRecibo,
    moneda: coreRes.moneda || "USD",
    pagoUrl: buildPasarelaUrl({
      numRecibo: coreRes.numRecibo,
      montoRecibo: coreRes.montoRecibo,
      referencia,
      codEmi,
      tipoid,
      numid,
    }),
    modoEmision: coreRes.modoEmision,
    reutilizada: false,
  };
};

// export const consultarEstadoPorCedula = async ({ tipoId, numId } = {}) => {
//   const cleanNum = cleanDigits(numId);
//   if (!cleanNum || cleanNum.length < 6 || cleanNum.length > 15) {
//     throw opError("Debe ingresar un número de documento válido (6 a 15 dígitos).", 400);
//   }

//   const res = await EmisionDB.findByDocument({ tipoId, numId: cleanNum });
//   if (res?.error) {
//     throw opError(res.error, 500);
//   }

//   // Privacidad estricta: en endpoint público solo se expone el estatus y referencia mínima
//   return (res?.data || []).map((row) => {
//     const codProd = String(row.CODPROD || "");
//     const estatus = String(row.STSEMI || "PEP");
//     const referencia = `${codProd}-${row.CODCOTI}`;
//     return {
//       codEmi: row.CODEMI,
//       codProd,
//       producto: PRODUCTS[codProd]?.label || codProd,
//       referencia,
//       estatus,
//       estatusLabel: STATUS_LABELS[estatus] || estatus,
//       fecha: row.FECHACREA,
//       puedeValidarPago: estatus === "PEP",
//       pagoUrl:
//         estatus === "PEP"
//           ? buildPasarelaUrl({
//               numRecibo: row.NUMRECIBO,
//               montoRecibo: row.MONTO_RECIBO,
//               referencia,
//               codEmi: row.CODEMI,
//             })
//           : null,
//     };
//   });
// };
export const consultarEstadoPorCedula = async ({ tipoId, numId } = {}) => {
  const cleanNum = cleanDigits(numId);
  if (!cleanNum || cleanNum.length < 6 || cleanNum.length > 15) {
    throw opError("Debe ingresar un número de documento válido (6 a 15 dígitos).", 400);
  }

  const res = await PortalDB.getEmittedQuotesByDocument({ tipoId, numId: cleanNum });
  if (res?.error) {
    throw opError(res.error, 500);
  }

  // Privacidad estricta: en endpoint público solo se expone el estatus y referencia mínima
  return (res?.data || []).map((row) => {
    const codCoti = row.CODCOTI;
    const codProd = String(row.CODPROD || "");
    const docTipo = String(row.TIPOID || tipoId || "V").toUpperCase();
    const docNum = cleanDigits(row.NUMID || cleanNum);
    const referencia = row.CODCOTI_REF || `${codProd}-${codCoti}`;
    const isPaid =
      String(row.STSCOT || "").trim().toUpperCase() === "EMI" ||
      isReceiptPaid(row.STSREC);
    const isValPending =
      !isPaid && String(row.STSPOL || "").trim().toUpperCase() === "VAL";
    const estatus = isPaid ? "PAG" : isValPending ? "PRO" : "PEP";
    const numRecibo =
      row.NUMREC != null
        ? `${row.CODREC || codProd || "POL"}-${row.REC_CODOFIEMI || row.CODOFIEMI || "100101"}-${row.NUMREC}`
        : row.NUMPOL != null
          ? `${codProd || "POL"}-${row.CODOFIEMI || "100101"}-${row.NUMPOL}`
          : row.IDEPOL != null
            ? `POL-${row.IDEPOL}`
            : null;
    const rawMonto = row.MTOMONEDA ?? row.PRIMA ?? null;
    const montoRecibo = rawMonto != null ? Number(rawMonto) : null;
    const codMoneda = row.CODMONEDA;
    const moneda = !codMoneda || codMoneda === "DL" ? "USD" : codMoneda;

    return {
      codEmi: codCoti,
      codProd,
      producto: PRODUCTS[codProd]?.label || codProd,
      referencia,
      estatus,
      estatusLabel: STATUS_LABELS[estatus] || estatus,
      numpol: row.NUMPOL ?? null,
      numRecibo,
      montoRecibo,
      moneda,
      fecha: row.FECHACREA,
      puedeValidarPago: estatus === "PEP",
      pagoUrl:
        estatus === "PEP"
          ? buildPasarelaUrl({
              numRecibo,
              montoRecibo,
              referencia,
              codEmi: row.CODEMI,
              tipoid: docTipo,
              numid: docNum,
              codEmi: codCoti,
            })
          : null,
    };
  });
};

export const verificarPago = async ({ codEmi, numid } = {}) => {
  const idNum = Number(codEmi);
  const cleanNum = cleanDigits(numid);

  if (!idNum || isNaN(idNum)) {
    throw opError("El identificador de emisión (codEmi) es inválido.", 400);
  }
  if (!cleanNum || cleanNum.length < 6) {
    throw opError("Debe proporcionar el número de documento del titular.", 400);
  }
console.log(idNum);

  const found = await PortalDB.getEmittedQuoteByCodCoti(idNum);
  if (found?.error) {
    throw opError(found.error, 500);
  }

  const quote = found?.data;
  if (!quote || quote.IDEPOL == null) {
    throw opError(
      "No se encontró el registro de emisión para los datos suministrados.",
      404,
    );
  }

  const policyRes = await PortalDB.getPolicyReceiptInfoByIdepol(idNum);
  if (policyRes?.error) {
    throw opError(policyRes.error, 500);
  }

  const policy = policyRes?.data;
  if (!policy || cleanDigits(policy.NUMID) !== cleanNum) {
    throw opError(
      "No se encontró el registro de emisión para los datos suministrados.",
      404,
    );
  }

  if (String(quote.STSCOT || "").trim().toUpperCase() === "EMI") {
    return {
      codEmi: idNum,
      estado: "PAGADO",
      pagado: true,
      estatus: "PAG",
      estatusLabel: STATUS_LABELS.PAG,
      mensaje:
        "Tu pago ya fue confirmado. Revisa tu correo electrónico donde te enviamos tu usuario y clave para gestionar tu póliza.",
    };
  }

  if (
    String(policy.STSPOL || "").trim().toUpperCase() === "VAL" &&
    !isReceiptPaid(policy.STSREC)
  ) {
    return {
      codEmi: idNum,
      estado: "PENDIENTE",
      pagado: false,
      estatus: "PRO",
      estatusLabel: STATUS_LABELS.PRO,
      mensaje:
        "Tu solicitud se encuentra en proceso. La cotización será válida por 15 días.",
    };
  }

  const verifyRes = await paymentVerifier.verifyPayment({
    emision: {
      CODEMI: idNum,
      CODCOTI: idNum,
      IDEPOL: quote.IDEPOL,
      NUMRECIBO: policy.NUMREC ?? null,
      NUMID: cleanNum,
    },
  });

  if (verifyRes.pagado && process.env.EMISION_CRON_TRIGGER_ON_PAY !== "false") {
    emisionCronService.triggerProvisioningAsync();
  }

  return {
    codEmi: idNum,
    estado: verifyRes.estado,
    pagado: verifyRes.pagado,
    estatus: verifyRes.pagado ? "PAG" : "PEP",
    estatusLabel: verifyRes.pagado ? STATUS_LABELS.PAG : STATUS_LABELS.PEP,
    mensaje: verifyRes.mensaje,
  };
};

export const consultarUsuarioBackup = async ({ numId } = {}) => {
  const cleanNum = cleanDigits(numId);
  if (!cleanNum || cleanNum.length < 6 || cleanNum.length > 15) {
    throw opError("Debe ingresar un número de documento válido (6 a 15 dígitos).", 400);
  }

  const res = await Auth.getUser(cleanNum, { onlyActive: false });
  if (res?.error) {
    throw opError("No se pudo verificar el estado de la cuenta en este momento.", 500);
  }

  if (res?.data) {
    return {
      existe: true,
      instruccion: "INGRESO_EXISTENTE",
      mensaje:
        "Tu usuario ya se encuentra registrado en el Portal del Asegurado. Puedes iniciar sesión con tu número de cédula.",
    };
  }

  return {
    existe: false,
    instruccion: "SOPORTE",
    mensaje:
      "Aún no encontramos un usuario creado para este documento. Si ya realizaste tu pago, por favor contacta a nuestro equipo de soporte.",
  };
};

export default {
  buildPasarelaUrl,
  getPublicConfig,
  emitir,
  consultarEstadoPorCedula,
  verificarPago,
  consultarUsuarioBackup,
};
