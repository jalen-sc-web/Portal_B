import portalService from "../services/portalService.js";
import { logger } from "../utils/logger.js";

const getOwner = async (req, res, next) => {
  try {
    const { tipoid, numid, dvid } = req.body;
    const result = await portalService.getOwnerDetails({ tipoid, numid, dvid });

    if (!result.found) {
      return res.status(404).json({
        status: false,
        data: result.data,
        message: result.message,
      });
    }

    return res.status(200).json({
      status: true,
      data: result.data,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

const getFullRate = async (req, res, next) => {
  try {
    const { familiares } = req.body;

    if (!familiares || !Array.isArray(familiares) || familiares.length === 0) {
      return res.status(400).json({
        status: false,
        message:
          "Debe proporcionar un array de familiares con su código de parentesco y fecha de nacimiento o edad.",
      });
    }

    const result = await portalService.getFullRateDetails({ familiares });

    if (!result.found) {
      return res.status(404).json({
        status: false,
        data: result.data,
        message: result.message,
      });
    }

    return res.status(200).json({
      status: true,
      data: result.data,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

const saveQuote = async (req, res, next) => {
  try {
    const {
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
    } = req.body;

    // Validaciones básicas de integridad del payload
    if (
      !codProd ||
      !nombreAseg ||
      prima === undefined ||
      prima === null ||
      !hcmPlan ||
      !asegurados ||
      !Array.isArray(asegurados) ||
      asegurados.length === 0
    ) {
      return res.status(400).json({
        status: false,
        message:
          "Faltan datos obligatorios para procesar y guardar la cotización maestra o sus dependientes.",
      });
    }

    // Llamada al servicio que ejecuta la transacción o el PL/SQL en Oracle
    const result = await portalService.saveQuoteDetails({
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
      coberturas: coberturas || [],
      codUsuCrea,
    });

    if (!result.success) {
      return res.status(400).json({
        status: false,
        message:
          result.message ||
          "No se pudo completar el registro de la cotización.",
      });
    }

    return res.status(201).json({
      status: true,
      data: result.data,
      message:
        result.message ||
        "Cotización guardada exitosamente en el esquema WEBPORTAL.",
    });
  } catch (error) {
    next(error);
  }
};

const getQuote = async (req, res, next) => {
  try {
    const { codCoti } = req.params; // <-- Recibe el código interno numérico de la cotización

    if (!codCoti || isNaN(Number(codCoti))) {
      return res.status(400).json({
        status: false,
        message: "Debe proporcionar un código de cotización válido.",
      });
    }

    logger.log("codCoti:", codCoti);

    // Llamada al servicio que consulta la base de datos (Oracle/SQL)
    const result = await portalService.getQuoteDetails({
      codCoti: Number(codCoti),
    });

    if (!result.found) {
      return res.status(404).json({
        status: false,
        data: null,
        message:
          result.message ||
          "No se encontró la cotización especificada para la emisión.",
      });
    }

    return res.status(200).json({
      status: true,
      data: result.data, // Aquí viaja el objeto con hcmPlan, asegurados, etc.
      message: result.message || "Cotización recuperada exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

const emitPolicy = async (req, res, next) => {
  try {
    const payload = req.body;
    const codCoti = payload?.cotizacion?.codcoti ?? payload?.codCoti;

    if (!payload || !codCoti || isNaN(Number(codCoti))) {
      return res.status(400).json({
        status: false,
        message:
          "Debe proporcionar un payload de emisión válido con el código de cotización (codcoti).",
      });
    }

    const result = await portalService.emitPolicyDetails(payload);

    if (!result.success) {
      return res.status(400).json({
        status: false,
        data: result.data || null,
        message:
          result.message || "No se pudo completar la emisión de la póliza.",
      });
    }

    return res.status(201).json({
      status: true,
      data: result.data,
      message: result.message || "Póliza emitida exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

const getFuneralFullRate = async (req, res, next) => {
  try {
    const { indTipoPlan, familiares } = req.body;

    if (!familiares || !Array.isArray(familiares) || familiares.length === 0) {
      return res.status(400).json({
        status: false,
        message:
          "Debe proporcionar un array de familiares con su código de parentesco y fecha de nacimiento o edad.",
      });
    }

    const result = await portalService.getFuneralRateDetails({
      indTipoPlan,
      familiares,
    });

    if (!result.found) {
      return res.status(404).json({
        status: false,
        data: result.data,
        message: result.message,
      });
    }

    return res.status(200).json({
      status: true,
      data: result.data,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

const saveFuneralQuote = async (req, res, next) => {
  try {
    logger.log("req.body:", req.body);

    const {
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
    } = req.body;

    const plan = funPlan || hcmPlan;
    if (
      !nombreAseg ||
      prima === undefined ||
      prima === null ||
      !plan ||
      !asegurados ||
      !Array.isArray(asegurados) ||
      asegurados.length === 0
    ) {
      return res.status(400).json({
        status: false,
        message:
          "Faltan datos obligatorios para procesar y guardar la cotización funeraria o sus dependientes.",
      });
    }

    const result = await portalService.saveFuneralQuoteDetails({
      nombreAseg,
      telefono,
      email,
      prima,
      sumaAseg,
      codInter,
      codOfiEmi,
      funPlan: plan,
      asegurados,
      coberturas: coberturas || [],
      codUsuCrea,
    });

    if (!result.success) {
      return res.status(400).json({
        status: false,
        message:
          result.message ||
          "No se pudo completar el registro de la cotización funeraria.",
      });
    }

    return res.status(201).json({
      status: true,
      data: result.data,
      message:
        result.message ||
        "Cotización funeraria guardada exitosamente en el esquema WEBPORTAL.",
    });
  } catch (error) {
    next(error);
  }
};

const getFuneralQuote = async (req, res, next) => {
  try {
    const { codCoti } = req.params;

    if (!codCoti || isNaN(Number(codCoti))) {
      return res.status(400).json({
        status: false,
        message: "Debe proporcionar un código de cotización válido.",
      });
    }

    const result = await portalService.getFuneralQuoteDetails({
      codCoti: Number(codCoti),
    });

    if (!result.found) {
      return res.status(404).json({
        status: false,
        data: null,
        message:
          result.message ||
          "No se encontró la cotización funeraria especificada para la emisión.",
      });
    }

    return res.status(200).json({
      status: true,
      data: result.data,
      message:
        result.message || "Cotización funeraria recuperada exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

const resumeQuoteByToken = async (req, res, next) => {
  try {
    const { token } = req.params;
    const result = await portalService.getQuoteForResume(token);

    return res.status(200).json({
      status: result.resumeState !== "INVALID_TOKEN",
      data: result,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

const sendQuoteResumeLink = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({
        status: false,
        message: "Debe proporcionar un identificador de cotización válido.",
      });
    }

    const { sendEmail = false, email = null } = req.body || {};
    const result = await portalService.resendQuoteResumeLink({
      codCoti: id,
      sendEmail: Boolean(sendEmail),
      emailOverride: email,
    });

    return res.status(200).json({
      status: true,
      data: result,
      message: result.emailSent
        ? "Enlace de emisión generado y enviado al correo electrónico."
        : "Enlace de emisión generado exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

const sendQuoteEmailByToken = async (req, res, next) => {
  try {
    const { token } = req.params;
    const { pdfBase64 = null, pdfFilename = null } = req.body || {};

    const result = await portalService.sendQuoteEmailByResumeToken({
      token,
      pdfBase64,
      pdfFilename,
    });

    return res.status(200).json({
      status: true,
      data: result,
      message: result.emailSent
        ? "Cotización enviada a tu correo electrónico."
        : result.emailReason ||
          "No fue posible enviar el correo en este momento.",
    });
  } catch (error) {
    next(error);
  }
};

const requestResumeQuotesByEmail = async (req, res, next) => {
  try {
    const { email } = req.body || {};
    const result = await portalService.requestPendingQuotesByEmail({ email });

    return res.status(200).json({
      status: true,
      data: result,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

const getAutoFullRate = async (req, res) => {
  try {
    const { codmarca, codmodelo, codversion, anoveh, codMoneda = "DL" } = req.body ?? {};

    if (!codmarca || !codmodelo || !codversion || !anoveh) {
      return res.status(400).json({
        status: false,
        message: "Debe enviar codmarca, codmodelo, codversion y anoveh.",
      });
    }

    const result = await portalService.getAutoFullRate({
      codmarca: String(codmarca).trim(),
      codmodelo: String(codmodelo).trim(),
      codversion: String(codversion).trim(),
      anoveh: Number(anoveh),
      codMoneda: String(codMoneda).trim().toUpperCase(),
    });

    return res.json({
      status: true,
      data: result,
    });
  } catch (err) {
    console.error("[getAutoFullRate]", err);
    return res.status(500).json({
      status: false,
      message: err?.message || "Error al calcular tarifas de automóvil.",
    });
  }
};

const saveAutoQuote = async (req, res) => {
  try {
    const body = req.body ?? {};
    const { nombreAseg, telefono, email, vehiculo, plan } = body;

    if (!nombreAseg || !vehiculo?.codmarca || !vehiculo?.codmodelo || !vehiculo?.codversion || !vehiculo?.anoveh || !plan) {
      return res.status(400).json({
        status: false,
        message: "Faltan datos obligatorios del asegurado, vehículo o plan.",
      });
    }

    const usuarioId = req.user?.id ?? req.user?.codusuario ?? null;

    const saved = await portalService.saveAutoQuote({
      codProd: String(body.codProd || "3001"),
      nombreAseg: String(nombreAseg).trim().toUpperCase(),
      telefono: String(telefono || "").trim(),
      email: String(email || "").trim().toUpperCase(),
      vehiculo: {
        codmarca: String(vehiculo.codmarca).trim(),
        codmodelo: String(vehiculo.codmodelo).trim(),
        codversion: String(vehiculo.codversion).trim(),
        anoveh: Number(vehiculo.anoveh),
      },
      plan,
      usuarioId,
    });

    return res.status(201).json({
      status: true,
      message: "Cotización de automóvil guardada correctamente.",
      data: saved,
    });
  } catch (err) {
    console.error("[saveAutoQuote]", err);
    return res.status(500).json({
      status: false,
      message: err?.message || "Error al guardar la cotización de automóvil.",
    });
  }
};

const getAutoQuote = async (req, res) => {
  try {
    const { codCoti } = req.params;
    if (!codCoti) {
      return res.status(400).json({ status: false, message: "Código de cotización requerido." });
    }

    const quote = await portalService.getAutoQuote(String(codCoti).trim());
    if (!quote) {
      return res.status(404).json({ status: false, message: "Cotización no encontrada." });
    }

    return res.json({ status: true, data: quote });
  } catch (err) {
    console.error("[getAutoQuote]", err);
    return res.status(500).json({
      status: false,
      message: err?.message || "Error al consultar la cotización de automóvil.",
    });
  }
};

export default {
  getOwner,
  getFullRate,
  getFuneralFullRate,
  saveQuote,
  getQuote,
  emitPolicy,
  saveFuneralQuote,
  getFuneralQuote,
  resumeQuoteByToken,
  sendQuoteResumeLink,
  sendQuoteEmailByToken,
  requestResumeQuotesByEmail,
  getAutoFullRate,
  saveAutoQuote,
  getAutoQuote
};
