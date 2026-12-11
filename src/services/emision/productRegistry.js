import portalService from "../portalService.js";
import { getDefaultCoreProcedure } from "./config/coreEmission.contract.js";

/**
 * Registro desacoplado de productos habilitados para emisión web.
 * Para añadir un producto nuevo (ej. Automóvil), basta con registrar aquí
 * su lector de cotización y su variable de entorno de procedure en CONSSEG.
 */
export const PRODUCTS = {
  "1007": {
    codProd: "1007",
    label: "Salud HCM",
    getQuote: (codCoti) => portalService.getQuoteDetails({ codCoti }),
    procEnv: "EMISION_CORE_PROC_1007",
    requireActiveOnEmit: false,
  },
  "1010": {
    codProd: "1010",
    label: "Servicios Funerarios",
    getQuote: (codCoti) => portalService.getFuneralQuoteDetails({ codCoti }),
    procEnv: "EMISION_CORE_PROC_1010",
    requireActiveOnEmit: true,
  },
};

export const resolveProduct = (codProd) => {
  const clean = String(codProd || "").trim();
  const product = PRODUCTS[clean];
  if (!product) {
    const error = new Error(
      `El producto '${clean || "desconocido"}' no está habilitado para emisión web.`,
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }
  return product;
};

export const resolveCoreProcedure = (codProd) => {
  const product = resolveProduct(codProd);
  const specific = process.env[product.procEnv];
  if (specific && specific.trim()) {
    return specific.trim();
  }
  return getDefaultCoreProcedure();
};

export const requiresActiveOnEmit = (codProd) =>
  Boolean(resolveProduct(codProd).requireActiveOnEmit);

export default {
  PRODUCTS,
  resolveProduct,
  resolveCoreProcedure,
  requiresActiveOnEmit,
};
