import oracledb from "oracledb";

/**
 * ============================================================================
 * CONTRATO DE INTEGRACIÓN CON EL CORE (CONSSEG) — PLACEHOLDER EDITABLE
 * ============================================================================
 * Referencia funcional tomada de Intermediarios:
 *   PBLEICO.PKP_EMISION_HCM.EMITIR_POLIZA_HCM(
 *     p_idecot    IN  NUMBER,
 *     p_idepol    OUT NUMBER,
 *     p_numfinanc OUT NUMBER,
 *     p_codprod   OUT VARCHAR2,
 *     p_codofiemi OUT VARCHAR2,
 *     p_numpol    OUT NUMBER,
 *     p_ideop     OUT NUMBER,
 *     p_stspol    OUT VARCHAR2
 *   )
 *
 * NOTA: El desarrollador encargado del package en CONSSEG ya definió su
 * estructura en paralelo. Para evitar choques durante el desarrollo, este
 * contrato usa PLACEHOLDERS y variables de entorno (EMISION_CORE_PROC_*).
 * Cuando el package definitivo esté listo, solo se debe editar este archivo
 * y configurar EMISION_MODE=ORACLE + EMISION_CORE_PROC_* en .env.
 * ============================================================================
 */

export const DEFAULT_PLACEHOLDER_PROCEDURE =
  "CONSSEG.PLACEHOLDER_PKG_EMISION.PLACEHOLDER_EMITIR_POLIZA";

export const getDefaultCoreProcedure = () =>
  process.env.EMISION_CORE_PROC_DEFAULT || DEFAULT_PLACEHOLDER_PROCEDURE;

export const isPlaceholderProcedure = (procName) =>
  !procName || String(procName).toUpperCase().includes("PLACEHOLDER");

/**
 * Construye el bloque PL/SQL anónimo para ejecutar el procedure del core
 * (WEBPORTAL.PR_PORTAL.EMITIR / WEBPORTAL.PR_PORTAL.EMITIR_FUN).
 */
export const buildPlsqlCall = (procedureName) => `
  BEGIN
    ${procedureName}(
      p_json     => :p_json,
      nidepol    => :nidepol,
      nnumfinanc => :nnumfinanc
    );
  END;
`;

/**
 * Construye los binds de entrada (CLOB JSON) y salida (IN OUT) esperados por PR_PORTAL.
 */
export const buildBinds = (payloadJson) => ({
  p_json: {
    val: typeof payloadJson === "string" ? payloadJson : JSON.stringify(payloadJson),
    type: oracledb.CLOB,
    dir: oracledb.BIND_IN,
  },
  nidepol: { val: null, type: oracledb.NUMBER, dir: oracledb.BIND_INOUT },
  nnumfinanc: { val: null, type: oracledb.NUMBER, dir: oracledb.BIND_INOUT },
});

/**
 * Normaliza los binds de salida del core y datos enriquecidos de CONSSEG.POLIZA / CONSSEG.RECIBO
 * hacia la estructura interna de EMISION_WEB.
 */
export const mapOutBinds = (outBinds = {}, polizaRow = null, payloadCore = {}, reciboRow = null) => {
  const idepol = outBinds.nidepol ?? polizaRow?.IDEPOL ?? null;
  const numpol = polizaRow?.NUMPOL ?? null;
  const codProd =
    polizaRow?.CODPROD ??
    payloadCore?.codProd ??
    payloadCore?.cotizacion?.codprod ??
    null;
  const codOfiEmi =
    polizaRow?.CODOFIEMI ??
    payloadCore?.codOfiEmi ??
    payloadCore?.cotizacion?.codofiemi ??
    "100101";
  const codMoneda = polizaRow?.CODMONEDA;
  const numRecibo =
    reciboRow?.NUMREC != null
      ? `${reciboRow.CODREC || codProd || "POL"}-${reciboRow.CODOFIEMI || codOfiEmi}-${reciboRow.NUMREC}`
      : numpol != null
        ? `${codProd || "POL"}-${codOfiEmi}-${numpol}`
        : idepol != null
          ? `POL-${idepol}`
          : null;

  return {
    idecotCore:
      polizaRow?.IDECOT ??
      payloadCore?.codCotiWeb ??
      payloadCore?.cotizacion?.codcoti ??
      null,
    idepol,
    numFinanc: outBinds.nnumfinanc ?? reciboRow?.NUMFINANC ?? null,
    codProd,
    codOfiEmi,
    numpol,
    ideop: reciboRow?.IDEOP ?? null,
    stspol: polizaRow?.STSPOL ?? "VAL",
    numRecibo,
    montoRecibo: Number(reciboRow?.MTOMONEDA ?? payloadCore?.prima ?? 0),
    moneda: !codMoneda || codMoneda === "DL" ? "USD" : codMoneda,
  };
};

export default {
  DEFAULT_PLACEHOLDER_PROCEDURE,
  getDefaultCoreProcedure,
  isPlaceholderProcedure,
  buildPlsqlCall,
  buildBinds,
  mapOutBinds,
};
