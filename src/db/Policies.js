import oracledb from "oracledb";
import { getAcselConnection, acselTable } from "../config/database.js";
import { logger, serializeError } from "../utils/logger.js";

export const MAIN_POLICY_STATUSES = ["ACT", "VAL", "ANU"];

export const POLICY_STATUS_META = {
  ACT: { label: "Activa", tone: "success" },
  VAL: { label: "En espera", tone: "warning" },
  ANU: { label: "Anulada", tone: "danger" },
  REN: { label: "Renovada", tone: "info" },
  LIB: { label: "Liberada", tone: "neutral" },
  MOD: { label: "Modificada", tone: "info" },
  INC: { label: "Incluida", tone: "neutral" },
  EXC: { label: "Excluida", tone: "neutral" },
  PRO: { label: "Prorrogada", tone: "info" },
  SAL: { label: "Saldada", tone: "neutral" },
  ICP: { label: "Incompleta", tone: "neutral" },
};

const PRODUCT_LABELS = {
  "1007": "Salud HCM",
  "1008": "Salud HCM Colectivo",
  "1010": "Servicios Funerarios",
  "1001": "Vida Individual",
  "1005": "Accidentes Personales",
  "3001": "Automóvil",
  "7000": "Incendio",
  "7180": "Hogar / Combinado Residencial",
};

const FORMA_PAGO_LABELS = {
  A: "Anual",
  S: "Semestral",
  C: "Cuatrimestral",
  T: "Trimestral",
  B: "Bimestral",
  M: "Mensual",
  U: "Prima única",
  D: "Declarativa",
};

const PARENT_LABELS = {
  "0001": "Titular (Masculino)",
  "0002": "Titular (Femenino)",
  "0003": "Cónyuge (Masculino)",
  "0004": "Cónyuge (Femenino)",
  "0005": "Hijo",
  "0006": "Hija",
  "0007": "Padre",
  "0008": "Madre",
  "0009": "Hermano",
  "0010": "Hermana",
  "0011": "Nieto",
  "0012": "Nieta",
  "0013": "Sobrino",
  "0014": "Sobrina",
  "0015": "Suegro",
  "0016": "Suegra",
  "0017": "Concubino",
  "0018": "Concubina",
  "0021": "Tío",
  "0022": "Tía",
  "0033": "Abuelo",
  "0034": "Abuela",
};

const parseNumId = (numid) => {
  const digits = String(numid ?? "").replace(/\D/g, "").trim();
  if (!digits) return null;
  const parsed = Number(digits);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
};

const cleanText = (val) =>
  val == null ? "" : String(val).replace(/\s+/g, " ").trim();

const formatDisplayTitle = (val) => {
  const cleaned = cleanText(val);
  if (!cleaned) return "";
  return cleaned
    .toLowerCase()
    .replace(/\b([a-záéíóúñ])/g, (ch) => ch.toUpperCase());
};

const mapFormaPago = (code, descFromLval) => {
  const fromLval = cleanText(descFromLval);
  if (fromLval) return formatDisplayTitle(fromLval);
  const key = cleanText(code).toUpperCase();
  return FORMA_PAGO_LABELS[key] || (key || "Anual");
};

const resolveStatusMeta = (statusRaw, descFromLval) => {
  const meta = POLICY_STATUS_META[statusRaw];
  if (meta) return meta;
  const lvalLabel = cleanText(descFromLval);
  return {
    label: lvalLabel ? formatDisplayTitle(lvalLabel) : statusRaw,
    tone: "neutral",
  };
};

export const formatPolicyNumber = ({ codPol, codOfiEmi, numPol, status }) => {
  if (cleanText(status).toUpperCase() === "VAL") {
    return null;
  }
  if (numPol == null || String(numPol).trim() === "") {
    return null;
  }
  const parts = [codPol, codOfiEmi, numPol]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join("-") : null;
};

export const normalizeCurrency = (codMoneda) => {
  const raw = cleanText(codMoneda).toUpperCase();
  if (raw === "DL" || raw === "USD") {
    return { codMoneda: "DL", moneda: "USD", simboloMoneda: "$" };
  }
  if (raw === "BS" || raw === "VES") {
    return { codMoneda: "BS", moneda: "BS", simboloMoneda: "Bs." };
  }
  return {
    codMoneda: raw || "DL",
    moneda: raw || "USD",
    simboloMoneda: raw || "$",
  };
};

export const formatProductLabel = (codProd, descProd) => {
  const code = cleanText(codProd);
  if (PRODUCT_LABELS[code]) return PRODUCT_LABELS[code];
  const desc = cleanText(descProd);
  return desc ? formatDisplayTitle(desc) : "Póliza";
};

const buildEmptyListResult = () => ({
  items: [],
  totalItems: 0,
  stats: {
    total: 0,
    activas: 0,
    enEspera: 0,
    anuladas: 0,
    otros: 0,
    totalGeneral: 0,
    porEstatus: {},
  },
  products: [],
});

const buildUserPoliciesCte = (tables, bindName = "numid") => `
  WITH user_cli AS (
    SELECT /*+ MATERIALIZE */ cl_scope.CODCLI
    FROM ${tables.cliente} cl_scope
    WHERE cl_scope.NUMID = :${bindName}
  ),
  user_pols AS (
    SELECT p_t.IDEPOL, 1 AS IS_TIT
    FROM ${tables.poliza} p_t
    JOIN user_cli uc_t ON uc_t.CODCLI = p_t.CODCLI
    WHERE p_t.TIPOCOTPOL = 'P'
    UNION ALL
    SELECT a_u.IDEPOL, 0 AS IS_TIT
    FROM ${tables.asegurado} a_u
    JOIN user_cli uc_a ON uc_a.CODCLI = a_u.CODCLI
  ),
  dedup_pols AS (
    SELECT IDEPOL, MAX(IS_TIT) AS IS_TIT
    FROM user_pols
    GROUP BY IDEPOL
  )
`;

const buildProductsFromMetaRows = (rows = []) => {
  const byCode = new Map();
  for (const row of rows) {
    const code = cleanText(row.CODPROD);
    if (!code || byCode.has(code)) continue;
    const descProd = cleanText(row.DESCPROD);
    byCode.set(code, {
      codProd: code,
      label: formatProductLabel(code, descProd),
      descProd: descProd || formatProductLabel(code, descProd),
    });
  }
  return Array.from(byCode.values()).sort((a, b) =>
    a.codProd.localeCompare(b.codProd),
  );
};

const getTables = () => ({
  poliza: acselTable("POLIZA"),
  cliente: acselTable("CLIENTE"),
  tercero: acselTable("TERCERO"),
  producto: acselTable("PRODUCTO"),
  asegurado: acselTable("ASEGURADO"),
  cobertAseg: acselTable("COBERT_ASEG"),
  cobertPlanProd: acselTable("COBERT_PLAN_PROD"),
  cobertRamo: acselTable("COBERT_RAMO"),
  planProd: acselTable("PLAN_PROD"),
  certRamo: acselTable("CERT_RAMO"),
  recibo: acselTable("RECIBO"),
  lval: acselTable("LVAL"),
});

const buildPlanLookupSql = (tables) => `
  OUTER APPLY (
    SELECT pl.CODPLAN, pl.REVPLAN, pl.DESCPLANPROD
    FROM (
      SELECT
        a_pl.CODPLAN,
        a_pl.REVPLAN,
        pp_a.DESCPLANPROD,
        0 AS SRC_ORDER,
        CASE WHEN UPPER(NVL(a_pl.INDASEGTITULAR, 'N')) = 'S' THEN 0 ELSE 1 END AS TIT_ORDER,
        a_pl.IDEASEG AS ROW_ORDER
      FROM ${tables.asegurado} a_pl
      LEFT JOIN ${tables.planProd} pp_a
        ON pp_a.CODPROD = p.CODPROD
       AND pp_a.CODPLAN = a_pl.CODPLAN
       AND pp_a.REVPLAN = a_pl.REVPLAN
      WHERE a_pl.IDEPOL = p.IDEPOL
        AND a_pl.CODPLAN IS NOT NULL
      UNION ALL
      SELECT
        crm.CODPLAN,
        crm.REVPLAN,
        pp_c.DESCPLANPROD,
        1 AS SRC_ORDER,
        0 AS TIT_ORDER,
        NVL(crm.NUMCERT, 0) AS ROW_ORDER
      FROM ${tables.certRamo} crm
      LEFT JOIN ${tables.planProd} pp_c
        ON pp_c.CODPROD = p.CODPROD
       AND pp_c.CODPLAN = crm.CODPLAN
       AND pp_c.REVPLAN = crm.REVPLAN
      WHERE crm.IDEPOL = p.IDEPOL
        AND crm.CODPLAN IS NOT NULL
    ) pl
    ORDER BY pl.SRC_ORDER ASC, pl.TIT_ORDER ASC, pl.ROW_ORDER ASC
    FETCH FIRST 1 ROWS ONLY
  ) plan_info
`;

const buildAggregatesSql = (tables) => `
  (
    SELECT COUNT(*)
    FROM ${tables.asegurado} a_cnt
    WHERE a_cnt.IDEPOL = p.IDEPOL
  ) AS TOTAL_ASEGURADOS,
  COALESCE(
    NULLIF((
      SELECT SUM(
        CASE
          WHEN UPPER(NVL(ca.CODMONEDA, p.CODMONEDA)) = 'BS' THEN NVL(ca.PRIMA, 0)
          ELSE NVL(NULLIF(ca.PRIMAMONEDA, 0), NVL(ca.PRIMA, 0))
        END
      )
      FROM ${tables.asegurado} a_p
      JOIN ${tables.cobertAseg} ca ON ca.IDEASEG = a_p.IDEASEG
      WHERE a_p.IDEPOL = p.IDEPOL
        AND (
          UPPER(TRIM(p.STSPOL)) = 'ANU'
          OR UPPER(NVL(ca.STSCOBERT, 'ACT')) NOT IN ('ANU', 'EXC')
        )
    ), 0),
    (
      SELECT CASE
               WHEN UPPER(NVL(p.CODMONEDA, 'DL')) = 'BS' THEN NVL(r.MTOLOCAL, 0)
               ELSE NVL(NULLIF(r.MTOMONEDA, 0), NVL(r.MTOLOCAL, 0))
             END
      FROM ${tables.recibo} r
      WHERE r.IDEPOL = p.IDEPOL
      ORDER BY r.IDEREC DESC
      FETCH FIRST 1 ROWS ONLY
    ),
    0
  ) AS PRIMA_TOTAL,
  NVL((
    SELECT CASE
             WHEN UPPER(NVL(ca.CODMONEDA, p.CODMONEDA)) = 'BS' THEN NVL(ca.SUMAASEG, 0)
             ELSE NVL(NULLIF(ca.SUMAASEGMONEDA, 0), NVL(ca.SUMAASEG, 0))
           END
    FROM ${tables.asegurado} a_s
    JOIN ${tables.cobertAseg} ca ON ca.IDEASEG = a_s.IDEASEG
    LEFT JOIN ${tables.cobertPlanProd} cpp
      ON cpp.CODPROD = p.CODPROD
     AND cpp.CODPLAN = ca.CODPLAN
     AND cpp.REVPLAN = ca.REVPLAN
     AND cpp.CODCOBERT = ca.CODCOBERT
    WHERE a_s.IDEPOL = p.IDEPOL
      AND (
        UPPER(TRIM(p.STSPOL)) = 'ANU'
        OR UPPER(NVL(ca.STSCOBERT, 'ACT')) NOT IN ('ANU', 'EXC')
      )
    ORDER BY
      CASE WHEN UPPER(NVL(cpp.INDCOBERTBASE, 'N')) = 'S' THEN 0 ELSE 1 END,
      CASE WHEN UPPER(NVL(a_s.INDASEGTITULAR, 'N')) = 'S' THEN 0 ELSE 1 END,
      CASE
        WHEN UPPER(NVL(ca.CODMONEDA, p.CODMONEDA)) = 'BS' THEN NVL(ca.SUMAASEG, 0)
        ELSE NVL(NULLIF(ca.SUMAASEGMONEDA, 0), NVL(ca.SUMAASEG, 0))
      END DESC
    FETCH FIRST 1 ROWS ONLY
  ), 0) AS SUMA_ASEGURADA
`;

export const formatPolicySummaryRow = (row = {}) => {
  const status = cleanText(row.STSPOL).toUpperCase();
  const statusMeta = resolveStatusMeta(status, row.DESC_STSPOL);
  const isWaiting = status === "VAL";
  const hasNumPol = row.NUMPOL != null && String(row.NUMPOL).trim() !== "";
  const codPol = row.CODPOL != null && String(row.CODPOL).trim() !== ""
    ? String(row.CODPOL).trim()
    : null;
  const codOfiEmi = row.CODOFIEMI != null && String(row.CODOFIEMI).trim() !== ""
    ? String(row.CODOFIEMI).trim()
    : null;
  const numPol = isWaiting ? null : hasNumPol ? Number(row.NUMPOL) : null;
  const numeroPoliza = formatPolicyNumber({
    codPol,
    codOfiEmi,
    numPol: row.NUMPOL,
    status,
  });

  const codProd = cleanText(row.CODPROD);
  const producto = formatProductLabel(codProd, row.DESCPROD);
  const descProd = cleanText(row.DESCPROD) || producto;
  const currency = normalizeCurrency(row.CODMONEDA);
  const formaPago = cleanText(row.CODFORMPAGO).toUpperCase() || "A";
  const nombreTitular = cleanText(
    `${cleanText(row.NOMTER_TIT)} ${cleanText(row.APETER_TIT)}`,
  );

  return {
    idePol: Number(row.IDEPOL),
    codPol,
    codOfiEmi,
    numRen: Number(row.NUMREN || 0),
    status,
    statusLabel: statusMeta.label,
    statusTone: statusMeta.tone,
    esEnEspera: isWaiting,
    mostrarNumeroPoliza: !isWaiting && hasNumPol,
    numPol,
    numeroPoliza,
    codProd,
    producto,
    descProd,
    codPlan: row.CODPLAN != null && String(row.CODPLAN).trim() !== ""
      ? String(row.CODPLAN).trim()
      : null,
    revPlan: row.REVPLAN != null && String(row.REVPLAN).trim() !== ""
      ? String(row.REVPLAN).trim()
      : null,
    nombrePlan: cleanText(row.DESCPLANPROD) || cleanText(row.DESCPROD) || producto,
    codMoneda: currency.codMoneda,
    moneda: currency.moneda,
    simboloMoneda: currency.simboloMoneda,
    sumaAsegurada: Number(row.SUMA_ASEGURADA || 0),
    primaTotal: Number(row.PRIMA_TOTAL || 0),
    formaPago,
    formaPagoLabel: mapFormaPago(formaPago, row.DESC_FORMPAGO),
    tipoVigencia: cleanText(row.TIPOVIG).toUpperCase() || "A",
    fechaInicioVigencia: row.FECINIVIG || null,
    fechaFinVigencia: row.FECFINVIG || null,
    fechaEmision: row.FECEMI || null,
    fechaAnulacion: row.FECANUL || null,
    totalAsegurados: Number(row.TOTAL_ASEGURADOS || 0),
    relacion: cleanText(row.RELACION).toUpperCase() === "ASEGURADO"
      ? "ASEGURADO"
      : "TITULAR",
    nombreTitular,
  };
};

const computeStatsFromRows = (rows = []) => {
  const porEstatus = {};
  let activas = 0;
  let enEspera = 0;
  let anuladas = 0;
  let otros = 0;

  for (const row of rows) {
    const code = cleanText(row.STSPOL).toUpperCase();
    const count = Number(row.CNT || 0);
    if (!code) continue;
    porEstatus[code] = (porEstatus[code] || 0) + count;
    if (code === "ACT") activas += count;
    else if (code === "VAL") enEspera += count;
    else if (code === "ANU") anuladas += count;
    else otros += count;
  }

  const total = activas + enEspera + anuladas;
  return {
    total,
    activas,
    enEspera,
    anuladas,
    otros,
    totalGeneral: total + otros,
    porEstatus,
  };
};

const resolveMonetaryValue = (monedaCode, localVal, foreignVal) => {
  if (cleanText(monedaCode).toUpperCase() === "BS") {
    return Number(localVal || 0);
  }
  const monVal = Number(foreignVal || 0);
  return monVal !== 0 ? monVal : Number(localVal || 0);
};

export const getPoliciesByInsured = async ({
  numid,
  search = "",
  status = "MAIN",
  codprod = "ALL",
  page = 1,
  pageSize = 6,
} = {}) => {
  const parsedNumId = parseNumId(numid);
  if (parsedNumId === null) {
    return buildEmptyListResult();
  }

  const safePage = Number.isInteger(Number(page)) && Number(page) > 0 ? Number(page) : 1;
  const safePageSize =
    Number.isInteger(Number(pageSize)) && Number(pageSize) > 0
      ? Math.min(Number(pageSize), 50)
      : 6;
  const offset = (safePage - 1) * safePageSize;

  const tables = getTables();
  const userPoliciesCte = buildUserPoliciesCte(tables, "numid");

  const conditions = ["p.TIPOCOTPOL = 'P'"];
  const binds = { numid: parsedNumId };

  const statusNormalized = cleanText(status || "MAIN").toUpperCase();
  if (statusNormalized === "MAIN") {
    conditions.push("UPPER(TRIM(p.STSPOL)) IN ('ACT', 'VAL', 'ANU')");
  } else if (statusNormalized === "OTHER") {
    conditions.push("UPPER(TRIM(p.STSPOL)) NOT IN ('ACT', 'VAL', 'ANU')");
  } else if (statusNormalized !== "ALL") {
    conditions.push("UPPER(TRIM(p.STSPOL)) = :statusFilter");
    binds.statusFilter = statusNormalized;
  }

  const codProdNormalized = cleanText(codprod || "ALL").toUpperCase();
  if (codProdNormalized && codProdNormalized !== "ALL") {
    conditions.push("TRIM(p.CODPROD) = :codprod");
    binds.codprod = codProdNormalized;
  }

  const searchNormalized = cleanText(search).toUpperCase();
  const hasSearch = Boolean(searchNormalized);
  if (hasSearch) {
    conditions.push(`(
      UPPER(NVL(pr_s.DESCPROD, '')) LIKE :search
      OR UPPER(NVL(plan_s.DESCPLANPROD, '')) LIKE :search
      OR UPPER(TRIM(NVL(t_s.NOMTER, '') || ' ' || NVL(t_s.APETER, ''))) LIKE :search
      OR (
        UPPER(TRIM(p.STSPOL)) <> 'VAL'
        AND (
          TO_CHAR(p.NUMPOL) LIKE :search
          OR UPPER(TRIM(NVL(p.CODPOL, '')) || '-' || TRIM(NVL(p.CODOFIEMI, '')) || '-' || TO_CHAR(p.NUMPOL)) LIKE :search
        )
      )
    )`);
    binds.search = `%${searchNormalized}%`;
  }

  const whereClause = `WHERE ${conditions.join(" AND ")}`;
  const planLookupSql = buildPlanLookupSql(tables);
  const aggregatesSql = buildAggregatesSql(tables);
  const searchJoinsSql = hasSearch
    ? `
      LEFT JOIN ${tables.producto} pr_s ON pr_s.CODPROD = p.CODPROD
      LEFT JOIN ${tables.cliente} cl_s ON cl_s.CODCLI = p.CODCLI
      LEFT JOIN ${tables.tercero} t_s
        ON t_s.TIPOID = cl_s.TIPOID
       AND t_s.NUMID = cl_s.NUMID
       AND t_s.DVID = cl_s.DVID
      ${planLookupSql.replace(") plan_info", ") plan_s")}
    `
    : "";

  let connection;
  try {
    connection = await getAcselConnection();

    // 1. Consulta unificada y ligera de estadísticas globales + productos (vía índices CTE)
    const metaSql = `
      ${userPoliciesCte}
      SELECT
        UPPER(TRIM(p.STSPOL)) AS STSPOL,
        TRIM(p.CODPROD) AS CODPROD,
        pr.DESCPROD,
        COUNT(*) AS CNT
      FROM dedup_pols dp
      JOIN ${tables.poliza} p
        ON p.IDEPOL = dp.IDEPOL
       AND p.TIPOCOTPOL = 'P'
      LEFT JOIN ${tables.producto} pr ON pr.CODPROD = p.CODPROD
      GROUP BY UPPER(TRIM(p.STSPOL)), TRIM(p.CODPROD), pr.DESCPROD
    `;
    const metaRes = await connection.execute(
      metaSql,
      { numid: parsedNumId },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const metaRows = metaRes?.rows || [];
    const stats = computeStatsFromRows(metaRows);
    const products = buildProductsFromMetaRows(metaRows);

    // 2. Paginar PRIMERO sobre dedup_pols y calcular agregados SOLO para las filas de la página
    const listSql = `
      ${userPoliciesCte},
      paged AS (
        SELECT
          p.IDEPOL,
          CASE WHEN dp.IS_TIT = 1 THEN 'TITULAR' ELSE 'ASEGURADO' END AS RELACION,
          COUNT(*) OVER() AS TOTAL_FILTERED,
          ROW_NUMBER() OVER (
            ORDER BY
              CASE UPPER(TRIM(p.STSPOL))
                WHEN 'ACT' THEN 1
                WHEN 'VAL' THEN 2
                WHEN 'ANU' THEN 3
                ELSE 4
              END ASC,
              p.FECINIVIG DESC NULLS LAST,
              p.IDEPOL DESC
          ) AS RN
        FROM dedup_pols dp
        JOIN ${tables.poliza} p ON p.IDEPOL = dp.IDEPOL
        ${searchJoinsSql}
        ${whereClause}
        ORDER BY RN ASC
        OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY
      )
      SELECT
        p.IDEPOL,
        p.CODPOL,
        p.NUMPOL,
        p.NUMREN,
        p.CODPROD,
        pr.DESCPROD,
        UPPER(TRIM(p.STSPOL)) AS STSPOL,
        lv_sts.DESCRIP AS DESC_STSPOL,
        p.CODMONEDA,
        p.CODFORMPAGO,
        lv_fp.DESCRIP AS DESC_FORMPAGO,
        p.TIPOVIG,
        p.CODOFIEMI,
        TO_CHAR(p.FECINIVIG, 'YYYY-MM-DD') AS FECINIVIG,
        TO_CHAR(p.FECFINVIG, 'YYYY-MM-DD') AS FECFINVIG,
        TO_CHAR(p.FECEMI, 'YYYY-MM-DD') AS FECEMI,
        TO_CHAR(p.FECANUL, 'YYYY-MM-DD') AS FECANUL,
        t_tit.NOMTER AS NOMTER_TIT,
        t_tit.APETER AS APETER_TIT,
        plan_info.CODPLAN,
        plan_info.REVPLAN,
        plan_info.DESCPLANPROD,
        pg.RELACION,
        ${aggregatesSql},
        pg.TOTAL_FILTERED
      FROM paged pg
      JOIN ${tables.poliza} p ON p.IDEPOL = pg.IDEPOL
      LEFT JOIN ${tables.producto} pr ON pr.CODPROD = p.CODPROD
      LEFT JOIN ${tables.cliente} cl_tit ON cl_tit.CODCLI = p.CODCLI
      LEFT JOIN ${tables.tercero} t_tit
        ON t_tit.TIPOID = cl_tit.TIPOID
       AND t_tit.NUMID = cl_tit.NUMID
       AND t_tit.DVID = cl_tit.DVID
      LEFT JOIN ${tables.lval} lv_sts
        ON lv_sts.TIPOLVAL = 'STSPOL'
       AND UPPER(TRIM(lv_sts.CODLVAL)) = UPPER(TRIM(p.STSPOL))
      LEFT JOIN ${tables.lval} lv_fp
        ON lv_fp.TIPOLVAL = 'FORMPAGO'
       AND UPPER(TRIM(lv_fp.CODLVAL)) = UPPER(TRIM(p.CODFORMPAGO))
      ${planLookupSql}
      ORDER BY pg.RN ASC
    `;

    const listBinds = {
      ...binds,
      offset,
      pageSize: safePageSize,
    };

    const listRes = await connection.execute(listSql, listBinds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const rows = listRes?.rows || [];
    let totalItems = rows.length > 0 ? Number(rows[0].TOTAL_FILTERED || rows.length) : 0;

    // Fallback si el offset cae fuera de rango pero podrían existir registros
    if (rows.length === 0 && offset > 0) {
      const countSql = `
        ${userPoliciesCte}
        SELECT COUNT(*) AS CNT
        FROM dedup_pols dp
        JOIN ${tables.poliza} p ON p.IDEPOL = dp.IDEPOL
        ${searchJoinsSql}
        ${whereClause}
      `;
      const countRes = await connection.execute(countSql, binds, {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
      totalItems = Number(countRes?.rows?.[0]?.CNT || 0);
    }

    return {
      items: rows.map(formatPolicySummaryRow),
      totalItems,
      stats,
      products,
    };
  } catch (error) {
    logger.error("Error en getPoliciesByInsured", "PoliciesDB.getPoliciesByInsured", {
      numid: parsedNumId,
      status: statusNormalized,
      error: serializeError(error),
    });
    throw error;
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error("Error al cerrar conexión en getPoliciesByInsured", "PoliciesDB", {
          error: serializeError(closeErr),
        });
      }
    }
  }
};

export const getPolicyDetail = async ({ idepol, numid, allowAny = false } = {}) => {
  const parsedIdePol = Number(idepol);
  if (!Number.isFinite(parsedIdePol) || parsedIdePol <= 0) {
    return null;
  }

  const parsedNumId = parseNumId(numid);
  if (!allowAny && parsedNumId === null) {
    return null;
  }

  const tables = getTables();
  const planLookupSql = buildPlanLookupSql(tables);
  const aggregatesSql = buildAggregatesSql(tables);

  const scopeConditions = ["p.IDEPOL = :idepol", "p.TIPOCOTPOL = 'P'"];
  const headerBinds = { idepol: parsedIdePol };
  const userCliCte =
    parsedNumId !== null
      ? `WITH user_cli AS (
           SELECT /*+ MATERIALIZE */ cl_scope.CODCLI
           FROM ${tables.cliente} cl_scope
           WHERE cl_scope.NUMID = :numid
         )`
      : "";

  if (!allowAny) {
    scopeConditions.push(`(
      p.CODCLI IN (SELECT CODCLI FROM user_cli)
      OR EXISTS (
        SELECT 1
        FROM ${tables.asegurado} a_u
        WHERE a_u.IDEPOL = p.IDEPOL
          AND a_u.CODCLI IN (SELECT CODCLI FROM user_cli)
      )
    )`);
    headerBinds.numid = parsedNumId;
  } else if (parsedNumId !== null) {
    headerBinds.numid = parsedNumId;
  }

  const relacionSql =
    parsedNumId !== null
      ? `CASE
           WHEN p.CODCLI IN (SELECT CODCLI FROM user_cli) THEN 'TITULAR'
           ELSE 'ASEGURADO'
         END`
      : `'TITULAR'`;

  let connection;
  try {
    connection = await getAcselConnection();

    // 1. Cabecera de la póliza (usa PK_POLIZA + ID_CLIENTE_02 + ID_ASEGURADO_06)
    const headerSql = `
      ${userCliCte}
      SELECT
        p.IDEPOL,
        p.CODPOL,
        p.NUMPOL,
        p.NUMREN,
        p.CODPROD,
        pr.DESCPROD,
        UPPER(TRIM(p.STSPOL)) AS STSPOL,
        lv_sts.DESCRIP AS DESC_STSPOL,
        p.CODMONEDA,
        p.CODFORMPAGO,
        lv_fp.DESCRIP AS DESC_FORMPAGO,
        p.TIPOVIG,
        p.CODOFIEMI,
        p.CODOFISUSC,
        p.CODMOTVANUL,
        p.TEXTMOTVANUL,
        TO_CHAR(p.FECINGPOL, 'YYYY-MM-DD') AS FECINGPOL,
        TO_CHAR(p.FECINIVIG, 'YYYY-MM-DD') AS FECINIVIG,
        TO_CHAR(p.FECFINVIG, 'YYYY-MM-DD') AS FECFINVIG,
        TO_CHAR(p.FECEMI, 'YYYY-MM-DD') AS FECEMI,
        TO_CHAR(p.FECANUL, 'YYYY-MM-DD') AS FECANUL,
        cl_tit.TIPOID AS TIPOID_TIT,
        cl_tit.NUMID AS NUMID_TIT,
        t_tit.NOMTER AS NOMTER_TIT,
        t_tit.APETER AS APETER_TIT,
        t_tit.EMAIL AS EMAIL_TIT,
        t_tit.TELEF1 AS TELEF_TIT,
        plan_info.CODPLAN,
        plan_info.REVPLAN,
        plan_info.DESCPLANPROD,
        ${relacionSql} AS RELACION,
        ${aggregatesSql}
      FROM ${tables.poliza} p
      LEFT JOIN ${tables.producto} pr ON pr.CODPROD = p.CODPROD
      LEFT JOIN ${tables.cliente} cl_tit ON cl_tit.CODCLI = p.CODCLI
      LEFT JOIN ${tables.tercero} t_tit
        ON t_tit.TIPOID = cl_tit.TIPOID
       AND t_tit.NUMID = cl_tit.NUMID
       AND t_tit.DVID = cl_tit.DVID
      LEFT JOIN ${tables.lval} lv_sts
        ON lv_sts.TIPOLVAL = 'STSPOL'
       AND UPPER(TRIM(lv_sts.CODLVAL)) = UPPER(TRIM(p.STSPOL))
      LEFT JOIN ${tables.lval} lv_fp
        ON lv_fp.TIPOLVAL = 'FORMPAGO'
       AND UPPER(TRIM(lv_fp.CODLVAL)) = UPPER(TRIM(p.CODFORMPAGO))
      ${planLookupSql}
      WHERE ${scopeConditions.join(" AND ")}
    `;

    const headerRes = await connection.execute(headerSql, headerBinds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const headerRow = headerRes?.rows?.[0];
    if (!headerRow) {
      return null;
    }

    const summary = formatPolicySummaryRow(headerRow);

    // 2. Asegurados de la póliza
    const asegsSql = `
      SELECT
        a.IDEASEG,
        a.NUMCERT,
        a.CODRAMOCERT,
        a.INDASEGTITULAR,
        UPPER(TRIM(a.STSASEG)) AS STSASEG,
        a.CODPARENT,
        lv_par.DESCRIP AS DESC_PARENT,
        a.CODPLAN,
        a.REVPLAN,
        pp.DESCPLANPROD,
        c.TIPOID,
        c.NUMID,
        c.SEXO,
        TO_CHAR(c.FECNAC, 'YYYY-MM-DD') AS FECNAC,
        CASE
          WHEN c.FECNAC IS NOT NULL THEN FLOOR(MONTHS_BETWEEN(SYSDATE, c.FECNAC) / 12)
          ELSE NULL
        END AS EDAD,
        TO_CHAR(a.FECING, 'YYYY-MM-DD') AS FECING,
        t.NOMTER,
        t.APETER
      FROM ${tables.asegurado} a
      LEFT JOIN ${tables.cliente} c ON c.CODCLI = a.CODCLI
      LEFT JOIN ${tables.tercero} t
        ON t.TIPOID = c.TIPOID
       AND t.NUMID = c.NUMID
       AND t.DVID = c.DVID
      LEFT JOIN ${tables.planProd} pp
        ON pp.CODPROD = :codprod
       AND pp.CODPLAN = a.CODPLAN
       AND pp.REVPLAN = a.REVPLAN
      LEFT JOIN ${tables.lval} lv_par
        ON lv_par.TIPOLVAL = 'PARENT'
       AND TRIM(lv_par.CODLVAL) = TRIM(a.CODPARENT)
      WHERE a.IDEPOL = :idepol
      ORDER BY
        CASE WHEN UPPER(NVL(a.INDASEGTITULAR, 'N')) = 'S' THEN 0 ELSE 1 END,
        a.IDEASEG ASC
    `;

    const asegsRes = await connection.execute(
      asegsSql,
      { idepol: parsedIdePol, codprod: summary.codProd },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    // 3. Coberturas por asegurado
    const cobsSql = `
      SELECT
        ca.IDECOBERT,
        ca.IDEASEG,
        ca.CODCOBERT,
        cr.DESCCOBERT,
        cpp.INDCOBERTBASE,
        UPPER(TRIM(ca.STSCOBERT)) AS STSCOBERT,
        ca.SUMAASEG,
        ca.SUMAASEGMONEDA,
        ca.PRIMA,
        ca.PRIMAMONEDA,
        ca.CODMONEDA,
        ca.MTODEDMIN,
        ca.PORCDED,
        ca.INDPLAZOESPERA
      FROM ${tables.cobertAseg} ca
      JOIN ${tables.asegurado} a ON a.IDEASEG = ca.IDEASEG
      LEFT JOIN ${tables.cobertRamo} cr
        ON cr.CODRAMO = a.CODRAMOCERT
       AND cr.CODCOBERT = ca.CODCOBERT
      LEFT JOIN ${tables.cobertPlanProd} cpp
        ON cpp.CODPROD = :codprod
       AND cpp.CODPLAN = ca.CODPLAN
       AND cpp.REVPLAN = ca.REVPLAN
       AND cpp.CODCOBERT = ca.CODCOBERT
      WHERE a.IDEPOL = :idepol
      ORDER BY
        a.IDEASEG ASC,
        CASE WHEN UPPER(NVL(cpp.INDCOBERTBASE, 'N')) = 'S' THEN 0 ELSE 1 END,
        NVL(ca.ORDEN, 999) ASC,
        ca.IDECOBERT ASC
    `;

    const cobsRes = await connection.execute(
      cobsSql,
      { idepol: parsedIdePol, codprod: summary.codProd },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    const isPolicyCancelled = summary.status === "ANU";
    const insuredMap = new Map();
    const asegurados = (asegsRes?.rows || []).map((a) => {
      const ideAseg = Number(a.IDEASEG);
      const codParent = cleanText(a.CODPARENT);
      const descParentLval = cleanText(a.DESC_PARENT);
      const tipoId = cleanText(a.TIPOID).toUpperCase();
      const numId = a.NUMID != null ? String(a.NUMID).trim() : "";
      const nombreCompleto = cleanText(
        `${cleanText(a.NOMTER)} ${cleanText(a.APETER)}`,
      );

      const entry = {
        ideAseg,
        numCert: a.NUMCERT != null ? Number(a.NUMCERT) : null,
        codRamoCert: cleanText(a.CODRAMOCERT) || null,
        esTitular: cleanText(a.INDASEGTITULAR).toUpperCase() === "S",
        status: cleanText(a.STSASEG).toUpperCase() || null,
        codParent: codParent || null,
        descParent: descParentLval
          ? formatDisplayTitle(descParentLval)
          : PARENT_LABELS[codParent] || (codParent ? `Parentesco (${codParent})` : "Asegurado"),
        codPlan: cleanText(a.CODPLAN) || null,
        revPlan: cleanText(a.REVPLAN) || null,
        nombrePlan: cleanText(a.DESCPLANPROD) || summary.nombrePlan,
        tipoId: tipoId || null,
        numId: numId || null,
        documento: tipoId && numId ? `${tipoId}-${numId}` : numId || null,
        nombreCompleto: nombreCompleto || "Asegurado",
        sexo: cleanText(a.SEXO).toUpperCase() || null,
        fechaNacimiento: a.FECNAC || null,
        edad: a.EDAD != null ? Number(a.EDAD) : null,
        fechaIngreso: a.FECING || null,
        primaIndividual: 0,
        coberturas: [],
      };
      insuredMap.set(ideAseg, entry);
      return entry;
    });

    const coberturas = (cobsRes?.rows || []).map((c) => {
      const ideAseg = Number(c.IDEASEG);
      const currency = normalizeCurrency(c.CODMONEDA || headerRow.CODMONEDA);
      const sumaAsegurada = resolveMonetaryValue(
        currency.codMoneda,
        c.SUMAASEG,
        c.SUMAASEGMONEDA,
      );
      const prima = resolveMonetaryValue(
        currency.codMoneda,
        c.PRIMA,
        c.PRIMAMONEDA,
      );
      const statusCob = cleanText(c.STSCOBERT).toUpperCase() || null;
      const insuredEntry = insuredMap.get(ideAseg);

      const cobObj = {
        ideCobert: Number(c.IDECOBERT),
        ideAseg,
        codCobert: cleanText(c.CODCOBERT),
        descCobert: cleanText(c.DESCCOBERT) || `Cobertura ${cleanText(c.CODCOBERT)}`,
        esBase: cleanText(c.INDCOBERTBASE).toUpperCase() === "S",
        status: statusCob,
        sumaAsegurada,
        prima,
        deducibleMonto: Number(c.MTODEDMIN || 0),
        deduciblePorcentaje: Number(c.PORCDED || 0),
        plazoEspera: cleanText(c.INDPLAZOESPERA).toUpperCase() === "S",
        moneda: currency.moneda,
        simboloMoneda: currency.simboloMoneda,
      };

      if (insuredEntry) {
        insuredEntry.coberturas.push(cobObj);
        const isActiveCoverage =
          isPolicyCancelled || (statusCob !== "ANU" && statusCob !== "EXC");
        if (isActiveCoverage) {
          insuredEntry.primaIndividual =
            Math.round((insuredEntry.primaIndividual + prima) * 100) / 100;
        }
      }

      return {
        ...cobObj,
        nombreAsegurado: insuredEntry?.nombreCompleto || null,
      };
    });

    const titTipoId = cleanText(headerRow.TIPOID_TIT).toUpperCase();
    const titNumId = headerRow.NUMID_TIT != null ? String(headerRow.NUMID_TIT).trim() : "";

    return {
      ...summary,
      codOfiSusc: cleanText(headerRow.CODOFISUSC) || null,
      codMotivoAnulacion: cleanText(headerRow.CODMOTVANUL) || null,
      motivoAnulacion: cleanText(headerRow.TEXTMOTVANUL) || null,
      fechaIngreso: headerRow.FECINGPOL || null,
      titular: {
        nombreCompleto: summary.nombreTitular || null,
        tipoId: titTipoId || null,
        numId: titNumId || null,
        documento: titTipoId && titNumId ? `${titTipoId}-${titNumId}` : titNumId || null,
        email: cleanText(headerRow.EMAIL_TIT) || null,
        telefono: cleanText(headerRow.TELEF_TIT) || null,
      },
      asegurados,
      coberturas,
    };
  } catch (error) {
    logger.error("Error en getPolicyDetail", "PoliciesDB.getPolicyDetail", {
      idepol: parsedIdePol,
      numid: parsedNumId,
      allowAny,
      error: serializeError(error),
    });
    throw error;
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error("Error al cerrar conexión en getPolicyDetail", "PoliciesDB", {
          error: serializeError(closeErr),
        });
      }
    }
  }
};

export default {
  getPoliciesByInsured,
  getPolicyDetail,
  formatPolicyNumber,
  formatPolicySummaryRow,
  normalizeCurrency,
  MAIN_POLICY_STATUSES,
  POLICY_STATUS_META,
};
