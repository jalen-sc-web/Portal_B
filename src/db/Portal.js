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

    const result = await connection.execute(
      `BEGIN
         :cursor := WEBPORTAL.PR_PORTAL.OBTENER_TARIFA_FUN_COMPLETA(:familiares, :indTipoPlan);
       END;`,
      {
        familiares: { val: familiares, type: oracledb.STRING },
        indTipoPlan: { val: indTipoPlan, type: oracledb.STRING },
        cursor: { type: oracledb.CURSOR, dir: oracledb.BIND_OUT },
      },
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      },
    );

    const resultSet = result.outBinds.cursor;
    const rawRows = await resultSet.getRows();
    await resultSet.close();

    const rows = rawRows.map((r) => ({
      ...r,
      ID_FAMILIAR: r.IDFAMILIAR ?? r.ID_FAMILIAR,
      PRIMACOBERT: r.PRIMA ?? r.PRIMACOBERT,
    }));

    return {
      status: true,
      data: rows,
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
  const { codProd, prima, asegurados, coberturas, coberturasPorParentesco } =
    data;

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
  if (!Array.isArray(coberturas) || coberturas.length === 0) {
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

    const cotizacionRes = await connection.execute(insertCotizacionQuery, {
      codProd,
      nombreAseg,
      telefono: data.telefono || null,
      email: data.email || null,
      prima: Number(prima),
      sumaAseg:
        data.sumaAseg !== undefined && data.sumaAseg !== null
          ? Number(data.sumaAseg)
          : null,
      codInter: data.codInter || "000001",
      codOfiEmi: data.codOfiEmi || "100101",
      codUsuCrea,
      codcoti: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT },
    });
    const codCoti = cotizacionRes.outBinds.codcoti[0];

    // 3. ACTUALIZAR EL CODCOTI_REF COMBINANDO EL CODPROD + EL CODCOTI RECIÉN GENERADO
    const codCotiRef = `${codProd}-${codCoti}`;
    await connection.execute(
      `UPDATE ${portalTable("COTIZACIONES")}
       SET CODCOTI_REF = :codCotiRef
       WHERE CODCOTI = :codCoti`,
      { codCotiRef, codCoti },
    );

    // 4. INSERTAR DETALLE DEL PLAN EN LA TABLA DEL PRODUCTO
    const nombrePlanRaw =
      planData.nombrePlan || planData.name || planData.descPlan || null;

    await connection.execute(
      `INSERT INTO ${detailTable} (
        CODCOTI, CODPROD, CODPLAN, REVPLAN, NOMBREPLAN,
        PRIMA, SUMA_ASEG, DEDUCIBLE, FECHACREA, CODUSUCREA
      ) VALUES (
        :codCoti, :codProd, :codPlan, :revPlan, :nombrePlan,
        :prima, :sumaAseg, :deducible, SYSTIMESTAMP, :codUsuCrea
      )`,
      {
        codCoti,
        codProd: planData.codProd || codProd,
        codPlan: planData.codPlan,
        revPlan: planData.revPlan || planData.revplan || "01",
        nombrePlan: nombrePlanRaw ? String(nombrePlanRaw).toUpperCase() : null,
        prima: planData.prima ?? planData.primaTotal ?? 0,
        sumaAseg: planData.sumaAseg ?? planData.sumaAsegurada ?? 0,
        deducible: planData.deducible !== undefined ? planData.deducible : null,
        codUsuCrea,
      },
    );

    // 5. INSERTAR ASEGURADOS / FAMILIARES MÚLTIPLES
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

    // 6. INSERTAR COBERTURAS
    const planCod = planData.codPlan;
    const planRev = planData.revPlan || planData.revplan || null;

    const coberturasDelPlan = coberturas.filter((cob) => {
      const matchPlan = !cob.codPlan || String(cob.codPlan) === String(planCod);
      const matchRev =
        !cob.revPlan || !planRev || String(cob.revPlan) === String(planRev);
      return matchPlan && matchRev;
    });

    const multiAsegurado = asegurados.length > 1;

    for (const cob of coberturasDelPlan) {
      const rawNro = cob.nroAse ?? cob.nroase ?? null;
      if (multiAsegurado && (rawNro === null || isNaN(Number(rawNro)))) {
        throw new Error(
          `LA COBERTURA ${cob.codCobert ?? cob.cod} NO TRAE NROASE (COTIZACIÓN CON ${asegurados.length} ASEGURADOS).`,
        );
      }
    }

    const insertCobQuery = `
      INSERT INTO ${cobTable} (
        CODCOTI, NROASE, CODPARENT, CODCOBERT, DESCCOBERT, SUMAASEG_COB,
        DEDUCIBLE, PRIMA_COB, FECHACREA, CODUSUCREA
      ) VALUES (
        :codCoti, :nroAse, :codParent, :codCobert, :descCobert, :sumaAsegCob,
        :deducible, :primaCob, SYSTIMESTAMP, :codUsuCrea
      )
    `;

    for (const cob of coberturasDelPlan) {
      const rawNro = cob.nroAse ?? cob.nroase ?? null;

      console.log("cob", cob);

      await connection.execute(insertCobQuery, {
        codCoti,
        nroAse: rawNro !== null ? Number(rawNro) : 1, // 1 solo si hay un único asegurado
        codParent: cob.codParent ?? cob.codparent ?? null,
        codCobert: cob.codCobert ?? cob.cod,
        descCobert:
          (cob.descCobert ?? cob.desc)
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
  hasAsegCobColumns = true,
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
            SELECT CODCOTI, CODCOTI_REF, CODPROD, NOMBRE_ASEG, TELEFONO, EMAIL, PRIMA, SUMA_ASEG,
                   CODINTER, CODOFIEMI, CODUSUCREA
            FROM ${portalTable("COTIZACIONES")}
            WHERE CODCOTI = :codCoti${prodCondition}
        `;
    const cotiBinds = codProdFilter
      ? { codCoti: Number(codCoti), codProdFilter }
      : { codCoti: Number(codCoti) };
    const cotiRes = await connection.execute(queryCotizacion, cotiBinds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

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

    const queryCob = hasAsegCobColumns
      ? `
            SELECT CODCOBERT, CODPARENT, NROASE, DESCCOBERT, SUMAASEG_COB, DEDUCIBLE, PRIMA_COB
            FROM ${cobTable}
            WHERE CODCOTI = :codCoti
            ORDER BY NROASE NULLS LAST, CODCOBERT
        `
      : `
            SELECT CODCOBERT, NULL AS CODPARENT, NULL AS NROASE, DESCCOBERT, SUMAASEG_COB, DEDUCIBLE, PRIMA_COB
            FROM ${cobTable}
            WHERE CODCOTI = :codCoti
            ORDER BY CODCOBERT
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
      codInter: coti.CODINTER || "000001",
      codOfiEmi: coti.CODOFIEMI || "100101",
      codUsuCrea: coti.CODUSUCREA || "PORTALASEG",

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
        nroAse:
          cob.NROASE !== undefined && cob.NROASE !== null
            ? Number(cob.NROASE)
            : null,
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
      webportal.pr_portal.emitir_hcm(
        :p_json,
        :nidepol,
        :nnumfinanc,
        :vnumpol_full
      );
    END;
  `;

  let connection;
  try {
    connection = await getAcselConnection();

    const jsonPayload =
      typeof payload === "string" ? payload : JSON.stringify(payload);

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
      vnumpol_full: {
        type: oracledb.STRING,
        dir: oracledb.BIND_OUT,
        maxSize: 100,
      },
    };

    const result = await connection.execute(query, binds, {
      autoCommit: true,
    });

    const idepol = result.outBinds?.nidepol ?? null;
    const numfinanc = result.outBinds?.nnumfinanc ?? null;
    const numpolFull = result.outBinds?.vnumpol_full ?? null;

    return {
      data: {
        idepol: idepol !== null ? Number(idepol) : null,
        numfinanc: numfinanc !== null ? Number(numfinanc) : null,
        numpolFull,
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
    hasAsegCobColumns: false,
  });
};

const updateQuoteIdepol = async (codCoti, idepol) => {
  if (!codCoti || idepol == null) {
    return { success: false };
  }
  let connection;
  try {
    connection = await getPortalConnection();
    const sql = `
      UPDATE ${portalTable("COTIZACIONES")}
      SET IDEPOL = :idepol,
          FECHAMOD = SYSTIMESTAMP
      WHERE CODCOTI = :codCoti
    `;
    const result = await connection.execute(
      sql,
      { idepol: Number(idepol), codCoti: Number(codCoti) },
      { autoCommit: true },
    );
    return { success: result.rowsAffected === 1 };
  } catch (err) {
    logger.warn(
      "No se pudo actualizar IDEPOL en WEBPORTAL.COTIZACIONES",
      "PortalDB.updateQuoteIdepol",
      { codCoti, idepol, error: err?.message },
    );
    return { success: false };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch {}
    }
  }
};

/**
 * Consulta una cotización emitida (con IDEPOL asignado) por su CODCOTI.
 */
const getEmittedQuoteByCodCoti = async (codCoti) => {
  let portalConn;
  try {
    portalConn = await getPortalConnection();
    const sql = `
      SELECT CODCOTI, CODCOTI_REF, CODPROD, NOMBRE_ASEG, EMAIL, PRIMA, CODOFIEMI, STSCOT, FECHACREA, IDEPOL
      FROM ${portalTable("COTIZACIONES")}
      WHERE CODCOTI = :codCoti
        AND IDEPOL IS NOT NULL
    `;
    const result = await portalConn.execute(
      sql,
      { codCoti: Number(codCoti) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows?.[0] || null };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar la emisión",
      "PortalDB.getEmittedQuoteByCodCoti",
      { codCoti, error: serializeError(err) },
    );
    return {
      success: false,
      error: "Error en base de datos al consultar la emisión.",
      rawError: err,
    };
  } finally {
    if (portalConn) {
      try {
        await portalConn.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión WebPortal en getEmittedQuoteByCodCoti",
          "PortalDB.getEmittedQuoteByCodCoti",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
};

/**
 * Consulta la póliza, titular y último recibo en CONSSEG por IDEPOL.
 */
const getPolicyReceiptInfoByIdepol = async (idepol) => {
  let acselConn;
  try {
    acselConn = await getAcselConnection();
    const sql = `
      SELECT p.IDEPOL,
             p.NUMPOL,
             p.CODPROD,
             p.CODOFIEMI,
             p.CODMONEDA,
             p.STSPOL,
             cl.TIPOID,
             cl.NUMID,
             r.IDEREC,
             r.CODREC,
             r.NUMREC,
             r.CODOFIEMI AS REC_CODOFIEMI,
             r.MTOMONEDA,
             r.STSREC,
             r.FECSTS
      FROM ${acselTable("POLIZA")} p
      JOIN ${acselTable("CLIENTE")} cl
        ON cl.CODCLI = p.CODCLI
      LEFT JOIN ${acselTable("RECIBO")} r
        ON r.IDEPOL = p.IDEPOL
      WHERE p.IDEPOL = :idepol
      ORDER BY r.IDEREC DESC NULLS LAST
      FETCH FIRST 1 ROWS ONLY
    `;
    const result = await acselConn.execute(
      sql,
      { idepol: Number(idepol) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows?.[0] || null };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar la póliza y recibo",
      "PortalDB.getPolicyReceiptInfoByIdepol",
      { idepol, error: serializeError(err) },
    );
    return {
      success: false,
      error: "Error en base de datos al consultar la póliza y recibo.",
      rawError: err,
    };
  } finally {
    if (acselConn) {
      try {
        await acselConn.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión Acsel en getPolicyReceiptInfoByIdepol",
          "PortalDB.getPolicyReceiptInfoByIdepol",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
};

/**
 * Consulta emisiones por documento cruzando CONSSEG (POLIZA/CLIENTE/RECIBO) con WEBPORTAL.COTIZACIONES.
 */
const getEmittedQuotesByDocument = async ({ tipoId, numId }) => {
  let acselConn;
  let portalConn;
  try {
    const cleanNum = String(numId || "").replace(/\D/g, "");
    const cleanTipo = tipoId ? String(tipoId).trim().toUpperCase() : null;

    acselConn = await getAcselConnection();
    const acselSql = `
      SELECT p.IDEPOL,
             p.NUMPOL,
             p.CODPROD,
             p.CODOFIEMI,
             p.CODMONEDA,
             p.STSPOL,
             cl.TIPOID,
             cl.NUMID,
             r.IDEREC,
             r.CODREC,
             r.NUMREC,
             r.CODOFIEMI AS REC_CODOFIEMI,
             r.MTOMONEDA,
             r.STSREC,
             r.FECSTS
      FROM ${acselTable("POLIZA")} p
      JOIN ${acselTable("CLIENTE")} cl
        ON cl.CODCLI = p.CODCLI
      LEFT JOIN (
        SELECT IDEREC, IDEPOL, CODREC, NUMREC, CODOFIEMI, MTOMONEDA, STSREC, FECSTS,
               ROW_NUMBER() OVER (PARTITION BY IDEPOL ORDER BY IDEREC DESC) AS RN
        FROM ${acselTable("RECIBO")}
      ) r
        ON r.IDEPOL = p.IDEPOL
       AND r.RN = 1
      WHERE cl.NUMID = :numId
        ${cleanTipo ? "AND cl.TIPOID = :tipoId" : ""}
      ORDER BY p.IDEPOL DESC
      FETCH FIRST 100 ROWS ONLY
    `;
    const acselBinds = cleanTipo
      ? { numId: cleanNum, tipoId: cleanTipo }
      : { numId: cleanNum };
    const policyRes = await acselConn.execute(acselSql, acselBinds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const policyRows = policyRes.rows || [];
    if (policyRows.length === 0) {
      return { data: [] };
    }

    const uniqueIdepols = [
      ...new Set(
        policyRows
          .map((p) => Number(p.IDEPOL))
          .filter((id) => Number.isFinite(id) && id > 0),
      ),
    ];
    if (uniqueIdepols.length === 0) {
      return { data: [] };
    }

    const portalBinds = {};
    const placeholders = uniqueIdepols
      .map((id, idx) => {
        const key = `id${idx}`;
        portalBinds[key] = id;
        return `:${key}`;
      })
      .join(", ");

    portalConn = await getPortalConnection();
    const quotesSql = `
      SELECT CODCOTI, CODCOTI_REF, CODPROD, CODOFIEMI, PRIMA, STSCOT, FECHACREA, IDEPOL
      FROM ${portalTable("COTIZACIONES")}
      WHERE IDEPOL IN (${placeholders})
      ORDER BY FECHACREA DESC, CODCOTI DESC
      FETCH FIRST 20 ROWS ONLY
    `;
    const quotesRes = await portalConn.execute(quotesSql, portalBinds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const policyByIdepol = new Map(
      policyRows.map((p) => [Number(p.IDEPOL), p]),
    );

    return {
      data: (quotesRes.rows || []).map((q) => ({
        ...(policyByIdepol.get(Number(q.IDEPOL)) || {}),
        ...q,
      })),
    };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar emisiones por documento",
      "PortalDB.getEmittedQuotesByDocument",
      { tipoId, numId, error: serializeError(err) },
    );
    return {
      success: false,
      error: "Error en base de datos al consultar emisiones por documento.",
      rawError: err,
    };
  } finally {
    if (acselConn) {
      try {
        await acselConn.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión Acsel en getEmittedQuotesByDocument",
          "PortalDB.getEmittedQuotesByDocument",
          { error: serializeError(closeErr) },
        );
      }
    }
    if (portalConn) {
      try {
        await portalConn.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión WebPortal en getEmittedQuotesByDocument",
          "PortalDB.getEmittedQuotesByDocument",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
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
  getFuneralQuoteById,
  updateQuoteIdepol,
  getEmittedQuoteByCodCoti,
  getPolicyReceiptInfoByIdepol,
  getEmittedQuotesByDocument,
};
