import policyService from "../services/policyService.js";

export const getInsuredPolicies = async (req, res, next) => {
  try {
    const result = await policyService.listInsuredPolicies({
      user: req.user || {},
      query: req.query || {},
    });

    return res.status(200).json({
      status: true,
      data: result,
      message: "Pólizas del asegurado obtenidas exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

export const getPolicyById = async (req, res, next) => {
  try {
    const detail = await policyService.getPolicyDetail({
      idepol: req.params.idepol,
      user: req.user || {},
      queryNumId: req.query?.numid || null,
    });

    return res.status(200).json({
      status: true,
      data: detail,
      message: "Detalle de la póliza obtenido exitosamente.",
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getInsuredPolicies,
  getPolicyById,
};
