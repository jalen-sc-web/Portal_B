import Auth from "../../db/Auth.js";
import PortalDB from "../../db/Portal.js";
import coreEmissionAdapter from "./coreEmissionAdapter.js";
import emisionCronService from "./emisionCronService.js";
import { buildEmissionPayload, cleanDigits } from "./emisionPayload.js";
import paymentVerifier from "./paymentVerifier.js";
import {
  SIMULATION_OPTIONS,
  getPaymentVerificationConfig,
} from "./config/paymentVerification.config.js";
import { PRODUCTS, resolveProduct } from "./productRegistry.js";

const STATUS_LABELS = {
  PEP: "Pendiente de pago",
  PAG: "Pagado",
};

const opError = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isOperational = true;
  return err;
};

export const buildPasarelaUrl = ({ numRecibo, montoRecibo, referencia, codEmi }) => {
  const template = process.env.PAGO_PASARELA_URL;
  if (!template || !String(template).trim()) {
    return null;
  }
  return String(template)
    .replaceAll("{numRecibo}", encodeURIComponent(numRecibo || ""))
    .replaceAll("{monto}", encodeURIComponent(montoRecibo != null ? String(montoRecibo) : ""))
    .replaceAll("{ref}", encodeURIComponent(referencia || ""))
    .replaceAll("{codEmi}", encodeURIComponent(codEmi != null ? String(codEmi) : ""));
};

export const getPublicConfig = () => {
  const emisionMode = coreEmissionAdapter.getEmissionMode();
  const paymentVerifyMode = paymentVerifier.getPaymentVerifyMode();
  return {
    emisionMode,
    paymentVerifyMode,
    simulaciones: paymentVerifyMode === "SIMULATED" ? SIMULATION_OPTIONS : [],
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
    }),
    modoEmision: coreRes.modoEmision,
    reutilizada: false,
  };
};

export const consultarEstadoPorCedula = async ({ tipoId, numId } = {}) => {
  const cleanNum = cleanDigits(numId);
  if (!cleanNum || cleanNum.length < 6 || cleanNum.length > 15) {
    throw opError("Debe ingresar un número de documento válido (6 a 15 dígitos).", 400);
  }

  const res = await PortalDB.getEmittedQuotesByDocument({ tipoId, numId: cleanNum });
  if (res?.error) {
    throw opError(res.error, 500);
  }

  const { paidStatusValues } = getPaymentVerificationConfig();

  // Privacidad estricta: en endpoint público solo se expone el estatus y referencia mínima
  return (res?.data || []).map((row) => {
    const codCoti = row.CODCOTI;
    const codProd = String(row.CODPROD || "");
    const referencia = row.CODCOTI_REF || `${codProd}-${codCoti}`;
    const stsRec = String(row.STSREC || "").trim().toUpperCase();
    const isPaid =
      String(row.STSCOT || "").trim().toUpperCase() === "EMI" ||
      (stsRec !== "" && paidStatusValues.includes(stsRec));
    const estatus = isPaid ? "PAG" : "PEP";
    const numRecibo =
      row.NUMREC != null
        ? `${row.CODREC || codProd || "POL"}-${row.REC_CODOFIEMI || row.CODOFIEMI || "100101"}-${row.NUMREC}`
        : row.NUMPOL != null
          ? `${codProd || "POL"}-${row.CODOFIEMI || "100101"}-${row.NUMPOL}`
          : row.IDEPOL != null
            ? `POL-${row.IDEPOL}`
            : null;
    const montoRecibo = row.MTOMONEDA ?? row.PRIMA ?? null;

    return {
      codEmi: codCoti,
      codProd,
      producto: PRODUCTS[codProd]?.label || codProd,
      referencia,
      estatus,
      estatusLabel: STATUS_LABELS[estatus] || estatus,
      fecha: row.FECHACREA,
      puedeValidarPago: estatus === "PEP",
      pagoUrl:
        estatus === "PEP"
          ? buildPasarelaUrl({
              numRecibo,
              montoRecibo,
              referencia,
              codEmi: codCoti,
            })
          : null,
    };
  });
};

export const verificarPago = async ({ codEmi, numid, simulacion } = {}) => {
  const idNum = Number(codEmi);
  const cleanNum = cleanDigits(numid);

  if (!idNum || isNaN(idNum)) {
    throw opError("El identificador de emisión (codEmi) es inválido.", 400);
  }
  if (!cleanNum || cleanNum.length < 6) {
    throw opError("Debe proporcionar el número de documento del titular.", 400);
  }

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

  const policyRes = await PortalDB.getPolicyReceiptInfoByIdepol(quote.IDEPOL);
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

  const verifyRes = await paymentVerifier.verifyPayment({
    emision: {
      CODEMI: idNum,
      CODCOTI: idNum,
      IDEPOL: quote.IDEPOL,
      NUMRECIBO: policy.NUMREC ?? null,
      NUMID: cleanNum,
    },
    simulacion,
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
