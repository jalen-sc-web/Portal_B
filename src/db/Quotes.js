import { getPortalConnection, portalTable } from '../config/database.js';
import { logger, serializeError } from '../utils/logger.js';
import oracledb from 'oracledb';

/**
 * Mapeo de códigos de producto a nombres legibles
 */
export const PRODUCT_NAMES = {
  '1007': 'Salud HCM Individual',
  '1010': 'Servicios Funerarios',
  '1001': 'Vida Individual',
  '1005': 'Accidentes Personales',
  'AUT': 'Automóvil'
};

const isMissingTableError = (err) => {
  const msg = String(err?.message || '');
  return err?.errorNum === 942 || msg.includes('ORA-00942');
};

const executeQuotesListQuery = async (connection, { whereClause, orderDirection, binds, includeSearchContact = false }) => {
  const cotizTable = portalTable('COTIZACIONES');
  const hcmTable = portalTable('COTIZACION_HCM');
  const asegTable = portalTable('COTIZACION_HCM_ASEG');
  const funTable = portalTable('COTIZACION_FUN');
  const funAsegTable = portalTable('COTIZACION_FUN_ASEG');

  const buildSql = (withFunTables) => {
    const planSelect = withFunTables
      ? `
        COALESCE(CASE WHEN c.CODPROD = '1010' THEN f.CODPLAN ELSE h.CODPLAN END, h.CODPLAN) AS CODPLAN,
        COALESCE(CASE WHEN c.CODPROD = '1010' THEN f.REVPLAN ELSE h.REVPLAN END, h.REVPLAN) AS REVPLAN,
        COALESCE(CASE WHEN c.CODPROD = '1010' THEN f.NOMBREPLAN ELSE h.NOMBREPLAN END, h.NOMBREPLAN) AS NOMBREPLAN,
        COALESCE(CASE WHEN c.CODPROD = '1010' THEN f.DEDUCIBLE ELSE h.DEDUCIBLE END, h.DEDUCIBLE) AS DEDUCIBLE,
        CASE
          WHEN c.CODPROD = '1010' AND (SELECT COUNT(*) FROM ${funAsegTable} fa WHERE fa.CODCOTI = c.CODCOTI) > 0
            THEN (SELECT COUNT(*) FROM ${funAsegTable} fa WHERE fa.CODCOTI = c.CODCOTI)
          ELSE (SELECT COUNT(*) FROM ${asegTable} a WHERE a.CODCOTI = c.CODCOTI)
        END AS TOTAL_INTEGRANTES`
      : `
        h.CODPLAN,
        h.REVPLAN,
        h.NOMBREPLAN,
        h.DEDUCIBLE,
        (
          SELECT COUNT(*)
          FROM ${asegTable} a
          WHERE a.CODCOTI = c.CODCOTI
        ) AS TOTAL_INTEGRANTES`;

    const funJoin = withFunTables ? `LEFT JOIN ${funTable} f ON f.CODCOTI = c.CODCOTI` : '';
    const planSearchExpr = withFunTables
      ? `UPPER(NVL(CASE WHEN c.CODPROD = '1010' THEN COALESCE(f.NOMBREPLAN, h.NOMBREPLAN) ELSE h.NOMBREPLAN END, ''))`
      : `UPPER(NVL(h.NOMBREPLAN, ''))`;

    const resolvedWhere = whereClause.replace('__PLAN_SEARCH__', planSearchExpr);

    return `
      SELECT 
        c.CODCOTI,
        c.CODCOTI_REF,
        c.CODPROD,
        c.NOMBRE_ASEG,
        c.TELEFONO,
        c.EMAIL,
        c.PRIMA AS PRIMA_TOTAL,
        c.SUMA_ASEG,
        c.CODINTER,
        c.CODOFIEMI,
        c.STSCOT,
        c.FECHACREA,
        c.CODUSUCREA,
        ${planSelect}
      FROM ${cotizTable} c
      LEFT JOIN ${hcmTable} h ON h.CODCOTI = c.CODCOTI
      ${funJoin}
      ${resolvedWhere}
      ORDER BY c.CODCOTI ${orderDirection}
    `;
  };

  try {
    return await connection.execute(buildSql(true), binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
  } catch (err) {
    if (isMissingTableError(err)) {
      logger.warn('Tablas COTIZACION_FUN* aún no creadas; usando fallback a COTIZACION_HCM* en listado.', 'QuotesDB');
      return await connection.execute(buildSql(false), binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
    }
    throw err;
  }
};

/**
 * Consulta todas las cotizaciones de un asegurado.
 * Puede filtrar por su nombre de usuario (CODUSUCREA), email, o número de identificación.
 */
export const getQuotesByInsured = async ({ username, email, numid, search, status, codprod }) => {
  let connection;
  try {
    connection = await getPortalConnection();

    const cleanUser = String(username || '').trim().toUpperCase();
    const cleanEmail = String(email || '').trim().toUpperCase();
    const cleanNumId = String(numid || '').trim();

    const conditions = [];
    const binds = {};

    // Condición de pertenencia al asegurado:
    // Si viene username o email, matchea por CODUSUCREA o EMAIL o parte del nombre
    const userMatch = [];
    if (cleanUser && cleanUser !== 'ADMIN') {
      userMatch.push('UPPER(c.CODUSUCREA) = :username');
      binds.username = cleanUser;
    }
    if (cleanEmail) {
      userMatch.push('UPPER(c.EMAIL) = :email');
      binds.email = cleanEmail;
    }
    if (cleanNumId) {
      userMatch.push('UPPER(c.CODUSUCREA) = :numid');
      binds.numid = cleanNumId;
    }

    if (userMatch.length > 0) {
      conditions.push(`(${userMatch.join(' OR ')})`);
    }

    // Filtros opcionales
    if (status && status !== 'ALL') {
      conditions.push('UPPER(c.STSCOT) = :status');
      binds.status = status.toUpperCase();
    }

    if (codprod && codprod !== 'ALL') {
      conditions.push('c.CODPROD = :codprod');
      binds.codprod = String(codprod);
    }

    if (search && search.trim()) {
      conditions.push(`(
        UPPER(c.CODCOTI_REF) LIKE :search OR
        UPPER(c.NOMBRE_ASEG) LIKE :search OR
        __PLAN_SEARCH__ LIKE :search
      )`);
      binds.search = `%${search.trim().toUpperCase()}%`;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await executeQuotesListQuery(connection, {
      whereClause,
      orderDirection: 'DESC',
      binds
    });
    const rows = result.rows || [];

    // Si para el usuario específico no hay registros (ej. usuario nuevo o no ha cotizado aún),
    // pero se requiere visualización, retornamos lo encontrado.
    return rows.map(formatQuoteRow);
  } catch (error) {
    logger.error('Error en getQuotesByInsured', 'QuotesDB.getQuotesByInsured', { error: serializeError(error) });
    throw error;
  } finally {
    if (connection) {
      try { await connection.close(); } catch (e) { /* ignore */ }
    }
  }
};

/**
 * Consulta todas las cotizaciones gestionadas por el intermediario.
 */
export const getQuotesByIntermediary = async ({ codinter, username, search, status, codprod, sort = 'DESC' }) => {
  let connection;
  try {
    connection = await getPortalConnection();

    const cleanInter = String(codinter || '').trim();
    const cleanUser = String(username || '').trim().toUpperCase();

    const conditions = [];
    const binds = {};

    // Si se especifica un código de intermediario específico
    if (cleanInter && cleanInter !== 'ALL') {
      conditions.push('(c.CODINTER = :codinter OR UPPER(c.CODUSUCREA) = :cleanUser)');
      binds.codinter = cleanInter;
      binds.cleanUser = cleanUser;
    }

    // Filtros opcionales
    if (status && status !== 'ALL') {
      conditions.push('UPPER(c.STSCOT) = :status');
      binds.status = status.toUpperCase();
    }

    if (codprod && codprod !== 'ALL') {
      conditions.push('c.CODPROD = :codprod');
      binds.codprod = String(codprod);
    }

    if (search && search.trim()) {
      conditions.push(`(
        UPPER(c.CODCOTI_REF) LIKE :search OR
        UPPER(c.NOMBRE_ASEG) LIKE :search OR
        UPPER(NVL(c.EMAIL, '')) LIKE :search OR
        UPPER(NVL(c.TELEFONO, '')) LIKE :search OR
        __PLAN_SEARCH__ LIKE :search
      )`);
      binds.search = `%${search.trim().toUpperCase()}%`;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderDirection = sort === 'ASC' ? 'ASC' : 'DESC';

    const result = await executeQuotesListQuery(connection, {
      whereClause,
      orderDirection,
      binds,
      includeSearchContact: true
    });
    return (result.rows || []).map(formatQuoteRow);
  } catch (error) {
    logger.error('Error en getQuotesByIntermediary', 'QuotesDB.getQuotesByIntermediary', { error: serializeError(error) });
    throw error;
  } finally {
    if (connection) {
      try { await connection.close(); } catch (e) { /* ignore */ }
    }
  }
};

/**
 * Consulta el detalle completo de una cotización: cabecera, plan (HCM o Funerario), asegurados y coberturas.
 */
export const getQuoteDetail = async (codcoti) => {
  let connection;
  try {
    connection = await getPortalConnection();
    const cotizTable = portalTable('COTIZACIONES');
    const hcmTable = portalTable('COTIZACION_HCM');
    const asegTable = portalTable('COTIZACION_HCM_ASEG');
    const cobTable = portalTable('COTIZACION_HCM_COB');
    const funTable = portalTable('COTIZACION_FUN');
    const funAsegTable = portalTable('COTIZACION_FUN_ASEG');
    const funCobTable = portalTable('COTIZACION_FUN_COB');

    // 1. Cabecera base para identificar CODPROD
    const baseHeaderSql = `
      SELECT 
        CODCOTI,
        CODCOTI_REF,
        CODPROD,
        NOMBRE_ASEG,
        TELEFONO,
        EMAIL,
        PRIMA AS PRIMA_TOTAL,
        SUMA_ASEG,
        CODINTER,
        CODOFIEMI,
        STSCOT,
        FECHACREA,
        CODUSUCREA
      FROM ${cotizTable}
      WHERE CODCOTI = :codcoti
    `;

    const baseRes = await connection.execute(baseHeaderSql, { codcoti }, { outFormat: oracledb.OUT_FORMAT_OBJECT });
    const baseHeader = baseRes.rows?.[0];
    if (!baseHeader) return null;

    const isFuneral = String(baseHeader.CODPROD || '') === '1010';

    const readDetailTables = async (useFunTables) => {
      const targetPlanTable = useFunTables ? funTable : hcmTable;
      const targetAsegTable = useFunTables ? funAsegTable : asegTable;
      const targetCobTable = useFunTables ? funCobTable : cobTable;
      const pkPlanCol = useFunTables ? 'CODFUN' : 'CODHCM';

      const planRes = await connection.execute(
        `SELECT ${pkPlanCol} AS CODPLAN_DET, CODPLAN, REVPLAN, NOMBREPLAN, PRIMA AS PRIMA_PLAN, SUMA_ASEG AS SUMA_ASEG_PLAN, DEDUCIBLE
         FROM ${targetPlanTable}
         WHERE CODCOTI = :codcoti`,
        { codcoti },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      const asegRes = await connection.execute(
        `SELECT CODASEG, CODPARENT, TO_CHAR(FECNAC, 'YYYY-MM-DD') AS FECNAC, ROUND(MONTHS_BETWEEN(SYSDATE, FECNAC) / 12) AS EDAD, PRIMA, FECHACREA
         FROM ${targetAsegTable}
         WHERE CODCOTI = :codcoti
         ORDER BY CODASEG ASC`,
        { codcoti },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      const cobRes = await connection.execute(
        `SELECT CODCOB, CODCOBERT, DESCCOBERT, SUMAASEG_COB, DEDUCIBLE, PRIMA_COB
         FROM ${targetCobTable}
         WHERE CODCOTI = :codcoti
         ORDER BY CODCOB ASC`,
        { codcoti },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      return {
        planRow: planRes.rows?.[0] || null,
        asegRows: asegRes.rows || [],
        cobRows: cobRes.rows || []
      };
    };

    let detailData;
    if (isFuneral) {
      try {
        detailData = await readDetailTables(true);
        if (!detailData.planRow && detailData.asegRows.length === 0) {
          detailData = await readDetailTables(false);
        }
      } catch (err) {
        if (isMissingTableError(err)) {
          logger.warn('Tablas COTIZACION_FUN* aún no creadas; usando fallback a COTIZACION_HCM* en detalle.', 'QuotesDB');
          detailData = await readDetailTables(false);
        } else {
          throw err;
        }
      }
    } else {
      detailData = await readDetailTables(false);
    }

    const planRow = detailData.planRow || {};
    const header = {
      ...baseHeader,
      CODPLAN: planRow.CODPLAN,
      REVPLAN: planRow.REVPLAN,
      NOMBREPLAN: planRow.NOMBREPLAN,
      PRIMA_PLAN: planRow.PRIMA_PLAN,
      SUMA_ASEG_PLAN: planRow.SUMA_ASEG_PLAN,
      DEDUCIBLE: planRow.DEDUCIBLE,
      TOTAL_INTEGRANTES: detailData.asegRows.length || 1
    };

    const formatted = formatQuoteRow(header);
    return {
      ...formatted,
      hcm: {
        codPlan: header.CODPLAN,
        revPlan: header.REVPLAN,
        nombrePlan: header.NOMBREPLAN,
        prima: Number(header.PRIMA_PLAN || header.PRIMA_TOTAL || 0),
        sumaAsegurada: Number(header.SUMA_ASEG_PLAN || header.SUMA_ASEG || 0),
        deducible: header.DEDUCIBLE != null ? Number(header.DEDUCIBLE) : null
      },
      familiares: detailData.asegRows.map(a => ({
        codAseg: a.CODASEG,
        codParent: a.CODPARENT,
        descParent: getParentescoDescription(a.CODPARENT),
        fecnac: a.FECNAC || null,
        edad: Number(a.EDAD || 0),
        prima: Number(a.PRIMA || 0)
      })),
      coberturas: detailData.cobRows.map(c => ({
        codCob: c.CODCOB,
        codCobert: c.CODCOBERT,
        descCobert: c.DESCCOBERT,
        sumaAsegurada: Number(c.SUMAASEG_COB || 0),
        deducible: Number(c.DEDUCIBLE || 0),
        prima: Number(c.PRIMA_COB || 0)
      }))
    };
  } catch (error) {
    logger.error('Error en getQuoteDetail', 'QuotesDB.getQuoteDetail', { error: serializeError(error) });
    throw error;
  } finally {
    if (connection) {
      try { await connection.close(); } catch (e) { /* ignore */ }
    }
  }
};

/**
 * Normaliza y formatea una fila de cotización para consumo estándar del frontend.
 */
function formatQuoteRow(row) {
  const statusRaw = String(row.STSCOT || 'VAL').toUpperCase();
  let statusLabel = 'Válida';
  let statusTone = 'success';

  switch (statusRaw) {
    case 'VAL':
    case 'ACT':
      statusLabel = 'Válida';
      statusTone = 'success';
      break;
    case 'EMI':
    case 'GAN':
      statusLabel = 'Emitida';
      statusTone = 'primary';
      break;
    case 'PEN':
      statusLabel = 'Pendiente';
      statusTone = 'warning';
      break;
    case 'VEN':
      statusLabel = 'Vencida';
      statusTone = 'neutral';
      break;
    default:
      statusLabel = statusRaw;
      statusTone = 'neutral';
      break;
  }

  const codprod = String(row.CODPROD || '1007');
  const productoNombre = PRODUCT_NAMES[codprod] || 'Salud HCM';

  return {
    id: Number(row.CODCOTI),
    ref: row.CODCOTI_REF,
    codProd: codprod,
    producto: productoNombre,
    nombreAsegurado: row.NOMBRE_ASEG,
    telefono: row.TELEFONO,
    email: row.EMAIL,
    primaTotal: Number(row.PRIMA_TOTAL || 0),
    sumaAsegurada: Number(row.SUMA_ASEG || 0),
    deducible: row.DEDUCIBLE != null ? Number(row.DEDUCIBLE) : null,
    nombrePlan: row.NOMBREPLAN || (codprod === '1010' ? 'Plan Funerario' : 'Plan Salud Estándar'),
    codPlan: row.CODPLAN,
    revPlan: row.REVPLAN,
    codInter: row.CODINTER,
    codOfiEmi: row.CODOFIEMI,
    status: statusRaw,
    statusLabel,
    statusTone,
    fechaCreacion: row.FECHACREA,
    creadoPor: row.CODUSUCREA,
    totalIntegrantes: Number(row.TOTAL_INTEGRANTES || 1)
  };
}

function getParentescoDescription(codParent) {
  switch (String(codParent)) {
    case '0001': return 'Titular (Masculino)';
    case '0002': return 'Titular (Femenino)';
    case '0003': return 'Cónyuge (Masculino)';
    case '0004': return 'Cónyuge (Femenino)';
    case '0005': return 'Hijo';
    case '0006': return 'Hija';
    case '0007': return 'Padre';
    case '0008': return 'Madre';
    case '0009': return 'Hermano';
    case '0010': return 'Hermana';
    case '0011': return 'Nieto';
    case '0012': return 'Nieta';
    case '0013': return 'Sobrino';
    case '0014': return 'Sobrina';
    case '0015': return 'Suegro';
    case '0016': return 'Suegra';
    case '0017': return 'Concubino';
    case '0018': return 'Concubina';
    case '0021': return 'Tío';
    case '0022': return 'Tía';
    case '0033': return 'Abuelo';
    case '0034': return 'Abuela';
    default: return `Familiar (${codParent})`;
  }
}

/**
 * Marca como vencidas ('VEN') las cotizaciones sin póliza emitida (IDEPOL IS NULL)
 * que superen el plazo de validez configurado en días.
 */
export const expireOldQuotes = async ({ validityDays = 10 } = {}) => {
  const parsedDays = Number(validityDays);
  const days = Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : 10;

  let connection;
  try {
    connection = await getPortalConnection();
    const cotizTable = portalTable('COTIZACIONES');

    const result = await connection.execute(
      `UPDATE ${cotizTable}
          SET STSCOT = 'VEN'
        WHERE IDEPOL IS NULL
          AND UPPER(NVL(STSCOT, 'VAL')) <> 'VEN'
          AND FECHACREA IS NOT NULL
          AND FECHACREA < SYSTIMESTAMP - NUMTODSINTERVAL(:validityDays, 'DAY')`,
      { validityDays: days },
      { autoCommit: true }
    );

    return { updatedCount: Number(result?.rowsAffected || 0) };
  } catch (error) {
    logger.error('Error en expireOldQuotes', 'QuotesDB.expireOldQuotes', {
      validityDays: days,
      error: serializeError(error)
    });
    throw error;
  } finally {
    if (connection) {
      try { await connection.close(); } catch (e) { /* ignore */ }
    }
  }
};

export default {
  getQuotesByInsured,
  getQuotesByIntermediary,
  getQuoteDetail,
  expireOldQuotes
};
