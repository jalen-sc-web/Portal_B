import { getAcselConnection, acselTable } from "../config/database.js";
import oracledb from "oracledb";
import { logger, serializeError } from "../utils/logger.js";

const executeCatalogQuery = async (sql, binds = {}) => {
  let connection;
  try {
    connection = await getAcselConnection();
    const result = await connection.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    return { data: result.rows || [] };
  } catch (error) {
    logger.error("Error en consulta catálogo Acsel", "ValrepDB.executeCatalogQuery", { error: serializeError(error), sql });
    return { error: "Error en la base de datos al consultar catálogo", rawError: error };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (err) {
        logger.error("Error al cerrar conexión de catálogo", "ValrepDB.executeCatalogQuery", { error: serializeError(err) });
      }
    }
  }
};

const getCountry = async () => {
  const query = `
        SELECT "CODPAIS", "DESCPAIS"
        FROM ${acselTable('"PAIS"')}
        ORDER BY "CODPAIS"
    `;
  return executeCatalogQuery(query);
};

const getState = async ({ codpais }) => {
  const query = `
        SELECT "CODPAIS", "CODESTADO", "DESCESTADO"
        FROM ${acselTable('"ESTADO"')}
        WHERE "CODPAIS" = :codpais
        ORDER BY "CODESTADO"
    `;
  return executeCatalogQuery(query, { codpais });
};

const getCity = async ({ codpais, codestado }) => {
  const query = `
        SELECT "CODPAIS", "CODESTADO", "CODCIUDAD", "DESCCIUDAD"
        FROM ${acselTable('"CIUDAD"')}
        WHERE "CODPAIS" = :codpais AND "CODESTADO" = :codestado
        ORDER BY "CODCIUDAD"
    `;
  return executeCatalogQuery(query, { codpais, codestado });
};

const getMunicipality = async ({ codpais, codestado, codciudad }) => {
  const query = `
        SELECT "CODPAIS", "CODESTADO", "CODCIUDAD", "CODMUNICIPIO", "DESCMUNICIPIO"
        FROM ${acselTable('"MUNICIPIO"')}
        WHERE "CODPAIS" = :codpais AND "CODESTADO" = :codestado AND "CODCIUDAD" = :codciudad
        ORDER BY "CODMUNICIPIO"
    `;
  return executeCatalogQuery(query, { codpais, codestado, codciudad });
};

const getLval = async ({ tipolval }) => {
  const query = `
        SELECT CODLVAL, TRIM(DESCRIP) AS DESCRIP, TRIM(DESCRIP) AS DESCLVAL, TIPOLVAL
        FROM ${acselTable("LVAL")}
        WHERE TRIM(TIPOLVAL) = :tipolval
        ORDER BY CODLVAL
    `;
  return executeCatalogQuery(query, { tipolval });
};

const getParent = async () => {
  const query = `
        SELECT CODLVAL, DESCRIP
        FROM ${acselTable('"LVAL"')}
        WHERE TIPOLVAL = 'PARENT'
          AND CODLVAL IN ('0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008')
        ORDER BY CODLVAL
    `;
  return executeCatalogQuery(query, {});
};

const getFuneralParent = async () => {
  const query = `
        SELECT DISTINCT lv.CODLVAL,
               TRIM(lv.DESCRIP) AS DESCRIP,
               MIN(pr.EDADINI) AS MIN_EDAD,
               MAX(pr.EDADFIN) AS MAX_EDAD,
               MAX(pr.MAXPARENT) AS MAX_PARENT
        FROM ${acselTable("PRIMA_COBERT_PROD")} pr
        JOIN ${acselTable("PLAN_PROD")} pp
          ON pp.CODPROD = pr.CODPROD
         AND pp.CODPLAN = pr.CODPLAN
         AND pp.REVPLAN = pr.REVPLAN
        JOIN ${acselTable('"LVAL"')} lv
          ON lv.TIPOLVAL = 'PARENT'
         AND lv.CODLVAL = pr.CODPARENT
        WHERE pr.CODPROD = '1010'
          AND pr.CODCOBERT = '1001'
          AND pp.STSPLAN = 'ACT'
          AND pp.FECFINVIG > SYSDATE
          AND pp.INDCOTIWEB = 'S'
          AND pp.INDTIPOPLAN = 'G'
        GROUP BY lv.CODLVAL, TRIM(lv.DESCRIP)
        ORDER BY lv.CODLVAL
    `;
  return executeCatalogQuery(query, {});
};

const getQuestions = async () => {
  const query = `
    SELECT
      coditem,
      NULL AS subcoditem,
      0 AS orden_tipo,
      'CATEGORIA' AS tipo,
      descripcion AS texto
    FROM ${acselTable("CONFIG_DECL_SALUD")}

    UNION ALL

    SELECT
      s.coditem,
      s.subcoditem,
      1 AS orden_tipo,
      'PREGUNTA' AS tipo,
      s.descripsubitem AS texto
    FROM ${acselTable("SUBCONFIG_DECL_SALUD")} s

    ORDER BY
      1 ASC,
      3 ASC,
      2 ASC NULLS FIRST
  `;
  return executeCatalogQuery(query, {});
};

const getEnfermedades = async () => {
  const query = `
    SELECT
      CODENFTIT,
      CODENFSTIT,
      TRIM(CODENFER) AS CODENFER,
      TRIM(DESCENFER) AS DESCENFER,
      STSENFER
    FROM ${acselTable("ENFERMEDAD")}
    WHERE STSENFER = 'ACT'
    ORDER BY DESCENFER ASC, CODENFER ASC
  `;
  return executeCatalogQuery(query, {});
};

const getBrands = async ({ anoveh } = {}) => {
  if (anoveh === undefined || anoveh === null || String(anoveh).trim() === '') {
    return { error: 'El parametro anoveh es requerido.', data: [] };
  }

  const query = `
    SELECT DISTINCT
           MV.CODMARCA,
           MV.DESCMARCA,
           CAV.ANOVEH
      FROM ${acselTable('"MARCA_VEH"')} MV
      JOIN ${acselTable('"COSTO_ANO_VEH"')} CAV
        ON MV.CODMARCA = CAV.CODMARCA
     WHERE CAV.ANOVEH = :anoveh
     ORDER BY 1, 2, 3
  `;

  return executeCatalogQuery(query, { anoveh: Number(anoveh) });
};

const getModels = async ({ codmarca, anoveh } = {}) => {
  if (!codmarca || anoveh === undefined || anoveh === null || String(anoveh).trim() === '') {
    return { error: 'Los parametros codmarca y anoveh son requeridos.', data: [] };
  }

  const query = `
    SELECT DISTINCT
           MV.CODMARCA,
           MV.CODMODELO,
           MV.DESCMODELO,
           CAV.ANOVEH
      FROM ${acselTable('"MODELO_VEH"')} MV
      JOIN ${acselTable('"COSTO_ANO_VEH"')} CAV
        ON MV.CODMARCA  = CAV.CODMARCA
       AND MV.CODMODELO = CAV.CODMODELO
     WHERE MV.CODMARCA = :codmarca
       AND CAV.ANOVEH  = :anoveh
     ORDER BY 1, 2, 3, 4
  `;

  return executeCatalogQuery(query, {
    codmarca: String(codmarca).trim(),
    anoveh: Number(anoveh),
  });
};

const getVersions = async ({ codmarca, codmodelo, anoveh } = {}) => {
  if (
    !codmarca ||
    !codmodelo ||
    anoveh === undefined ||
    anoveh === null ||
    String(anoveh).trim() === ''
  ) {
    return {
      error: 'Los parametros codmarca, codmodelo y anoveh son requeridos.',
      data: [],
    };
  }

  const query = `
    SELECT DISTINCT
           MV.CODMARCA,
           MV.CODMODELO,
           MV.CODVERSION,
           MV.DESCVERSION
           || ' - '
           || MV.DESCMOTOR
           || ' - '
           || DECODE(MV.DESCTRANSMISION, 'A', 'Automático', 'Sincrónico') AS DESCVERSION,
           CAV.ANOVEH
      FROM ${acselTable('"MOD_VEH_VER"')} MV
      JOIN ${acselTable('"COSTO_ANO_VEH"')} CAV
        ON MV.CODMARCA   = CAV.CODMARCA
       AND MV.CODMODELO  = CAV.CODMODELO
       AND MV.CODVERSION = CAV.CODVERSION
     WHERE MV.CODMARCA  = :codmarca
       AND MV.CODMODELO = :codmodelo
       AND CAV.ANOVEH   = :anoveh
       -- Se excluyen motos y autobuses
       -- AND MV.CLASEVEH NOT IN ('000020')
     ORDER BY 1, 2, 3, 4, 5
  `;

  return executeCatalogQuery(query, {
    codmarca: String(codmarca).trim(),
    codmodelo: String(codmodelo).trim(),
    anoveh: Number(anoveh),
  });
};

export default {
  getCountry,
  getState,
  getCity,
  getMunicipality,
  getLval,
  getParent,
  getFuneralParent,
  getQuestions,
  getEnfermedades,
  getBrands,
  getModels,
  getVersions
};
