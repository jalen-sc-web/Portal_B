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
 * Construye el bloque PL/SQL anónimo para ejecutar el procedure del core.
 * Ajustar los nombres de parámetros cuando se integre el package real.
 */
export const buildPlsqlCall = (procedureName) => `
  BEGIN
    ${procedureName}(
      p_json_emision => :p_json_emision,
      p_idecot       => :p_idecot,
      p_idepol       => :p_idepol,
      p_numfinanc    => :p_numfinanc,
      p_codprod      => :p_codprod,
      p_codofiemi    => :p_codofiemi,
      p_numpol       => :p_numpol,
      p_ideop        => :p_ideop,
      p_stspol       => :p_stspol,
      p_numrecibo    => :p_numrecibo,
      p_mtorecibo    => :p_mtorecibo,
      p_codmoneda    => :p_codmoneda
    );
  END;
`;

/**
 * Construye los binds de entrada (CLOB JSON) y salida (OUT) esperados por el core.
 */
export const buildBinds = (payloadJson) => ({
  p_json_emision: {
    val: typeof payloadJson === "string" ? payloadJson : JSON.stringify(payloadJson),
    type: oracledb.CLOB,
    dir: oracledb.BIND_IN,
  },
  p_idecot: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
  p_idepol: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
  p_numfinanc: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
  p_codprod: { type: oracledb.STRING, dir: oracledb.BIND_OUT, maxSize: 20 },
  p_codofiemi: { type: oracledb.STRING, dir: oracledb.BIND_OUT, maxSize: 20 },
  p_numpol: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
  p_ideop: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
  p_stspol: { type: oracledb.STRING, dir: oracledb.BIND_OUT, maxSize: 20 },
  p_numrecibo: { type: oracledb.STRING, dir: oracledb.BIND_OUT, maxSize: 50 },
  p_mtorecibo: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
  p_codmoneda: { type: oracledb.STRING, dir: oracledb.BIND_OUT, maxSize: 10 },
});

/**
 * Normaliza los binds de salida del core hacia la estructura interna de EMISION_WEB.
 */
export const mapOutBinds = (outBinds = {}) => ({
  idecotCore: outBinds.p_idecot ?? null,
  idepol: outBinds.p_idepol ?? null,
  numFinanc: outBinds.p_numfinanc ?? null,
  codProd: outBinds.p_codprod ?? null,
  codOfiEmi: outBinds.p_codofiemi ?? null,
  numpol: outBinds.p_numpol ?? null,
  ideop: outBinds.p_ideop ?? null,
  stspol: outBinds.p_stspol ?? "ACT",
  numRecibo: outBinds.p_numrecibo ?? null,
  montoRecibo: outBinds.p_mtorecibo ?? null,
  moneda: outBinds.p_codmoneda || "USD",
});

export default {
  DEFAULT_PLACEHOLDER_PROCEDURE,
  getDefaultCoreProcedure,
  isPlaceholderProcedure,
  buildPlsqlCall,
  buildBinds,
  mapOutBinds,
};
