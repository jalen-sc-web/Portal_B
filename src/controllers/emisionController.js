import emisionService from "../services/emision/emisionService.js";

export const getConfig = async (req, res, next) => {
  try {
    const data = emisionService.getPublicConfig();
    return res.status(200).json({
      status: true,
      data,
      message: "Configuración de emisión obtenida exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

export const emitir = async (req, res, next) => {
  try {
    const data = await emisionService.emitir(req.body || {});
    return res.status(data.reutilizada ? 200 : 201).json({
      status: true,
      data,
      message: data.reutilizada
        ? "Se recuperó la emisión activa asociada a esta cotización."
        : "Emisión registrada con recibo pendiente de pago.",
    });
  } catch (error) {
    next(error);
  }
};

export const getEstado = async (req, res, next) => {
  try {
    const { tipoid, numid } = req.query;
    const data = await emisionService.consultarEstadoPorCedula({
      tipoId: tipoid,
      numId: numid,
    });

    return res.status(200).json({
      status: true,
      data,
      message:
        data.length > 0
          ? "Estatus de emisiones consultado exitosamente."
          : "No se encontraron emisiones registradas para este documento.",
    });
  } catch (error) {
    next(error);
  }
};

export const verificarPago = async (req, res, next) => {
  try {
    const { codEmi } = req.params;
    const { numid, simulacion } = req.body || {};

    const data = await emisionService.verificarPago({
      codEmi,
      numid,
      simulacion,
    });

    return res.status(200).json({
      status: true,
      data,
      message: data.mensaje,
    });
  } catch (error) {
    next(error);
  }
};

export const consultarUsuario = async (req, res, next) => {
  try {
    const { tipoid, numid } = req.body || {};
    const data = await emisionService.consultarUsuarioBackup({
      tipoId: tipoid,
      numId: numid,
    });

    return res.status(200).json({
      status: true,
      data,
      message: data.mensaje,
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getConfig,
  emitir,
  getEstado,
  verificarPago,
  consultarUsuario,
};
