import Auth from "../../db/Auth.js";
import EmisionDB from "../../db/Emision.js";
import coreEmissionAdapter from "./coreEmissionAdapter.js";
import emisionCronService from "./emisionCronService.js";
import { buildEmissionPayload, cleanDigits } from "./emisionPayload.js";
import paymentVerifier from "./paymentVerifier.js";
import { SIMULATION_OPTIONS } from "./config/paymentVerification.config.js";
import { PRODUCTS, resolveProduct } from "./productRegistry.js";
import { logger } from "../../utils/logger.js";

const STATUS_LABELS = {
  PRO: "En proceso",
  PEP: "Pendiente de pago",
  PAG: "Pagado",
  ERR: "Con error",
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

const formatEmissionSummary = (row, { reutilizada = false } = {}) => {
  const codProd = String(row.CODPROD || "");
  const producto = PRODUCTS[codProd]?.label || codProd;
  const referencia = `${codProd}-${row.CODCOTI}`;
  const estatus = String(row.STSEMI || "PEP");

  return {
    codEmi: row.CODEMI,
    codCoti: row.CODCOTI,
    codCotiRef: referencia,
    codProd,
    producto,
    estatus,
    estatusLabel: STATUS_LABELS[estatus] || estatus,
    numRecibo: row.NUMRECIBO || null,
    montoRecibo: row.MONTO_RECIBO ?? null,
    moneda: row.MONEDA || "USD",
    pagoUrl: buildPasarelaUrl({
      numRecibo: row.NUMRECIBO,
      montoRecibo: row.MONTO_RECIBO,
      referencia,
      codEmi: row.CODEMI,
    }),
    modoEmision: coreEmissionAdapter.getEmissionMode(),
    reutilizada,
  };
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

  // 1. Idempotencia: si ya existe emisión activa/pendiente/pagada para este codCoti, la retornamos
  const existing = await EmisionDB.findActiveByCodCoti(codCoti, product.codProd);
  if (existing?.error) {
    throw opError(existing.error, 500);
  }
  if (existing?.data && existing.data.STSEMI !== "PRO") {
    return formatEmissionSummary(existing.data, { reutilizada: true });
  }

  // 2. Leer cotización web existente (fuente de verdad de plan, prima, coberturas)
  const quoteRes = await product.getQuote(codCoti);
  if (!quoteRes?.found || !quoteRes?.data) {
    throw opError(
      quoteRes?.message || "No se encontró la cotización especificada para emitir.",
      404,
    );
  }

  // 3. Normalizar datos del formulario y construir JSON para el core
  const { titular, payloadCore } = buildEmissionPayload(body, quoteRes.data, product);

  // 4. Registrar intento inicial en WEBPORTAL.EMISION_WEB (STSEMI = 'PRO')
  const created = await EmisionDB.create({
    codCoti,
    codProd: product.codProd,
    tipoId: titular.tipoId,
    numId: titular.numId,
    nombre: titular.nombreCompleto,
    email: titular.email,
    telefono: titular.telefono,
    datosEmisionJson: JSON.stringify(payloadCore),
    codUsuCrea: body.codUsuCrea || "PORTALASEG",
  });

  if (!created?.success || !created.codEmi) {
    throw opError(created?.error || "No se pudo registrar el inicio de la emisión.", 500);
  }

  const codEmi = created.codEmi;

  // 5. Invocar adapter de emisión del core (MOCK o ORACLE)
  let coreRes;
  try {
    coreRes = await coreEmissionAdapter.emitirEnCore({
      codEmi,
      codProd: product.codProd,
      payloadCore,
    });
  } catch (err) {
    await EmisionDB.markError(codEmi, err.message);
    throw err;
  }

  // 6. Guardar datos del core y recibo pendiente de pago (STSEMI = 'PEP')
  const updated = await EmisionDB.updateCoreResult(codEmi, coreRes);
  if (!updated?.success) {
    logger.warn("Emisión completada en core pero falló actualización en EMISION_WEB", "EmisionService.emitir", {
      codEmi,
      error: updated?.error,
    });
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

  const res = await EmisionDB.findByDocument({ tipoId, numId: cleanNum });
  if (res?.error) {
    throw opError(res.error, 500);
  }

  // Privacidad estricta: en endpoint público solo se expone el estatus y referencia mínima
  return (res?.data || []).map((row) => {
    const codProd = String(row.CODPROD || "");
    const estatus = String(row.STSEMI || "PEP");
    const referencia = `${codProd}-${row.CODCOTI}`;
    return {
      codEmi: row.CODEMI,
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
              numRecibo: row.NUMRECIBO,
              montoRecibo: row.MONTO_RECIBO,
              referencia,
              codEmi: row.CODEMI,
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

  const found = await EmisionDB.getById(idNum);
  if (found?.error) {
    throw opError(found.error, 500);
  }

  const row = found?.data;
  if (!row || cleanDigits(row.NUMID) !== cleanNum) {
    throw opError(
      "No se encontró el registro de emisión para los datos suministrados.",
      404,
    );
  }

  if (row.STSEMI === "PAG") {
    if (row.IND_USUARIO === "N" && process.env.EMISION_CRON_TRIGGER_ON_PAY !== "false") {
      emisionCronService.triggerProvisioningAsync();
    }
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
    emision: row,
    simulacion,
  });

  await EmisionDB.registerVerification(idNum, {
    resultado: verifyRes.estado,
    pagado: verifyRes.pagado,
  });

  if (verifyRes.pagado && process.env.EMISION_CRON_TRIGGER_ON_PAY !== "false") {
    emisionCronService.triggerProvisioningAsync();
  }

  return {
    codEmi: idNum,
    estado: verifyRes.estado,
    pagado: verifyRes.pagado,
    estatus: verifyRes.pagado ? "PAG" : row.STSEMI,
    estatusLabel: verifyRes.pagado ? STATUS_LABELS.PAG : STATUS_LABELS[row.STSEMI] || row.STSEMI,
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
