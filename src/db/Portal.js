import {
  getAcselConnection,
  acselTable,
  getPortalConnection,
  portalTable,
} from "../config/database.js";
import oracledb from "oracledb";
import { logger, serializeError } from "../utils/logger.js";

/**
 * Consulta y extrae los roles asociados a una cédula en Acsel invocando la función PL/SQL
 * webportal.pr_portal.fn_devuelve_rol(p_tipoid, p_numid, p_dvid) que retorna un SYS_REFCURSOR.
 *
 * @param {Object} params
 * @param {string} params.tipoid - Tipo de documento ('V', 'E', 'J', 'G', etc.)
 * @param {string|number} params.numid - Número de cédula/identificación sin formato
 * @param {string|number} params.dvid - Dígito verificador (por defecto '0')
 * @returns {Promise<Array<string>>} Lista normalizada de nombres de rol (ej: ['ASEGURADO', 'INTERMEDIARIO'])
 */
const getRolesByCedula = async ({ tipoid = "V", numid, dvid = "0" }) => {
  let connection;
  let connectionPortal;
  const cleanTipoid = String(tipoid || "V")
    .trim()
    .toUpperCase();
  const cleanNumId = String(numid || "").trim();
  const cleanDvid = String(dvid ?? "0").trim();

  logger.info(
    `[DB fn_devuelve_rol] ---> ENTRADA: tipoid='${cleanTipoid}', numid='${cleanNumId}', dvid='${cleanDvid}'`,
  );

  try {
    if (!cleanNumId) {
      logger.warn(
        "[DB fn_devuelve_rol] numid vacío, retornando ['ASEGURADO'] por defecto",
      );
      return ["ASEGURADO"];
    }

    logger.info(
      "[DB fn_devuelve_rol] 1. Obteniendo conexión de Acsel (JALEN)...",
    );
    connection = await getAcselConnection();
    connectionPortal = await getPortalConnection();
    logger.info("[DB fn_devuelve_rol] 2. Conexión de Acsel establecida.");

    // Invocar la función PL/SQL que retorna SYS_REFCURSOR
    const sql = `
      BEGIN
        :cursor := webportal.pr_portal.fn_devuelve_rol(:tipoid, :numid, :dvid);
      END;
    `;

    const binds = {
      tipoid: cleanTipoid,
      numid: cleanNumId,
      dvid: cleanDvid,
      cursor: { type: oracledb.CURSOR, dir: oracledb.BIND_OUT },
    };

    logger.info("[DB fn_devuelve_rol] 3. Ejecutando PL/SQL con binds:", {
      tipoid: binds.tipoid,
      numid: binds.numid,
      dvid: binds.dvid,
    });

    const result = await connection.execute(sql, binds);
    const cursor = result.outBinds?.cursor;

    logger.info(
      "[DB fn_devuelve_rol] 4. Ejecución completada. ¿Cursor recibido?:",
      !!cursor,
    );

    const rawRows = [];
    if (cursor) {
      let row;
      let count = 0;
      while ((row = await cursor.getRow())) {
        count++;
        rawRows.push(row);
        logger.info(
          `[DB fn_devuelve_rol] Fila ${count} del cursor:`,
          JSON.stringify(row),
        );
        if (count > 500) {
          logger.warn(
            "[DB fn_devuelve_rol] Límite de seguridad alcanzado al leer cursor de roles (500)",
          );
          break;
        }
      }
      logger.info(
        `[DB fn_devuelve_rol] 5. Total filas leídas del cursor: ${count}`,
      );
      try {
        await cursor.close();
      } catch (closeCursorErr) {
        logger.error(
          "[DB fn_devuelve_rol] Error al cerrar cursor de roles:",
          closeCursorErr,
        );
      }
    } else {
      logger.warn(
        "[DB fn_devuelve_rol] El outBind cursor es nulo o indefinido.",
      );
    }

    // Extraer y normalizar los nombres de rol de las filas del cursor
    // Maneja tanto arreglos por posición como objetos con llaves diversas (ROL, COD_ROL, DESCRIPCION, etc.)
    const rolesSet = new Set();
    for (const r of rawRows) {
      if (typeof r === "string" && r.trim()) {
        rolesSet.add(r.trim().toUpperCase());
      } else if (r && typeof r === "object") {
        const val =
          r.ROL ||
          r.COD_ROL ||
          r.DESCRIPCION ||
          r.DESC_ROL ||
          r.TIPOCLI ||
          r.NOMBRE ||
          Object.values(r)[0];
        if (val && typeof val === "string" && val.trim()) {
          rolesSet.add(val.trim().toUpperCase());
        }
      }
    }

    // Si el set está vacío, asigna al menos el rol base ASEGURADO
    if (rolesSet.size === 0) {
      logger.info(
        "[DB fn_devuelve_rol] Sin roles devueltos en cursor, asignando ['ASEGURADO']",
      );
      rolesSet.add("ASEGURADO");
    }

    // =========================================================================
    // BUSCAR EN LA TABLA ROLES DE WEBPORTAL PARA OBTENER EL CODROL Y EL NOMBRE OFICIAL
    // =========================================================================
    const rolesTable = portalTable("ROLES");
    const roleNamesArray = Array.from(rolesSet);

    const placeholders = roleNamesArray
      .map((_, index) => `:rName${index}`)
      .join(", ");
    const roleBinds = {};
    roleNamesArray.forEach((name, index) => {
      roleBinds[`rName${index}`] = name;
    });

    const rolesQuery = `
      SELECT codrol, nombre 
      FROM ${rolesTable} 
      WHERE UPPER(nombre) IN (${placeholders})
        AND stsrol = 'ACT' -- O el estatus que maneje tu tabla de roles si aplica
    `;

    const rolesResult = await connectionPortal.execute(rolesQuery, roleBinds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const dbRoles = rolesResult.rows || [];

    // Mapear los resultados obtenidos de la BD con codrol y nombre
    const finalRoles = dbRoles.map((row) => ({
      codrol: Number(row.CODROL),
      nombre: String(row.NOMBRE).trim().toUpperCase(),
    }));

    logger.info(`[DB fn_devuelve_rol] <--- SALIDA FINAL ROLES:`, finalRoles);
    return finalRoles;
  } catch (error) {
    logger.error("[DB fn_devuelve_rol] ❌ ERROR en ejecución:", error);
    // Fallback de contingencia: no interrumpir el login si la función falla o no encuentra pólizas
    return ["ASEGURADO"];
  } finally {
    if (connection) {
      try {
        await connection.close();
        logger.info(
          "[DB fn_devuelve_rol] Conexión de Acsel cerrada correctamente.",
        );
      } catch (closeErr) {
        logger.error(
          "[DB fn_devuelve_rol] Error al cerrar conexión de Acsel:",
          closeErr,
        );
      }
    }
  }
};

const getOwner = async (data) => {
  let connection;

  try {
    connection = await getAcselConnection();

    let { tipoid, numid, dvid } = data;

    if (dvid == null || dvid === "" || dvid === undefined) {
      dvid = 0;
    }

    const clienteTbl = acselTable("CLIENTE");
    const terceroTbl = acselTable("TERCERO");
    const paisTbl = acselTable("PAIS");
    const estadoTbl = acselTable("ESTADO");
    const ciudadTbl = acselTable("CIUDAD");
    const municipioTbl = acselTable("MUNICIPIO");
    const zonaPostalTbl = acselTable("ZONA_POSTAL");

    const query = `
            SELECT
                c.NUMID, c.SEXO, c.FECNAC, c.TIPOID, c.CODCLI, c.TIPOCLI, c.EDOCIVIL,
                t.NOMTER, t.APETER, t.DIREC, t.TELEF1, t.TELEF2, t.EMAIL,
                t.CODPAIS, p.DESCPAIS,
                t.CODESTADO, e.DESCESTADO,
                t.CODCIUDAD, ci.DESCCIUDAD,
                t.CODMUNICIPIO, m.DESCMUNICIPIO,
                t.INDNACIONAL, t.ZIP, zp.DESCZONAPOSTAL,
                t.INDACTCORREO, t.INDACTTLF, t.FECMODCORREO, t.FECMODTLF
            FROM
                ${clienteTbl} c
            JOIN
                ${terceroTbl} t ON t.TIPOID = c.TIPOID AND t.NUMID = c.NUMID AND t.DVID = c.DVID
            LEFT JOIN
                ${paisTbl} p ON p.CODPAIS = t.CODPAIS
            LEFT JOIN
                ${estadoTbl} e ON e.CODESTADO = t.CODESTADO
            LEFT JOIN
                ${ciudadTbl} ci ON ci.CODPAIS = t.CODPAIS AND ci.CODESTADO = t.CODESTADO AND ci.CODCIUDAD = t.CODCIUDAD
            LEFT JOIN
                ${municipioTbl} m ON m.CODPAIS = t.CODPAIS AND m.CODESTADO = t.CODESTADO AND m.CODCIUDAD = t.CODCIUDAD AND m.CODMUNICIPIO = t.CODMUNICIPIO
            LEFT JOIN
                ${zonaPostalTbl} zp ON zp.ZONAPOSTAL = t.ZIP
            WHERE
                c.TIPOID = :tipoid AND c.NUMID = :numid AND c.DVID = :dvid
        `;

    const result = await connection.execute(
      query,
      { tipoid, numid, dvid },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    const owner = result.rows[0] || null;

    if (!owner) {
      return { status: false, data: null, message: "Titular no encontrado" };
    }

    return {
      status: true,
      data: owner,
      message: "Titular encontrado exitosamente.",
    };
  } catch (error) {
    logger.error("Error al obtener titular de Acsel:", error);
    return {
      status: false,
      error: "Error en la base de datos al consultar titular",
      rawError: error,
      message: "Error al obtener titular",
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar la conexión a Oracle en getOwner:",
          closeErr,
        );
      }
    }
  }
};

const getFullRate = async (data) => {
  let connection;

  try {
    connection = await getAcselConnection();

    let { familiares } = data; // Recibe la cadena formateada desde el service: '0001:25,0007:50'

    // ==========================================
    // 1. PRIMER CURSOR: OBTENER_TARIFA_COMPLETA
    // ==========================================
    const resultCompleta = await connection.execute(
      `BEGIN
         :cursor := WEBPORTAL.PR_PORTAL.OBTENER_TARIFA_COMPLETA(:familiares);
       END;`,
      {
        familiares: { val: familiares, type: oracledb.STRING },
        cursor: { type: oracledb.CURSOR, dir: oracledb.BIND_OUT },
      },
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      },
    );

    const resultSetCompleta = resultCompleta.outBinds.cursor;
    // getRows() permite traer todas las filas de golpe de forma más eficiente (puedes pasarle un límite si son muchas, ej: getRows(100))
    const rowsCompleta = await resultSetCompleta.getRows();
    await resultSetCompleta.close();

    // ==========================================
    // 2. SEGUNDO CURSOR: OBTENER_TARIFA_INDIVIDUAL
    // ==========================================
    const resultIndividual = await connection.execute(
      `BEGIN
         :cursor := WEBPORTAL.PR_PORTAL.OBTENER_TARIFA_INDIVIDUAL(:familiares);
       END;`,
      {
        familiares: { val: familiares, type: oracledb.STRING },
        cursor: { type: oracledb.CURSOR, dir: oracledb.BIND_OUT },
      },
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      },
    );

    const resultSetIndividual = resultIndividual.outBinds.cursor;
    const rowsIndividual = await resultSetIndividual.getRows();
    await resultSetIndividual.close();

    // ==========================================
    // VALIDACIONES Y RETORNO
    // ==========================================
    const hasDataCompleta = rowsCompleta && rowsCompleta.length > 0;
    const hasDataIndividual = rowsIndividual && rowsIndividual.length > 0;

    if (!hasDataCompleta && !hasDataIndividual) {
      return {
        status: false,
        data: { completa: [], individual: [] },
        message: "No se encontraron tarifas disponibles.",
      };
    }

    return {
      status: true,
      data: {
        completa: rowsCompleta,
        individual: rowsIndividual,
      },
      message: "Tarifas obtenidas exitosamente.",
    };
  } catch (error) {
    logger.error(
      "Error al obtener tarifas completas e individuales",
      "PortalDB.getFullRate",
      {
        error: serializeError(error),
      },
    );
    return {
      status: false,
      error: "Error en la base de datos al consultar tarifas",
      message: "Error al obtener tarifas",
      rawError: error,
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar la conexión a Oracle en getFullRate:",
          closeErr,
        );
      }
    }
  }
};

const getFuneralRate = async ({ indTipoPlan, familiares }) => {
  let connection;

  try {
    connection = await getAcselConnection();

    const query = `
      WITH fam AS (
        SELECT ROWNUM AS ID_FAMILIAR,
               REGEXP_SUBSTR(item, '[^:]+', 1, 1) AS COD_PARENT,
               TO_DATE(REGEXP_SUBSTR(item, '[^:]+', 1, 2), 'YYYY-MM-DD') AS FEC_NAC
        FROM (
          SELECT REGEXP_SUBSTR(:familiares, '[^,]+', 1, LEVEL) AS item
          FROM DUAL
          CONNECT BY REGEXP_SUBSTR(:familiares, '[^,]+', 1, LEVEL) IS NOT NULL
        )
      )
      SELECT pp.CODPLAN,
             pp.REVPLAN,
             pp.INDTIPOPLAN,
             NVL(pp.DESCPLANPROD, 'Plan Funerario') AS DESCPLAN,
             cp.CODCOBERT,
             NVL(cr.DESCCOBERT, 'GASTOS FUNERARIOS') AS DESCCOBERT,
             NVL(cp.MTODEDMIN, 0) AS DEDUCIBLE,
             f.ID_FAMILIAR,
             f.COD_PARENT AS CODPARENT,
             PR.CALC_EDAD(SYSDATE, f.FEC_NAC, NVL(rpp.INDEDADACT, 'N')) AS EDADFAMILIAR,
             pr.PRIMACOBERT,
             pr.SUMAASEG,
             pr.EDADINI,
             pr.EDADFIN,
             pr.MAXPARENT
      FROM ${acselTable("PLAN_PROD")} pp
      JOIN ${acselTable("COBERT_PLAN_PROD")} cp
        ON cp.CODPROD = pp.CODPROD
       AND cp.CODPLAN = pp.CODPLAN
       AND cp.REVPLAN = pp.REVPLAN
      LEFT JOIN ${acselTable("COBERT_RAMO")} cr
        ON cr.CODRAMO = cp.CODRAMOPLAN
       AND cr.CODCOBERT = cp.CODCOBERT
      LEFT JOIN ${acselTable("RAMO_PLAN_PROD")} rpp
        ON rpp.CODPROD = pp.CODPROD
       AND rpp.CODPLAN = pp.CODPLAN
       AND rpp.REVPLAN = pp.REVPLAN
       AND rpp.CODRAMOPLAN = cp.CODRAMOPLAN
      CROSS JOIN fam f
      LEFT JOIN ${acselTable("PRIMA_COBERT_PROD")} pr
        ON pr.CODPROD = pp.CODPROD
       AND pr.CODPLAN = pp.CODPLAN
       AND pr.REVPLAN = pp.REVPLAN
       AND pr.CODRAMOPLAN = cp.CODRAMOPLAN
       AND pr.CODCOBERT = cp.CODCOBERT
       AND pr.CODPARENT = f.COD_PARENT
       AND PR.CALC_EDAD(SYSDATE, f.FEC_NAC, NVL(rpp.INDEDADACT, 'N')) BETWEEN pr.EDADINI AND pr.EDADFIN
      WHERE pp.CODPROD = '1010'
        AND pp.STSPLAN = 'ACT'
        AND pp.FECFINVIG > SYSDATE
        AND pp.INDCOTIWEB = 'S'
        AND pp.INDTIPOPLAN = :indTipoPlan
        AND cp.INDCOBERTOBLIG = 'S'
        AND cp.STSCOBERT = 'ACT'
      ORDER BY pp.CODPLAN, pp.REVPLAN, cp.CODCOBERT, f.ID_FAMILIAR
    `;

    const result = await connection.execute(
      query,
      { indTipoPlan, familiares },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    return {
      status: true,
      data: result.rows || [],
      message: "Tarifas funerarias obtenidas exitosamente.",
    };
  } catch (error) {
    logger.error(
      "Error al obtener tarifas funerarias",
      "PortalDB.getFuneralRate",
      {
        error: serializeError(error),
      },
    );
    return {
      status: false,
      error: "Error en la base de datos al consultar tarifas funerarias",
      rawError: error,
      message: "Error al obtener tarifas funerarias",
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar la conexión a Oracle en getFuneralRate:",
          closeErr,
        );
      }
    }
  }
};

const saveQuoteInTables = async (
  data,
  { detailTable, asegTable, cobTable, logLabel = "SAVEQUOTE" },
) => {
  if (!data) {
    return {
      status: false,
      message: "EL PAYLOAD DE LA COTIZACIÓN ESTÁ VACÍO.",
    };
  }

  const planData = data.funPlan || data.hcmPlan;
  const { codProd, prima, asegurados, coberturas } = data;

  const nombreAseg = data.nombreAseg
    ? String(data.nombreAseg).toUpperCase()
    : "";
  const codUsuCrea = data.codUsuCrea
    ? String(data.codUsuCrea).toUpperCase()
    : "PORTALASEG";

  if (!codProd) {
    return {
      status: false,
      message: "EL CÓDIGO DE PRODUCTO (CODPROD) ES OBLIGATORIO.",
    };
  }
  if (!nombreAseg || nombreAseg.trim() === "") {
    return {
      status: false,
      message: "EL NOMBRE DEL ASEGURADO TITULAR ES OBLIGATORIO.",
    };
  }
  if (prima === undefined || prima === null || isNaN(prima)) {
    return {
      status: false,
      message: "LA PRIMA TOTAL DE LA COTIZACIÓN ES INVÁLIDA O REQUERIDA.",
    };
  }

  if (!planData || !planData.codPlan) {
    return {
      status: false,
      message: "LOS DATOS DEL PLAN (CODPLAN) SON OBLIGATORIOS.",
    };
  }

  if (!Array.isArray(asegurados) || asegurados.length === 0) {
    return {
      status: false,
      message: "DEBE INCLUIR AL MENOS UN ASEGURADO EN LA COTIZACIÓN.",
    };
  }

  const listaCoberturas =
    Array.isArray(coberturasPorParentesco) && coberturasPorParentesco.length > 0
      ? coberturasPorParentesco
      : coberturas;

  if (!Array.isArray(listaCoberturas) || listaCoberturas.length === 0) {
    return {
      status: false,
      message: "LA COTIZACIÓN DEBE CONTENER EL DESGLOSE DE COBERTURAS.",
    };
  }

  let connection;

  try {
    connection = await getPortalConnection();

    // 2. INSERTAR CABECERA EN WEBPORTAL.COTIZACIONES
    const insertCotizacionQuery = `
      INSERT INTO ${portalTable("COTIZACIONES")} (
        CODCOTI_REF, CODPROD, NOMBRE_ASEG, TELEFONO, EMAIL, 
        PRIMA, SUMA_ASEG, CODINTER, CODOFIEMI, STSCOT, FECHACREA, CODUSUCREA
      ) VALUES (
        'TEMP_REF', :codProd, :nombreAseg, :telefono, :email, 
        :prima, :sumaAseg, :codInter, :codOfiEmi, 'VAL', SYSTIMESTAMP, :codUsuCrea
      ) RETURNING CODCOTI INTO :codcoti
    `;

    const bindVarsCotizacion = {
      codProd,
      nombreAseg,
      telefono: data.telefono || null,
      email: data.email || null,
      prima,
      sumaAseg: data.sumaAseg || null,
      codInter: data.codInter || "000001",
      codOfiEmi: data.codOfiEmi || "100101",
      codUsuCrea,
      codcoti: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
    };

    const cotizacionRes = await connection.execute(
      insertCotizacionQuery,
      bindVarsCotizacion,
    );
    const codCoti = cotizacionRes.outBinds.codcoti[0];

    // 3. ACTUALIZAR EL CODCOTI_REF COMBINANDO EL CODPROD + EL CODCOTI RECIÉN GENERADO
    const codCotiRef = `${codProd}-${codCoti}`;
    const updateRefQuery = `
      UPDATE ${portalTable("COTIZACIONES")}
      SET CODCOTI_REF = :codCotiRef 
      WHERE CODCOTI = :codCoti
    `;
    await connection.execute(updateRefQuery, { codCotiRef, codCoti });

    // 4. INSERTAR DETALLE DEL PLAN EN LA TABLA DEL PRODUCTO
    const insertPlanQuery = `
      INSERT INTO ${detailTable} (
        CODCOTI, CODPROD, CODPLAN, REVPLAN, NOMBREPLAN, 
        PRIMA, SUMA_ASEG, DEDUCIBLE, FECHACREA, CODUSUCREA
      ) VALUES (
        :codCoti, :codProd, :codPlan, :revPlan, :nombrePlan, 
        :prima, :sumaAseg, :deducible, SYSTIMESTAMP, :codUsuCrea
      )
    `;
    await connection.execute(insertPlanQuery, {
      codCoti,
      codProd: planData.codProd || codProd,
      codPlan: planData.codPlan,
      revPlan: planData.revPlan || planData.revplan || "01",
      nombrePlan: planData.nombrePlan
        ? String(planData.nombrePlan).toUpperCase()
        : null,
      prima: planData.prima,
      sumaAseg: planData.sumaAseg,
      deducible: planData.deducible !== undefined ? planData.deducible : null,
      codUsuCrea,
    });

    // 5. INSERTAR ASEGURADOS / FAMILIARES MÚLTIPLES (Usando FECNAC)
    const insertAsegQuery = `
      INSERT INTO ${asegTable} (
        CODCOTI, CODPARENT, FECNAC, PRIMA, FECHACREA, CODUSUCREA
      ) VALUES (
        :codCoti, :codParent, TO_DATE(:fecnac, 'YYYY-MM-DD'), :prima, SYSTIMESTAMP, :codUsuCrea
      )
    `;

    for (const fam of asegurados) {
      const rawFec = fam.fecnac || fam.fechanac;
      const fecnac = rawFec
        ? String(rawFec).slice(0, 10)
        : `${new Date().getFullYear() - Number(fam.edad || 0)}-01-01`;

      await connection.execute(insertAsegQuery, {
        codCoti,
        codParent: fam.codParent,
        fecnac,
        prima: fam.prima !== undefined ? fam.prima : 0,
        codUsuCrea,
      });
    }

    // 6. INSERTAR COBERTURAS SEPARADAS POR PARENTESCO / NROASE EN WEBPORTAL.COTIZACION_HCM_COB
    const planCod = hcmPlan.codPlan;
    const planRev = hcmPlan.revPlan || hcmPlan.revplan || null;

    const coberturasDelPlan = listaCoberturas.filter((cob) => {
      const matchPlan = !cob.codPlan || String(cob.codPlan) === String(planCod);
      const matchRev =
        !cob.revPlan || !planRev || String(cob.revPlan) === String(planRev);
      return matchPlan && matchRev;
    });

    const insertCobQuery = `
      INSERT INTO ${cobTable} (
        CODCOTI, CODCOBERT, DESCCOBERT, SUMAASEG_COB, DEDUCIBLE, PRIMA_COB, FECHACREA, CODUSUCREA
      ) VALUES (
        :codCoti, :codCobert, :codParent, :nroAse, :descCobert, :sumaAsegCob, :deducible, :primaCob, SYSTIMESTAMP, :codUsuCrea
      )
    `;

    for (const cob of coberturasDelPlan) {
      const nroAseVal =
        cob.nroAse !== undefined && cob.nroAse !== null
          ? Number(cob.nroAse)
          : cob.nroase !== undefined && cob.nroase !== null
            ? Number(cob.nroase)
            : null;

      await connection.execute(insertCobQuery, {
        codCoti,
        codCobert: cob.codCobert ?? cob.cod,
        codParent: cob.codParent ?? cob.codparent ?? null,
        nroAse: nroAseVal,
        descCobert: (cob.descCobert ?? cob.desc)
          ? String(cob.descCobert ?? cob.desc).toUpperCase()
          : null,
        sumaAsegCob:
          cob.sumaAsegCob !== undefined && cob.sumaAsegCob !== null
            ? Number(cob.sumaAsegCob)
            : cob.sumaAseg !== undefined && cob.sumaAseg !== null
              ? Number(cob.sumaAseg)
              : 0,
        deducible:
          cob.deducible !== undefined && cob.deducible !== null
            ? Number(cob.deducible)
            : 0,
        primaCob:
          cob.primaCob !== undefined && cob.primaCob !== null
            ? Number(cob.primaCob)
            : cob.prima !== undefined && cob.prima !== null
              ? Number(cob.prima)
              : 0,
        codUsuCrea,
      });
    }

    // COMMIT DE TODA LA TRANSACCIÓN ATÓMICA
    await connection.commit();

    return {
      status: true,
      data: {
        codCoti,
        codCotiRef,
      },
      message: "COTIZACIÓN GUARDADA EXITOSAMENTE EN EL ESQUEMA WEBPORTAL.",
    };
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rbErr) {
        logger.error(`ERROR AL REALIZAR ROLLBACK EN ${logLabel}:`, rbErr);
      }
    }
    logger.error("ERROR AL GUARDAR LA COTIZACIÓN EN ORACLE:", error);
    return {
      status: false,
      error: "ERROR EN LA BASE DE DATOS AL REGISTRAR LA COTIZACIÓN",
      rawError: error,
      message: error.message || "ERROR AL PROCESAR LA COTIZACIÓN",
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          `ERROR AL CERRAR LA CONEXIÓN A ORACLE EN ${logLabel}:`,
          closeErr,
        );
      }
    }
  }
};

export const saveQuote = async (data) => {
  return saveQuoteInTables(data, {
    detailTable: portalTable("COTIZACION_HCM"),
    asegTable: portalTable("COTIZACION_HCM_ASEG"),
    cobTable: portalTable("COTIZACION_HCM_COB"),
    logLabel: "SAVEQUOTE",
  });
};

export const saveFuneralQuote = async (data) => {
  if (!data) {
    return {
      status: false,
      message: "EL PAYLOAD DE LA COTIZACIÓN ESTÁ VACÍO.",
    };
  }
  return saveQuoteInTables(
    { ...data, codProd: "1010" },
    {
      detailTable: portalTable("COTIZACION_FUN"),
      asegTable: portalTable("COTIZACION_FUN_ASEG"),
      cobTable: portalTable("COTIZACION_FUN_COB"),
      logLabel: "SAVEFUNERALQUOTE",
    },
  );
};

const getQuoteFromTables = async ({
  codCoti,
  codProdFilter = null,
  detailTable,
  asegTable,
  cobTable,
  includeFunPlanAlias = false,
}) => {
  if (!codCoti || isNaN(Number(codCoti))) {
    const error = new Error(
      "El código de cotización (codCoti) es requerido y debe ser numérico.",
    );
    error.statusCode = 400;
    error.isOperational = true;
    throw error;
  }

  let connection;

  try {
    connection = await getPortalConnection();

    const prodCondition = codProdFilter ? " AND CODPROD = :codProdFilter" : "";
    const queryCotizacion = `
            SELECT CODCOTI, CODCOTI_REF, CODPROD, NOMBRE_ASEG, TELEFONO, EMAIL, PRIMA, SUMA_ASEG
            FROM ${portalTable("COTIZACIONES")}
            WHERE CODCOTI = :codCoti${prodCondition}
        `;
    const cotiBinds = codProdFilter
      ? { codCoti: Number(codCoti), codProdFilter }
      : { codCoti: Number(codCoti) };
    const cotiRes = await connection.execute(
      queryCotizacion,
      cotiBinds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    if (!cotiRes.rows || cotiRes.rows.length === 0) {
      return {
        found: false,
        data: null,
        message:
          "No se encontró la cotización especificada para el proceso de emisión.",
      };
    }

    const coti = cotiRes.rows[0];

    const queryPlan = `
            SELECT CODPROD, CODPLAN, REVPLAN, NOMBREPLAN, PRIMA, SUMA_ASEG, DEDUCIBLE
            FROM ${detailTable}
            WHERE CODCOTI = :codCoti
        `;
    const planRes = await connection.execute(
      queryPlan,
      { codCoti: Number(codCoti) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const planRow = planRes.rows[0] || {};

    const queryAseg = `
            SELECT CODASEG, CODPARENT, FECNAC, PRIMA
            FROM ${asegTable}
            WHERE CODCOTI = :codCoti
        `;
    const asegRes = await connection.execute(
      queryAseg,
      { codCoti: Number(codCoti) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const aseguradosRows = asegRes.rows || [];

    const formatearFechaYMD = (fechaNac) => {
      if (!fechaNac) return "";
      const d = new Date(fechaNac);
      if (isNaN(d.getTime())) return "";
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    };

    let connectionAcsel;
    const aseguradosMapeados = [];

    try {
      connectionAcsel = await getAcselConnection();

      for (const fam of aseguradosRows) {
        let descParentDesc = fam.CODPARENT === "0001" ? "TITULAR" : "FAMILIAR";

        if (fam.CODPARENT) {
          const queryAcsel = `
                        SELECT DESCRIP 
                        FROM ${acselTable('"LVAL"')} 
                        WHERE TIPOLVAL = 'PARENT' 
                          AND CODLVAL = :codParent
                    `;
          const acselRes = await connectionAcsel.execute(
            queryAcsel,
            { codParent: fam.CODPARENT },
            { outFormat: oracledb.OUT_FORMAT_OBJECT },
          );

          if (acselRes.rows && acselRes.rows.length > 0) {
            descParentDesc = acselRes.rows[0].DESCRIP;
          }
        }

        const fechaNacStr = formatearFechaYMD(fam.FECNAC);

        aseguradosMapeados.push({
          codAseg: fam.CODASEG,
          codParent: fam.CODPARENT,
          descParent: descParentDesc,
          fecnac: fechaNacStr,
          prima: Number(fam.PRIMA || 0),
        });
      }
    } catch (acselErr) {
      aseguradosRows.forEach((fam, index) => {
        const fechaNacStr = formatearFechaYMD(fam.FECNAC);

        aseguradosMapeados.push({
          codAseg: fam.CODASEG,
          codParent: fam.CODPARENT,
          descParent: index === 0 ? "TITULAR" : "FAMILIAR",
          fecnac: fechaNacStr,
          prima: Number(fam.PRIMA || 0),
        });
      });
    } finally {
      if (connectionAcsel) {
        try {
          await connectionAcsel.close();
        } catch (closeErr) {}
      }
    }

    const queryCob = `
            SELECT CODCOBERT, CODPARENT, NROASE, DESCCOBERT, SUMAASEG_COB, DEDUCIBLE, PRIMA_COB
            FROM WEBPORTAL.COTIZACION_HCM_COB
            WHERE CODCOTI = :codCoti
            ORDER BY NROASE NULLS LAST, CODCOBERT
        `;
    const cobRes = await connection.execute(
      queryCob,
      { codCoti: Number(codCoti) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    const mappedPlan = {
      codProd: planRow.CODPROD || coti.CODPROD,
      codPlan: planRow.CODPLAN,
      revplan: planRow.REVPLAN,
      nombrePlan: planRow.NOMBREPLAN,
      prima: Number(planRow.PRIMA || coti.PRIMA || 0),
      sumaAseg: Number(planRow.SUMA_ASEG || coti.SUMA_ASEG || 0),
      deducible: Number(planRow.DEDUCIBLE || 0),
    };

    const quoteData = {
      codCoti: Number(coti.CODCOTI),
      codCotiRef: coti.CODCOTI_REF,
      codProd: coti.CODPROD,
      nombreAseg: coti.NOMBRE_ASEG,
      telefono: coti.TELEFONO,
      email: coti.EMAIL,
      prima: Number(coti.PRIMA || 0),
      sumaAseg: Number(coti.SUMA_ASEG || 0),

      ...(includeFunPlanAlias ? { funPlan: mappedPlan } : {}),
      hcmPlan: mappedPlan,

      asegurados: aseguradosMapeados.map((fam) => ({
        codAseg: fam.codAseg,
        codParent: fam.codParent,
        descParent: fam.descParent,
        fecnac: fam.fecnac,
        prima: fam.prima,
      })),

      coberturas: (cobRes.rows || []).map((cob) => ({
        codCobert: cob.CODCOBERT,
        codParent: cob.CODPARENT || null,
        nroAse: cob.NROASE !== undefined && cob.NROASE !== null ? Number(cob.NROASE) : null,
        descCobert: cob.DESCCOBERT,
        sumaAsegCob: Number(cob.SUMAASEG_COB || 0),
        deducible: Number(cob.DEDUCIBLE || 0),
        primaCob: Number(cob.PRIMA_COB || 0),
      })),
    };

    return {
      found: true,
      data: quoteData,
      message: "COTIZACIÓN RECUPERADA EXITOSAMENTE PARA EMISIÓN.",
    };
  } catch (error) {
    const err = new Error(
      "ERROR EN LA BASE DE DATOS AL CONSULTAR LA COTIZACIÓN",
    );
    err.statusCode = 500;
    err.isOperational = true;
    throw err;
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {}
    }
  }
};

const emitPolicy = async (payload) => {
  const query = `
    BEGIN
      webportal.pr_portal.emitir(
        :p_json,
        :nidepol,
        :nnumfinanc
      );
    END;
  `;

  let connection;
  try {
    connection = await getAcselConnection();

    const jsonPayload = typeof payload === "string" ? payload : JSON.stringify(payload);

    const binds = {
      p_json: {
        type: oracledb.CLOB,
        dir: oracledb.BIND_IN,
        val: jsonPayload,
      },
      nidepol: {
        type: oracledb.NUMBER,
        dir: oracledb.BIND_INOUT,
        val: null,
      },
      nnumfinanc: {
        type: oracledb.NUMBER,
        dir: oracledb.BIND_INOUT,
        val: null,
      },
    };

    const result = await connection.execute(query, binds, {
      autoCommit: true,
    });

    const idepol = result.outBinds?.nidepol ?? null;
    const numfinanc = result.outBinds?.nnumfinanc ?? null;

    let numpol = null;
    if (idepol) {
      const polRes = await connection.execute(
        `SELECT NUMPOL FROM ${acselTable('"POLIZA"')} WHERE IDEPOL = :idepol`,
        { idepol: Number(idepol) },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      if (polRes.rows && polRes.rows.length > 0) {
        numpol = polRes.rows[0].NUMPOL ?? null;
      }
    }

    return {
      data: {
        idepol: idepol !== null ? Number(idepol) : null,
        numfinanc: numfinanc !== null ? Number(numfinanc) : null,
        numpol,
      },
    };
  } catch (error) {
    console.error("Error al emitir póliza en Acsel (emitPolicy):", error);
    return {
      error: "ERROR EN LA BASE DE DATOS AL EMITIR LA PÓLIZA",
      rawError: error,
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (err) {
        console.error("Error al cerrar conexión de emisión:", err);
      }
    }
  }
};

const getQuoteById = async ({ codCoti }) => {
  return getQuoteFromTables({
    codCoti,
    detailTable: portalTable("COTIZACION_HCM"),
    asegTable: portalTable("COTIZACION_HCM_ASEG"),
    cobTable: portalTable("COTIZACION_HCM_COB"),
  });
};

const getFuneralQuoteById = async ({ codCoti }) => {
  return getQuoteFromTables({
    codCoti,
    codProdFilter: "1010",
    detailTable: portalTable("COTIZACION_FUN"),
    asegTable: portalTable("COTIZACION_FUN_ASEG"),
    cobTable: portalTable("COTIZACION_FUN_COB"),
    includeFunPlanAlias: true,
  });
};

export default {
  getOwner,
  getRolesByCedula,
  getFullRate,
  getFuneralRate,
  saveQuote,
  getQuoteById,
  emitPolicy,
  saveFuneralQuote,
  getQuoteById,
  getFuneralQuoteById
};
