import oracledb from "oracledb";
import { getPortalConnection, portalTable } from "../config/database.js";
import { logger, serializeError } from "../utils/logger.js";

const EMISION_COLUMNS = `
  CODEMI, CODCOTI, CODPROD, TIPOID, NUMID, NOMBRE, EMAIL, TELEFONO,
  DATOS_EMISION, IDECOT_CORE, IDEPOL, NUMPOL, NUMFINANC, IDEOP, CODOFIEMI,
  STSPOL, NUMRECIBO, MONTO_RECIBO, MONEDA, STSEMI,
  INTENTOS_VERIF, FEC_ULT_VERIF, RES_ULT_VERIF, FEC_PAGO,
  IND_USUARIO, IND_CORREO, MSG_ERROR, FECHACREA, CODUSUCREA, FECHAMOD, CODUSUMOD
`;

const buildDbErrorResponse = (operation, err) => {
  const isMissingTable = err?.errorNum === 942 || String(err?.message || "").includes("ORA-00942");
  if (isMissingTable) {
    logger.warn(
      "La tabla WEBPORTAL.EMISION_WEB aún no existe en la base de datos. Ejecute BD/SCRIPTS/webportal.emision_web.sql.",
      `EmisionDB.${operation}`,
      { error: serializeError(err) },
    );
  } else {
    logger.error(
      `Error Oracle en ${operation}`,
      `EmisionDB.${operation}`,
      { error: serializeError(err) },
    );
  }

  const message = isMissingTable
    ? "La tabla WEBPORTAL.EMISION_WEB aún no ha sido creada en Oracle."
    : `Error en base de datos durante ${operation}.`;

  return {
    success: false,
    error: message,
    rawError: err,
  };
};

const closeSafely = async (connection, operation) => {
  if (!connection) return;
  try {
    await connection.close();
  } catch (closeErr) {
    logger.error(
      `Error al cerrar conexión en ${operation}`,
      `EmisionDB.${operation}`,
      { error: serializeError(closeErr) },
    );
  }
};

export const create = async ({
  codCoti,
  codProd,
  tipoId,
  numId,
  nombre,
  email,
  telefono = null,
  datosEmisionJson = null,
  codUsuCrea = "PORTALASEG",
}) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");

    const sql = `
      INSERT INTO ${table} (
        CODCOTI, CODPROD, TIPOID, NUMID, NOMBRE, EMAIL, TELEFONO,
        DATOS_EMISION, STSEMI, IND_USUARIO, IND_CORREO,
        FECHACREA, CODUSUCREA
      ) VALUES (
        :codCoti, :codProd, :tipoId, :numId, :nombre, :email, :telefono,
        :datosEmision, 'PRO', 'N', 'N',
        SYSTIMESTAMP, :codUsuCrea
      ) RETURNING CODEMI INTO :codEmi
    `;

    const result = await connection.execute(
      sql,
      {
        codCoti: Number(codCoti),
        codProd: String(codProd),
        tipoId: String(tipoId || "V").toUpperCase().slice(0, 2),
        numId: String(numId).replace(/\D/g, ""),
        nombre: String(nombre).trim().toUpperCase().slice(0, 200),
        email: String(email).trim().toLowerCase().slice(0, 150),
        telefono: telefono ? String(telefono).trim().slice(0, 30) : null,
        datosEmision: datosEmisionJson
          ? { val: String(datosEmisionJson), type: oracledb.CLOB }
          : null,
        codUsuCrea: String(codUsuCrea || "PORTALASEG").toUpperCase().slice(0, 50),
        codEmi: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
      },
      { autoCommit: true },
    );

    return {
      success: true,
      codEmi: result.outBinds?.codEmi?.[0] ?? null,
    };
  } catch (err) {
    return buildDbErrorResponse("create", err);
  } finally {
    await closeSafely(connection, "create");
  }
};

export const getById = async (codEmi) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      SELECT ${EMISION_COLUMNS}
      FROM ${table}
      WHERE CODEMI = :codEmi
    `;
    const result = await connection.execute(
      sql,
      { codEmi: Number(codEmi) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows?.[0] || null };
  } catch (err) {
    return buildDbErrorResponse("getById", err);
  } finally {
    await closeSafely(connection, "getById");
  }
};

export const findActiveByCodCoti = async (codCoti, codProd = null) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const hasCodProd = codProd !== null && codProd !== undefined && String(codProd).trim() !== "";
    const prodFilter = hasCodProd ? "\n        AND CODPROD = :codProd" : "";
    const sql = `
      SELECT ${EMISION_COLUMNS}
      FROM ${table}
      WHERE CODCOTI = :codCoti${prodFilter}
        AND STSEMI IN ('PRO', 'PEP', 'PAG')
      ORDER BY CODEMI DESC
      FETCH FIRST 1 ROWS ONLY
    `;
    const binds = hasCodProd
      ? { codCoti: Number(codCoti), codProd: String(codProd).trim() }
      : { codCoti: Number(codCoti) };
    const result = await connection.execute(
      sql,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows?.[0] || null };
  } catch (err) {
    return buildDbErrorResponse("findActiveByCodCoti", err);
  } finally {
    await closeSafely(connection, "findActiveByCodCoti");
  }
};

export const findByDocument = async ({ tipoId, numId }) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const cleanNum = String(numId || "").replace(/\D/g, "");
    const cleanTipo = tipoId ? String(tipoId).trim().toUpperCase() : null;

    const sql = `
      SELECT ${EMISION_COLUMNS}
      FROM ${table}
      WHERE NUMID = :numId
        ${cleanTipo ? "AND TIPOID = :tipoId" : ""}
      ORDER BY FECHACREA DESC, CODEMI DESC
      FETCH FIRST 20 ROWS ONLY
    `;
    const binds = cleanTipo
      ? { numId: cleanNum, tipoId: cleanTipo }
      : { numId: cleanNum };

    const result = await connection.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    return { data: result.rows || [] };
  } catch (err) {
    return buildDbErrorResponse("findByDocument", err);
  } finally {
    await closeSafely(connection, "findByDocument");
  }
};

export const updateCoreResult = async (
  codEmi,
  {
    idecotCore = null,
    idepol = null,
    numpol = null,
    numFinanc = null,
    ideop = null,
    codOfiEmi = null,
    stspol = null,
    numRecibo = null,
    montoRecibo = null,
    moneda = "USD",
  },
) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      UPDATE ${table}
      SET IDECOT_CORE = :idecotCore,
          IDEPOL = :idepol,
          NUMPOL = :numpol,
          NUMFINANC = :numFinanc,
          IDEOP = :ideop,
          CODOFIEMI = :codOfiEmi,
          STSPOL = :stspol,
          NUMRECIBO = :numRecibo,
          MONTO_RECIBO = :montoRecibo,
          MONEDA = :moneda,
          STSEMI = 'PEP',
          MSG_ERROR = NULL,
          FECHAMOD = SYSTIMESTAMP,
          CODUSUMOD = 'PORTALASEG'
      WHERE CODEMI = :codEmi
    `;

    const result = await connection.execute(
      sql,
      {
        codEmi: Number(codEmi),
        idecotCore: idecotCore != null ? Number(idecotCore) : null,
        idepol: idepol != null ? Number(idepol) : null,
        numpol: numpol != null ? Number(numpol) : null,
        numFinanc: numFinanc != null ? Number(numFinanc) : null,
        ideop: ideop != null ? Number(ideop) : null,
        codOfiEmi: codOfiEmi ? String(codOfiEmi).slice(0, 10) : null,
        stspol: stspol ? String(stspol).slice(0, 10) : null,
        numRecibo: numRecibo ? String(numRecibo).slice(0, 50) : null,
        montoRecibo: montoRecibo != null ? Number(montoRecibo) : null,
        moneda: moneda ? String(moneda).slice(0, 10) : "USD",
      },
      { autoCommit: true },
    );

    return { success: result.rowsAffected === 1 };
  } catch (err) {
    return buildDbErrorResponse("updateCoreResult", err);
  } finally {
    await closeSafely(connection, "updateCoreResult");
  }
};

export const markError = async (codEmi, msgError) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      UPDATE ${table}
      SET STSEMI = 'ERR',
          MSG_ERROR = :msgError,
          FECHAMOD = SYSTIMESTAMP,
          CODUSUMOD = 'PORTALASEG'
      WHERE CODEMI = :codEmi
    `;
    const result = await connection.execute(
      sql,
      {
        codEmi: Number(codEmi),
        msgError: String(msgError || "Error en emisión").slice(0, 4000),
      },
      { autoCommit: true },
    );
    return { success: result.rowsAffected === 1 };
  } catch (err) {
    return buildDbErrorResponse("markError", err);
  } finally {
    await closeSafely(connection, "markError");
  }
};

export const registerVerification = async (
  codEmi,
  { resultado, pagado = false, msgError = null },
) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      UPDATE ${table}
      SET INTENTOS_VERIF = NVL(INTENTOS_VERIF, 0) + 1,
          FEC_ULT_VERIF = SYSTIMESTAMP,
          RES_ULT_VERIF = :resultado,
          STSEMI = CASE WHEN :pagado = 1 THEN 'PAG' ELSE STSEMI END,
          FEC_PAGO = CASE WHEN :pagado = 1 THEN COALESCE(FEC_PAGO, SYSTIMESTAMP) ELSE FEC_PAGO END,
          MSG_ERROR = :msgError,
          FECHAMOD = SYSTIMESTAMP,
          CODUSUMOD = 'PORTALASEG'
      WHERE CODEMI = :codEmi
    `;
    const result = await connection.execute(
      sql,
      {
        codEmi: Number(codEmi),
        resultado: String(resultado || "PENDIENTE").slice(0, 30),
        pagado: pagado ? 1 : 0,
        msgError: msgError ? String(msgError).slice(0, 4000) : null,
      },
      { autoCommit: true },
    );
    return { success: result.rowsAffected === 1 };
  } catch (err) {
    return buildDbErrorResponse("registerVerification", err);
  } finally {
    await closeSafely(connection, "registerVerification");
  }
};

export const findPendingPaymentForCron = async (limit = 20) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      SELECT CODEMI, CODCOTI, CODPROD, TIPOID, NUMID, IDEPOL, NUMRECIBO, MONTO_RECIBO, MONEDA
      FROM ${table}
      WHERE STSEMI = 'PEP'
      ORDER BY FECHACREA ASC
      FETCH FIRST :limit ROWS ONLY
    `;
    const result = await connection.execute(
      sql,
      { limit: Math.max(1, Number(limit) || 20) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows || [] };
  } catch (err) {
    return buildDbErrorResponse("findPendingPaymentForCron", err);
  } finally {
    await closeSafely(connection, "findPendingPaymentForCron");
  }
};

export const findPaidUnprovisionedForCron = async (limit = 20) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      SELECT ${EMISION_COLUMNS}
      FROM ${table}
      WHERE STSEMI = 'PAG'
        AND IND_USUARIO = 'N'
      ORDER BY FEC_PAGO ASC NULLS LAST, CODEMI ASC
      FETCH FIRST :limit ROWS ONLY
    `;
    const result = await connection.execute(
      sql,
      { limit: Math.max(1, Number(limit) || 20) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows || [] };
  } catch (err) {
    return buildDbErrorResponse("findPaidUnprovisionedForCron", err);
  } finally {
    await closeSafely(connection, "findPaidUnprovisionedForCron");
  }
};

export const claimForProvisioning = async (codEmi) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      UPDATE ${table}
      SET IND_USUARIO = 'P',
          FECHAMOD = SYSTIMESTAMP,
          CODUSUMOD = 'CRON_EMISION'
      WHERE CODEMI = :codEmi
        AND STSEMI = 'PAG'
        AND IND_USUARIO = 'N'
    `;
    const result = await connection.execute(
      sql,
      { codEmi: Number(codEmi) },
      { autoCommit: true },
    );
    return { claimed: result.rowsAffected === 1 };
  } catch (err) {
    return buildDbErrorResponse("claimForProvisioning", err);
  } finally {
    await closeSafely(connection, "claimForProvisioning");
  }
};

export const markProvisioningResult = async (
  codEmi,
  { indUsuario, indCorreo = "N", msgError = null },
) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const table = portalTable("EMISION_WEB");
    const sql = `
      UPDATE ${table}
      SET IND_USUARIO = :indUsuario,
          IND_CORREO = :indCorreo,
          MSG_ERROR = :msgError,
          FECHAMOD = SYSTIMESTAMP,
          CODUSUMOD = 'CRON_EMISION'
      WHERE CODEMI = :codEmi
    `;
    const result = await connection.execute(
      sql,
      {
        codEmi: Number(codEmi),
        indUsuario: String(indUsuario || "N").slice(0, 1),
        indCorreo: String(indCorreo || "N").slice(0, 1),
        msgError: msgError ? String(msgError).slice(0, 4000) : null,
      },
      { autoCommit: true },
    );
    return { success: result.rowsAffected === 1 };
  } catch (err) {
    return buildDbErrorResponse("markProvisioningResult", err);
  } finally {
    await closeSafely(connection, "markProvisioningResult");
  }
};

export default {
  create,
  getById,
  findActiveByCodCoti,
  findByDocument,
  updateCoreResult,
  markError,
  registerVerification,
  findPendingPaymentForCron,
  findPaidUnprovisionedForCron,
  claimForProvisioning,
  markProvisioningResult,
};
