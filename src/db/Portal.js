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

    const esFunerario = String(codProd) === "1010";
    const multiAsegurado = !esFunerario && asegurados.length > 1;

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
                   CODINTER, CODOFIEMI, STSCOT, FECHACREA, CODUSUCREA, IDEPOL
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
      stscot: coti.STSCOT || "VAL",
      fechaCrea: coti.FECHACREA || null,
      idepol: coti.IDEPOL ?? null,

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
  const traceId =
  payload?.traceId ||
  payload?.cotizacion?.traceId ||
  `emit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  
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

  // --- WEBPORTAL (portalConnection) ---
  const insertDeclSaludQuery = `
    INSERT INTO webportal.cotizacion_decla_salud (
      codcoti,
      nroase,
      coditem,
      codsubitem,
      valor,
      observacion
    )
    SELECT
      :codcoti,
      jt.nroase,
      jt.coditem,
      jt.codsubitem,
      CASE
        WHEN UPPER(TRIM(jt.valor)) = 'S' THEN 'S'
        ELSE 'N'
      END AS valor,
      jt.observacion
    FROM JSON_TABLE(
           :p_decl_json,
           '$[*]'
           COLUMNS (
             nroase      NUMBER         PATH '$.nroase',
             coditem     VARCHAR2(30)   PATH '$.coditem',
             codsubitem  VARCHAR2(30)   PATH '$.codsubitem',
             valor       VARCHAR2(10)   PATH '$.valor',
             observacion VARCHAR2(4000) PATH '$.observacion'
           )
         ) jt
    WHERE jt.coditem IS NOT NULL
  `;

  const insertDatPartQuery = `
    INSERT INTO webportal.cotizacion_dat_particulares (
      codcoti,
      nroase,
      peso,
      estatura,
      fecingcia,
      indhabtab,
      indhabalc
    )
    SELECT
      :codcoti,
      jt.nroase,
      jt.peso,
      jt.estatura,
      CASE
        WHEN REGEXP_LIKE(TRIM(jt.fecingcia), '^\\d{4}-\\d{2}-\\d{2}$')
          THEN TO_DATE(TRIM(jt.fecingcia), 'YYYY-MM-DD')
        WHEN REGEXP_LIKE(TRIM(jt.fecingcia), '^\\d{2}/\\d{2}/\\d{4}$')
          THEN TO_DATE(TRIM(jt.fecingcia), 'DD/MM/YYYY')
        ELSE NULL
      END AS fecingcia,
      CASE
        WHEN UPPER(TRIM(jt.indhabtab)) = 'S' THEN 'S'
        ELSE 'N'
      END AS indhabtab,
      CASE
        WHEN UPPER(TRIM(jt.indhabalc)) = 'S' THEN 'S'
        ELSE 'N'
      END AS indhabalc
    FROM JSON_TABLE(
           :p_dp_json,
           '$[*]'
           COLUMNS (
             nroase    NUMBER       PATH '$.nroase',
             peso      NUMBER       PATH '$.peso',
             estatura  NUMBER       PATH '$.estatura',
             fecingcia VARCHAR2(20) PATH '$.fecingcia',
             indhabtab VARCHAR2(10) PATH '$.indhabtab',
             indhabalc VARCHAR2(10) PATH '$.indhabalc'
           )
         ) jt
    WHERE jt.nroase IS NOT NULL
  `;

  const insertEnfermedadesQuery = `
    INSERT INTO webportal.cotizacion_enfermedades (
      codcoti,
      nroase,
      codenftit,
      codenfstit,
      codenfer,
      indenfcub,
      observacion,
      fecinival,
      fecfinval
    )
    SELECT
      :codcoti,
      jt.nroase,
      jt.codenftit,
      jt.codenfstit,
      jt.codenfer,
      CASE
        WHEN UPPER(TRIM(jt.indenfcub)) = 'S' THEN 'S'
        ELSE 'N'
      END AS indenfcub,
      jt.observacion,
      CASE
        WHEN REGEXP_LIKE(TRIM(jt.fecinival), '^\\d{4}-\\d{2}-\\d{2}$')
          THEN TO_DATE(TRIM(jt.fecinival), 'YYYY-MM-DD')
        WHEN REGEXP_LIKE(TRIM(jt.fecinival), '^\\d{2}/\\d{2}/\\d{4}$')
          THEN TO_DATE(TRIM(jt.fecinival), 'DD/MM/YYYY')
        ELSE NULL
      END AS fecinival,
      CASE
        WHEN REGEXP_LIKE(TRIM(jt.fecfinval), '^\\d{4}-\\d{2}-\\d{2}$')
          THEN TO_DATE(TRIM(jt.fecfinval), 'YYYY-MM-DD')
        WHEN REGEXP_LIKE(TRIM(jt.fecfinval), '^\\d{2}/\\d{2}/\\d{4}$')
          THEN TO_DATE(TRIM(jt.fecfinval), 'DD/MM/YYYY')
        ELSE NULL
      END AS fecfinval
    FROM JSON_TABLE(
           :p_enf_json,
           '$[*]'
           COLUMNS (
             nroase      NUMBER         PATH '$.nroase',
             codenftit   VARCHAR2(20)   PATH '$.codenftit',
             codenfstit  VARCHAR2(20)   PATH '$.codenfstit',
             codenfer    VARCHAR2(30)   PATH '$.codenfer',
             indenfcub   VARCHAR2(10)   PATH '$.indenfcub',
             observacion VARCHAR2(4000) PATH '$.observacion',
             fecinival   VARCHAR2(20)   PATH '$.fecinival',
             fecfinval   VARCHAR2(20)   PATH '$.fecfinval'
           )
         ) jt
    WHERE jt.nroase IS NOT NULL
      AND jt.codenfer IS NOT NULL
  `;

  // --- CONSSEG (acselConnection) ---
  const selectIdeasegPorPolizaQuery = `
    SELECT ideaseg, codcli, stsaseg, codparent, indasegtitular
    FROM consseg.asegurado
    WHERE idepol = :idepol
    ORDER BY ideaseg
  `;

  const checkEstadoPrePostQuery = `
    SELECT
      (SELECT stspol FROM consseg.poliza WHERE idepol = :idepol AND numren = 0) AS stspol,
      (SELECT COUNT(*) FROM consseg.recibo WHERE idepol = :idepol) AS total_recibos,
      (SELECT COUNT(*) FROM consseg.recibo WHERE idepol = :idepol AND stsrec != 'ANU') AS recibos_no_anu,
      (SELECT COUNT(*) FROM consseg.control_tecnico_gen WHERE identificador IN (
         SELECT TO_CHAR(ideaseg) FROM consseg.asegurado WHERE idepol = :idepol
       )) AS cnt_ctrl_tec
    FROM DUAL
  `;

  const mergeDeclSaludConssegQuery = `
    MERGE INTO consseg.declaracion_salud_aseg dsa
    USING (
      SELECT
        TO_NUMBER(TRIM(jt.ideaseg_str)) AS ideaseg,
        TRIM(jt.coditem) AS coditem,
        NULLIF(TRIM(jt.codsubitem), '') AS codsubitem,
        jt.valor,
        jt.observacion
      FROM JSON_TABLE(
             :p_decl_consseg_json,
             '$[*]'
             COLUMNS (
               ideaseg_str VARCHAR2(30)   PATH '$.ideaseg',
               coditem     VARCHAR2(30)   PATH '$.coditem',
               codsubitem  VARCHAR2(30)   PATH '$.codsubitem',
               valor       VARCHAR2(10)   PATH '$.valor',
               observacion VARCHAR2(4000) PATH '$.observacion'
             )
           ) jt
      WHERE jt.ideaseg_str IS NOT NULL
        AND REGEXP_LIKE(TRIM(jt.ideaseg_str), '^\\d+$')
        AND TRIM(jt.coditem) IS NOT NULL
    ) cot
       ON (
            dsa.ideaseg = cot.ideaseg
        AND TO_CHAR(dsa.coditem) = cot.coditem
        AND NVL(TO_CHAR(dsa.codsubitem), '#') = NVL(cot.codsubitem, '#')
       )
    WHEN MATCHED THEN
      UPDATE SET
        dsa.valor       = NVL(cot.valor, 'U'),
        dsa.observacion = cot.observacion
  `;

  const mergeDatPartConssegQuery = `
    MERGE INTO consseg.dat_particulares_hcm dpa
    USING (
      SELECT
        TO_NUMBER(TRIM(jt.ideaseg_str)) AS ideaseg,
        CASE
          WHEN jt.numcert_str IS NOT NULL AND REGEXP_LIKE(TRIM(jt.numcert_str), '^\\d+$')
            THEN TO_NUMBER(TRIM(jt.numcert_str))
          ELSE 1
        END AS numcert,
        CASE
          WHEN jt.estatura_str IS NOT NULL AND REGEXP_LIKE(TRIM(jt.estatura_str), '^\\d+(\\.\\d+)?$') THEN
            CASE
              WHEN TO_NUMBER(TRIM(jt.estatura_str), '999990.99999', 'NLS_NUMERIC_CHARACTERS = ''.,''') > 3
                THEN LEAST(9.99, ROUND(TO_NUMBER(TRIM(jt.estatura_str), '999990.99999', 'NLS_NUMERIC_CHARACTERS = ''.,''') / 100, 2))
              ELSE LEAST(9.99, ROUND(TO_NUMBER(TRIM(jt.estatura_str), '999990.99999', 'NLS_NUMERIC_CHARACTERS = ''.,'''), 2))
            END
          ELSE NULL
        END AS estatura,
        CASE
          WHEN jt.peso_str IS NOT NULL AND REGEXP_LIKE(TRIM(jt.peso_str), '^\\d+(\\.\\d+)?$')
            THEN LEAST(999.999, ROUND(TO_NUMBER(TRIM(jt.peso_str), '999990.99999', 'NLS_NUMERIC_CHARACTERS = ''.,'''), 3))
          ELSE NULL
        END AS peso,
        SUBSTR(NVL(UPPER(TRIM(jt.indhabtab)), 'N'), 1, 1) AS indhabtab,
        SUBSTR(NVL(UPPER(TRIM(jt.indhabalc)), 'N'), 1, 1) AS indhabalc,
        CASE
          WHEN REGEXP_LIKE(TRIM(jt.fecingcia), '^\\d{4}-\\d{2}-\\d{2}$')
            THEN TO_DATE(TRIM(jt.fecingcia), 'YYYY-MM-DD')
          WHEN REGEXP_LIKE(TRIM(jt.fecingcia), '^\\d{2}/\\d{2}/\\d{4}$')
            THEN TO_DATE(TRIM(jt.fecingcia), 'DD/MM/YYYY')
          ELSE TRUNC(SYSDATE)
        END AS fecingcia
      FROM JSON_TABLE(
             :p_dp_consseg_json,
             '$[*]'
             COLUMNS (
               ideaseg_str  VARCHAR2(30) PATH '$.ideaseg',
               numcert_str  VARCHAR2(30) PATH '$.numcert',
               peso_str     VARCHAR2(30) PATH '$.peso',
               estatura_str VARCHAR2(30) PATH '$.estatura',
               fecingcia    VARCHAR2(20) PATH '$.fecingcia',
               indhabtab    VARCHAR2(10) PATH '$.indhabtab',
               indhabalc    VARCHAR2(10) PATH '$.indhabalc'
             )
           ) jt
      WHERE jt.ideaseg_str IS NOT NULL
        AND REGEXP_LIKE(TRIM(jt.ideaseg_str), '^\\d+$')
    ) cot_dp
       ON (dpa.ideaseg = cot_dp.ideaseg)
    WHEN MATCHED THEN
      UPDATE SET
        dpa.idepol      = :p_idepol,
        dpa.numcert     = NVL(cot_dp.numcert, 1),
        dpa.codramocert = SUBSTR(NVL(:p_codramocert, '1007'), 1, 4),
        dpa.codplan     = SUBSTR(NVL(:p_codplan, '001'), 1, 3),
        dpa.revplan     = SUBSTR(NVL(:p_revplan, '001'), 1, 3),
        dpa.estatura    = cot_dp.estatura,
        dpa.peso        = cot_dp.peso,
        dpa.indhabtab   = cot_dp.indhabtab,
        dpa.indhabalc   = cot_dp.indhabalc,
        dpa.fecingcia   = cot_dp.fecingcia
    WHEN NOT MATCHED THEN
      INSERT (
        ideaseg,
        idepol,
        numcert,
        codramocert,
        codplan,
        revplan,
        peso,
        estatura,
        fecingcia,
        indhabtab,
        indhabalc
      )
      VALUES (
        cot_dp.ideaseg,
        :p_idepol,
        NVL(cot_dp.numcert, 1),
        SUBSTR(NVL(:p_codramocert, '1007'), 1, 4),
        SUBSTR(NVL(:p_codplan, '001'), 1, 3),
        SUBSTR(NVL(:p_revplan, '001'), 1, 3),
        cot_dp.peso,
        cot_dp.estatura,
        cot_dp.fecingcia,
        cot_dp.indhabtab,
        cot_dp.indhabalc
      )
  `;

  const insertEnfermedadesConssegQuery = `
    INSERT INTO consseg.enfe_aseg (
      ideaseg,
      codenftit,
      codenfstit,
      codenfer,
      indenfcub,
      observacion,
      fecinival,
      fecfinval
    )
    SELECT
      TO_NUMBER(TRIM(jt.ideaseg_str)) AS ideaseg,
      jt.codenftit,
      jt.codenfstit,
      jt.codenfer,
      CASE
        WHEN UPPER(TRIM(jt.indenfcub)) = 'S' THEN 'S'
        ELSE 'N'
      END AS indenfcub,
      SUBSTR(jt.observacion, 1, 250) AS observacion,
      CASE
        WHEN REGEXP_LIKE(TRIM(jt.fecinival), '^\\d{4}-\\d{2}-\\d{2}$')
          THEN TO_DATE(TRIM(jt.fecinival), 'YYYY-MM-DD')
        WHEN REGEXP_LIKE(TRIM(jt.fecinival), '^\\d{2}/\\d{2}/\\d{4}$')
          THEN TO_DATE(TRIM(jt.fecinival), 'DD/MM/YYYY')
        ELSE NULL
      END AS fecinival,
      CASE
        WHEN REGEXP_LIKE(TRIM(jt.fecfinval), '^\\d{4}-\\d{2}-\\d{2}$')
          THEN TO_DATE(TRIM(jt.fecfinval), 'YYYY-MM-DD')
        WHEN REGEXP_LIKE(TRIM(jt.fecfinval), '^\\d{2}/\\d{2}/\\d{4}$')
          THEN TO_DATE(TRIM(jt.fecfinval), 'DD/MM/YYYY')
        ELSE NULL
      END AS fecfinval
    FROM JSON_TABLE(
           :p_enf_consseg_json,
           '$[*]'
           COLUMNS (
             ideaseg_str VARCHAR2(30)  PATH '$.ideaseg',
             codenftit   VARCHAR2(20)  PATH '$.codenftit',
             codenfstit  VARCHAR2(20)  PATH '$.codenfstit',
             codenfer    VARCHAR2(30)  PATH '$.codenfer',
             indenfcub   VARCHAR2(10)  PATH '$.indenfcub',
             observacion VARCHAR2(250) PATH '$.observacion',
             fecinival   VARCHAR2(20)  PATH '$.fecinival',
             fecfinval   VARCHAR2(20)  PATH '$.fecfinval'
           )
         ) jt
    WHERE jt.ideaseg_str IS NOT NULL
      AND REGEXP_LIKE(TRIM(jt.ideaseg_str), '^\\d+$')
      AND jt.codenfer IS NOT NULL
  `;

  const postEmisionQuery = `
    BEGIN
      webportal.pr_portal.post_emision_hcm(
        p_idepol    => :p_idepol,
        p_numfinanc => :p_numfinanc,
        p_ideaseg   => :p_ideaseg,
        p_codprod   => :p_codprod,
        p_codofiemi => :p_codofiemi,
        p_numpol    => :p_numpol,
        p_ideop     => :p_ideop,
        p_stspol    => :p_stspol
      );
    END;
  `;

  let acselConnection;
  let portalConnection;

  try {
    const parsedPayload =
      typeof payload === "string" ? JSON.parse(payload) : payload;
    const jsonPayload = JSON.stringify(parsedPayload);

    acselConnection = await getAcselConnection();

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

    const result = await acselConnection.execute(query, binds, {
      autoCommit: true,
    });

    const idepol = result.outBinds?.nidepol ?? null;
    const numfinanc = result.outBinds?.nnumfinanc ?? null;
    const numpolFull = result.outBinds?.vnumpol_full ?? null;

    const codCoti = parsedPayload?.cotizacion?.codcoti ?? null;
    const codRamoCert = String(parsedPayload?.cotizacion?.codprod || "1007");
    const codPlan = String(parsedPayload?.cotizacion?.codplan || "");
    const revPlan = String(parsedPayload?.cotizacion?.revplan || "01");

    const declaracionesSalud = Array.isArray(parsedPayload?.declaracionesSalud)
      ? parsedPayload.declaracionesSalud
      : [];

    const filasDeclaracion = [];
    const filasDatosParticulares = [];
    const filasEnfermedades = [];

    for (let i = 0; i < declaracionesSalud.length; i++) {
      const decl = declaracionesSalud[i];
      const nroase = Number(decl?.nroase ?? i + 1);
      const dp = decl?.datosparticulares ?? null;

      if (dp && typeof dp === "object") {
        const pesoNum =
          dp.PESO !== undefined && dp.PESO !== null && dp.PESO !== ""
            ? Number(dp.PESO)
            : null;
        const estaturaNum =
          dp.ESTATURA !== undefined && dp.ESTATURA !== null && dp.ESTATURA !== ""
            ? Number(dp.ESTATURA)
            : null;
        const fecIngRaw = String(dp.FECINGCIA ?? dp.fecingcia ?? "").trim();
        const habTabRaw = String(dp.INDHABTAB ?? dp.indhabtab ?? "N")
          .trim()
          .toUpperCase();
        const habAlcRaw = String(dp.INDHABALC ?? dp.indhabalc ?? "N")
          .trim()
          .toUpperCase();

        const tieneDatos =
          pesoNum !== null ||
          estaturaNum !== null ||
          fecIngRaw !== "" ||
          habTabRaw === "S" ||
          habAlcRaw === "S";

        if (tieneDatos) {
          filasDatosParticulares.push({
            nroase,
            peso: pesoNum !== null && !Number.isNaN(pesoNum) ? pesoNum : null,
            estatura:
              estaturaNum !== null && !Number.isNaN(estaturaNum)
                ? estaturaNum
                : null,
            fecingcia: fecIngRaw || null,
            indhabtab: habTabRaw === "S" ? "S" : "N",
            indhabalc: habAlcRaw === "S" ? "S" : "N",
          });
        }
      }

      const respuestas = Array.isArray(decl?.respuestas)
        ? decl.respuestas
        : [];

      for (const r of respuestas) {
        const coditem = r?.CODITEM ?? r?.coditem ?? null;
        if (!coditem) continue;

        const rawVal = String(r?.RESPUESTA ?? r?.respuesta ?? r?.valor ?? "")
          .trim()
          .toUpperCase();
        const valorSn = rawVal === "S" ? "S" : "N";

        const rawObs =
          valorSn === "S"
            ? String(r?.OBSERVACION ?? r?.observacion ?? "").trim()
            : "";

        filasDeclaracion.push({
          nroase,
          coditem: String(coditem).trim(),
          codsubitem:
            r?.SUBCODITEM !== undefined &&
            r?.SUBCODITEM !== null &&
            String(r.SUBCODITEM).trim() !== ""
              ? String(r.SUBCODITEM).trim()
              : r?.codsubitem !== undefined &&
                  r?.codsubitem !== null &&
                  String(r.codsubitem).trim() !== ""
                ? String(r.codsubitem).trim()
                : null,
          valor: valorSn,
          observacion: rawObs ? rawObs : null,
        });
      }

      const enfList = Array.isArray(decl?.enfermedades)
        ? decl.enfermedades
        : Array.isArray(decl?.enfermedadesSeleccionadas)
          ? decl.enfermedadesSeleccionadas
          : [];

      if (enfList.length > 0) {
        for (const enf of enfList) {
          const codEnftitRaw = enf?.codenftit ?? enf?.CODENFTIT ?? null;
          const codEnfstitRaw = enf?.codenfstit ?? enf?.CODENFSTIT ?? null;
          const codEnfer = String(enf?.codenfer ?? enf?.CODENFER ?? "").trim();

          if (!codEnfer) continue;

          const fecIniRaw = String(enf?.fecinival ?? enf?.FECINIVAL ?? "").trim();
          const fecFinRaw = String(enf?.fecfinval ?? enf?.FECFINVAL ?? "").trim();
          const obsEnfRaw = String(enf?.observacion ?? enf?.OBSERVACION ?? "").trim();
          const indCubRaw = String(enf?.indenfcub ?? enf?.INDENFCUB ?? "N")
            .trim()
            .toUpperCase();

          filasEnfermedades.push({
            nroase,
            codenftit:
              codEnftitRaw !== null && String(codEnftitRaw).trim() !== ""
                ? String(codEnftitRaw).trim()
                : null,
            codenfstit:
              codEnfstitRaw !== null && String(codEnfstitRaw).trim() !== ""
                ? String(codEnfstitRaw).trim()
                : null,
            codenfer: codEnfer,
            indenfcub: indCubRaw === "S" ? "S" : "N",
            observacion: obsEnfRaw || null,
            fecinival: fecIniRaw || null,
            fecfinval: fecFinRaw || null,
          });
        }
      }
    }

    // 1) Guardar primero en WEBPORTAL -> portalConnection
    if (
      idepol !== null &&
      codCoti !== null &&
      (filasDeclaracion.length > 0 ||
        filasDatosParticulares.length > 0 ||
        filasEnfermedades.length > 0)
    ) {
      portalConnection = await getPortalConnection();

      if (filasDeclaracion.length > 0) {
        try {
          const resDecl = await portalConnection.execute(
            insertDeclSaludQuery,
            {
              codcoti: Number(codCoti),
              p_decl_json: {
                type: oracledb.CLOB,
                dir: oracledb.BIND_IN,
                val: JSON.stringify(filasDeclaracion),
              },
            },
            { autoCommit: false },
          );
        } catch (err) {
          console.error(`[${traceId}] [STEP: insertDeclSaludQuery]`, {
            codcoti: codCoti,
            filasDeclaracion,
            err,
          });
          throw err;
        }
      }

      if (filasDatosParticulares.length > 0) {
        try {
          const resDp = await portalConnection.execute(
            insertDatPartQuery,
            {
              codcoti: Number(codCoti),
              p_dp_json: {
                type: oracledb.CLOB,
                dir: oracledb.BIND_IN,
                val: JSON.stringify(filasDatosParticulares),
              },
            },
            { autoCommit: false },
          );
        } catch (err) {
          console.error(`[${traceId}] [STEP: insertDatPartQuery]`, {
            codcoti: codCoti,
            filasDatosParticulares,
            err,
          });
          throw err;
        }
      }

      if (filasEnfermedades.length > 0) {
        try {
          const resEnf = await portalConnection.execute(
            insertEnfermedadesQuery,
            {
              codcoti: Number(codCoti),
              p_enf_json: {
                type: oracledb.CLOB,
                dir: oracledb.BIND_IN,
                val: JSON.stringify(filasEnfermedades),
              },
            },
            { autoCommit: false },
          );
        } catch (err) {
          console.error(`[${traceId}] [STEP: insertEnfermedadesQuery]`, {
            codcoti: codCoti,
            filasEnfermedades,
            err,
          });
          throw err;
        }
      }

      try {
        await portalConnection.commit();
      } catch (err) {
        console.error(`[${traceId}] [STEP: commitPortal]`, {
          codcoti: codCoti,
          err,
        });
        throw err;
      }
    }

    // 2) Obtener todos los ideaseg en consseg.asegurado por idepol y sincronizar en CONSSEG -> acselConnection
    let ideasegList = [];

    if (idepol !== null) {
      let asegResult;
      try {
        asegResult = await acselConnection.execute(
          selectIdeasegPorPolizaQuery,
          { idepol: Number(idepol) },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
      } catch (err) {
        console.error(`[${traceId}] [STEP: selectIdeasegPorPolizaQuery]`, {
          idepol,
          err,
        });
        throw err;
      }

      const asegRows = asegResult.rows || [];
      ideasegList = asegRows
        .map((row) => Number(row.IDEASEG ?? row.ideaseg))
        .filter((val) => Number.isFinite(val));

      if (
        filasDeclaracion.length > 0 ||
        filasDatosParticulares.length > 0 ||
        filasEnfermedades.length > 0
      ) {
        const getIdeasegPorNroase = (nroase) => {
          const idx = Number(nroase) - 1;
          if (!Number.isFinite(idx) || idx < 0 || idx >= ideasegList.length) {
            return null;
          }
          return ideasegList[idx];
        };

        const declConsseg = filasDeclaracion
          .map((item) => {
            const ideaseg = getIdeasegPorNroase(item.nroase);
            if (!Number.isFinite(ideaseg)) return null;
            return {
              ideaseg,
              coditem: item.coditem,
              codsubitem: item.codsubitem,
              valor: item.valor,
              observacion: item.observacion,
            };
          })
          .filter(Boolean);

        const dpConsseg = filasDatosParticulares
          .map((item) => {
            const ideaseg = getIdeasegPorNroase(item.nroase);
            if (!Number.isFinite(ideaseg)) return null;
            return {
              ideaseg,
              numcert: 1,
              peso: item.peso,
              estatura: item.estatura,
              fecingcia: item.fecingcia,
              indhabtab: item.indhabtab,
              indhabalc: item.indhabalc,
            };
          })
          .filter(Boolean);

        const enfConsseg =
          filasEnfermedades.length > 0
            ? filasEnfermedades
                .map((item) => {
                  const ideaseg = getIdeasegPorNroase(item.nroase);
                  if (!Number.isFinite(ideaseg)) return null;
                  return {
                    ideaseg,
                    codenftit: item.codenftit,
                    codenfstit: item.codenfstit,
                    codenfer: item.codenfer,
                    indenfcub: item.indenfcub,
                    observacion: item.observacion,
                    fecinival: item.fecinival,
                    fecfinval: item.fecfinval,
                  };
                })
                .filter(Boolean)
            : [];

        if (declConsseg.length > 0) {
          try {
            const resMergeDecl = await acselConnection.execute(
              mergeDeclSaludConssegQuery,
              {
                p_decl_consseg_json: {
                  type: oracledb.CLOB,
                  dir: oracledb.BIND_IN,
                  val: JSON.stringify(declConsseg),
                },
              },
              { autoCommit: false },
            );
          } catch (err) {
            console.error(`[${traceId}] [STEP: mergeDeclSaludConssegQuery]`, {
              idepol,
              ideasegList,
              declConsseg,
              err,
            });
            throw err;
          }
        }

        if (dpConsseg.length > 0) {
          try {
            const resMergeDp = await acselConnection.execute(
              mergeDatPartConssegQuery,
              {
                p_idepol: Number(idepol),
                p_codramocert: codRamoCert,
                p_codplan: codPlan,
                p_revplan: revPlan,
                p_dp_consseg_json: {
                  type: oracledb.CLOB,
                  dir: oracledb.BIND_IN,
                  val: JSON.stringify(dpConsseg),
                },
              },
              { autoCommit: false },
            );
          } catch (err) {
            console.error(`[${traceId}] [STEP: mergeDatPartConssegQuery]`, {
              idepol,
              ideasegList,
              codRamoCert,
              codPlan,
              revPlan,
              dpConsseg,
              err,
            });
            throw err;
          }
        }

        if (enfConsseg.length > 0) {
          try {
            const resInsertEnf = await acselConnection.execute(
              insertEnfermedadesConssegQuery,
              {
                p_enf_consseg_json: {
                  type: oracledb.CLOB,
                  dir: oracledb.BIND_IN,
                  val: JSON.stringify(enfConsseg),
                },
              },
              { autoCommit: false },
            );
          } catch (err) {
            console.error(`[${traceId}] [STEP: insertEnfermedadesConssegQuery]`, {
              idepol,
              ideasegList,
              enfConsseg,
              err,
            });
            throw err;
          }
        }

        if (
          declConsseg.length > 0 ||
          dpConsseg.length > 0 ||
          enfConsseg.length > 0
        ) {
          try {
            await acselConnection.commit();
          } catch (err) {
            console.error(`[${traceId}] [STEP: commitAcselConsseg]`, {
              idepol,
              err,
            });
            throw err;
          }
        }
      }
    }

    // 3) Evaluar controles técnicos (IMC / RDS) y activar si corresponde
    let stspolFinal = null;
    let ideopFinal = null;
    let codprodFinal = null;
    let codofiemiFinal = null;
    let numpolFinal = null;

    if (idepol !== null) {
      try {
        const preCheck = await acselConnection.execute(
          checkEstadoPrePostQuery,
          { idepol: Number(idepol) },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
      } catch (chkErr) {
        logTrace("8A. ESTADO_ANTES_POST_EMISION_ERROR", {
          idepol: Number(idepol),
          error: chkErr?.message || String(chkErr),
        });
      }

      const ideasegParaPost = ideasegList.length > 0 ? ideasegList[0] : null;
      const postEmisionBinds = {
        p_idepol: {
          type: oracledb.NUMBER,
          dir: oracledb.BIND_IN,
          val: Number(idepol),
        },
        p_numfinanc: {
          type: oracledb.NUMBER,
          dir: oracledb.BIND_IN,
          val: numfinanc !== null ? Number(numfinanc) : null,
        },
        p_ideaseg: {
          type: oracledb.NUMBER,
          dir: oracledb.BIND_IN,
          val: ideasegParaPost,
        },
        p_codprod: {
          type: oracledb.STRING,
          dir: oracledb.BIND_OUT,
          maxSize: 20,
        },
        p_codofiemi: {
          type: oracledb.STRING,
          dir: oracledb.BIND_OUT,
          maxSize: 20,
        },
        p_numpol: {
          type: oracledb.NUMBER,
          dir: oracledb.BIND_OUT,
        },
        p_ideop: {
          type: oracledb.NUMBER,
          dir: oracledb.BIND_OUT,
        },
        p_stspol: {
          type: oracledb.STRING,
          dir: oracledb.BIND_OUT,
          maxSize: 20,
        },
      };

      try {
        const postRes = await acselConnection.execute(
          postEmisionQuery,
          postEmisionBinds,
          { autoCommit: true },
        );

        stspolFinal = postRes.outBinds?.p_stspol ?? null;
        ideopFinal =
          postRes.outBinds?.p_ideop !== undefined &&
          postRes.outBinds?.p_ideop !== null
            ? Number(postRes.outBinds.p_ideop)
            : null;
        codprodFinal = postRes.outBinds?.p_codprod ?? null;
        codofiemiFinal = postRes.outBinds?.p_codofiemi ?? null;
        numpolFinal =
          postRes.outBinds?.p_numpol !== undefined &&
          postRes.outBinds?.p_numpol !== null
            ? Number(postRes.outBinds.p_numpol)
            : null;

        try {
          const postCheck = await acselConnection.execute(
            checkEstadoPrePostQuery,
            { idepol: Number(idepol) },
            { outFormat: oracledb.OUT_FORMAT_OBJECT },
          );
        } catch (chkErr2) {
          logTrace("9B. ESTADO_DESPUES_POST_EMISION_ERROR", {
            idepol: Number(idepol),
            error: chkErr2?.message || String(chkErr2),
          });
        }
      } catch (err) {
        console.error(`[${traceId}] [STEP: postEmisionHcm]`, {
          idepol,
          numfinanc,
          ideaseg: ideasegParaPost,
          err,
        });
        throw err;
      }
    }

    const activada = stspolFinal === "ACT";
    const numpolArmado =
      numpolFull ||
      (codprodFinal && codofiemiFinal && numpolFinal !== null
        ? `${codprodFinal}-${codofiemiFinal}-${numpolFinal}`
        : numpolFinal !== null
          ? String(numpolFinal)
          : null);

    let cuadroInfo = null;
    if (activada && idepol !== null) {
      const codinterRef =
        parsedPayload?.cotizacion?.codinter ?? parsedPayload?.codinter ?? null;
      const codprodRef = codprodFinal || codRamoCert;

      try {
        cuadroInfo = await enqueuePolicyReport(acselConnection, {
          idepol: Number(idepol),
          numcert: 1,
          ideop: ideopFinal,
          codinter: codinterRef,
          codprod: codprodRef,
          traceId,
        });
      } catch (repErr) {
        console.error(`[${traceId}] [STEP: enqueuePolicyReport]`, {
          idepol,
          ideop: ideopFinal,
          codprod: codprodRef,
          repErr,
        });
      }
    }

    const responseData = {
      idepol: idepol !== null ? Number(idepol) : null,
      numfinanc: numfinanc !== null ? Number(numfinanc) : null,
      numpolFull,
      numpol: numpolFinal,
      numpolArmado,
      ideop: ideopFinal,
      stspol: stspolFinal,
      activada,
      enRevision: !activada,
      cuadro: cuadroInfo,
    };

    return {
      data: responseData,
    };
  } catch (error) {
    if (portalConnection) {
      try {
        await portalConnection.rollback();
      } catch (rbErr) {
        console.error(`[${traceId}] Error al hacer rollback en portal:`, rbErr);
      }
    }
    if (acselConnection) {
      try {
        await acselConnection.rollback();
      } catch (rbErr) {
        console.error(`[${traceId}] Error al hacer rollback en Acsel:`, rbErr);
      }
    }
    console.error(
      `[${traceId}] Error al emitir póliza en Acsel (emitPolicy):`,
      error,
    );
    return {
      error: "ERROR EN LA BASE DE DATOS AL EMITIR LA PÓLIZA",
      rawError: error,
    };
  } finally {
    if (portalConnection) {
      try {
        await portalConnection.close();
      } catch (err) {
        console.error(
          `[${traceId}] Error al cerrar conexión de portal:`,
          err,
        );
      }
    }
    if (acselConnection) {
      try {
        await acselConnection.close();
      } catch (err) {
        console.error(
          `[${traceId}] Error al cerrar conexión de emisión:`,
          err,
        );
      }
    }
  }
};

const enqueuePolicyReport = async (
  acselConnection,
  { idepol, numcert = 1, ideop = null, codinter = null, codprod = null, traceId }
) => {
  if (!idepol) return null;

  if (codinter && codprod) {
    const authRes = await acselConnection.execute(
      `SELECT consseg.pr_intermediario.autoriza_impresion_cuadro(:codinter, :codprod) AS AUTORIZA
       FROM DUAL`,
      { codinter: String(codinter), codprod: String(codprod) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    if (authRes.rows?.[0]?.AUTORIZA !== "S") {
      return {
        autorizado: false,
        cuadro: null,
        ideop: ideop ?? null,
        reportHash: null,
        reportUrl: null,
      };
    }
  }

  const plsql = `
    DECLARE
      v_oper        VARCHAR2(22);
      v_cuadro      VARCHAR2(30);
      v_json_params VARCHAR2(4000);
      v_user_pub    VARCHAR2(200);
      v_base_url    VARCHAR2(1000);
    BEGIN
      IF :p_ideop IS NOT NULL THEN
        v_oper := TO_CHAR(:p_ideop);
      ELSE
        SELECT TO_CHAR(MAX(numoper))
        INTO   v_oper
        FROM   consseg.oper_pol
        WHERE  idepol  = :p_idepol
        AND    numcert = :p_numcert
        AND    tipoop  = 'EMI';
      END IF;

      SELECT LOWER(prd.nomreportecert)
      INTO   v_cuadro
      FROM   consseg.producto prd
      JOIN   consseg.poliza pol ON pol.codprod = prd.codprod
      WHERE  pol.idepol = :p_idepol;

      IF v_cuadro IS NULL THEN
        RAISE_APPLICATION_ERROR(-20001, 'Producto sin nomreportecert configurado.');
      END IF;

      v_json_params := '{"p_poliza":' || :p_idepol
                    || ',"p_numcert":' || :p_numcert
                    || ',"p_ideop":' || NVL(v_oper, 'null') || '}';

      v_user_pub := portal.toolkit.get_constant_value('ID_USER_PUBLIC');
      v_base_url := portal.toolkit.get_constant_value('REPORTS_FROM_ASGAPI');

      portal.reports_manager.add_report_exec_from_third(
        NULL,
        v_cuadro,
        v_json_params,
        v_user_pub,
        :p_report_hash
      );

      :p_cuadro     := v_cuadro;
      :p_ideop_out  := v_oper;
      :p_report_url := v_base_url || :p_report_hash;
    END;
  `;

  const res = await acselConnection.execute(plsql, {
    p_idepol: Number(idepol),
    p_numcert: Number(numcert),
    p_ideop: ideop !== null && ideop !== undefined ? Number(ideop) : null,
    p_report_hash: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 300 },
    p_cuadro: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 60 },
    p_ideop_out: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 40 },
    p_report_url: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 1500 },
  });

  const out = res.outBinds || {};
  return {
    autorizado: true,
    cuadro: out.p_cuadro ?? null,
    ideop: out.p_ideop_out ?? (ideop !== null ? String(ideop) : null),
    reportHash: out.p_report_hash ?? null,
    reportUrl: out.p_report_url ?? null,
  };
};

const getQuoteHeaderByCodCoti = async (codCoti) => {
  if (!codCoti || isNaN(Number(codCoti))) {
    return { found: false, data: null };
  }
  let connection;
  try {
    connection = await getPortalConnection();
    const sql = `
      SELECT CODCOTI, CODCOTI_REF, CODPROD, NOMBRE_ASEG, TELEFONO, EMAIL,
             PRIMA, SUMA_ASEG, CODINTER, CODOFIEMI, STSCOT, FECHACREA,
             CODUSUCREA, IDEPOL
      FROM ${portalTable("COTIZACIONES")}
      WHERE CODCOTI = :codCoti
    `;
    const result = await connection.execute(
      sql,
      { codCoti: Number(codCoti) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const row = result.rows?.[0] || null;
    return { found: Boolean(row), data: row };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar cabecera de cotización",
      "PortalDB.getQuoteHeaderByCodCoti",
      { codCoti, error: serializeError(err) },
    );
    return {
      found: false,
      data: null,
      error: "Error en base de datos al consultar cabecera de cotización.",
      rawError: err,
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión WebPortal en getQuoteHeaderByCodCoti",
          "PortalDB.getQuoteHeaderByCodCoti",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
};

const getAnyQuoteById = async (codCoti) => {
  const headerRes = await getQuoteHeaderByCodCoti(codCoti);
  if (headerRes.error) {
    const err = new Error(
      headerRes.error,
      headerRes.rawError ? { cause: headerRes.rawError } : undefined,
    );
    err.statusCode = 500;
    err.isOperational = true;
    throw err;
  }
  if (!headerRes.found || !headerRes.data) {
    return {
      found: false,
      data: null,
      message: "No se encontró la cotización especificada.",
    };
  }

  const codProd = String(headerRes.data.CODPROD || "");
  if (codProd === "1010") {
    return getFuneralQuoteById({ codCoti });
  }
  return getQuoteById({ codCoti });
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
const getEmittedQuoteByCodCoti = async (idepol) => {
  let portalConn;
  try {
    portalConn = await getPortalConnection();
    const sql = `
      SELECT CODCOTI, CODCOTI_REF, CODPROD, NOMBRE_ASEG, EMAIL, PRIMA, CODOFIEMI, STSCOT, FECHACREA, IDEPOL
      FROM ${portalTable("COTIZACIONES")}
      WHERE IDEPOL = :idepol
    `;
    const result = await portalConn.execute(
      sql,
      { idepol: Number(idepol) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    return { data: result.rows?.[0] || null };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar la emisión",
      "PortalDB.getEmittedQuoteByCodCoti",
      { idepol, error: serializeError(err) },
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

const getValidPendingQuotesByEmail = async ({ email, validityDays = 10 }) => {
  const cleanEmail = String(email || "").trim().toUpperCase();
  if (!cleanEmail) {
    return { data: [] };
  }

  const days =
    Number.isFinite(Number(validityDays)) && Number(validityDays) > 0
      ? Number(validityDays)
      : 10;

  let connection;
  try {
    connection = await getPortalConnection();

    const buildSql = (withFunTable) => {
      const planSelect = withFunTable
        ? `COALESCE(CASE WHEN c.CODPROD = '1010' THEN f.NOMBREPLAN ELSE h.NOMBREPLAN END, h.NOMBREPLAN) AS NOMBREPLAN`
        : `h.NOMBREPLAN`;
      const funJoin = withFunTable
        ? `LEFT JOIN ${portalTable("COTIZACION_FUN")} f ON f.CODCOTI = c.CODCOTI`
        : "";

      return `
        SELECT
          c.CODCOTI,
          c.CODCOTI_REF,
          c.CODPROD,
          c.NOMBRE_ASEG,
          c.EMAIL,
          c.PRIMA,
          c.SUMA_ASEG,
          c.STSCOT,
          c.FECHACREA,
          ${planSelect}
        FROM ${portalTable("COTIZACIONES")} c
        LEFT JOIN ${portalTable("COTIZACION_HCM")} h ON h.CODCOTI = c.CODCOTI
        ${funJoin}
        WHERE UPPER(TRIM(c.EMAIL)) = :email
          AND c.IDEPOL IS NULL
          AND UPPER(NVL(c.STSCOT, 'VAL')) IN ('VAL', 'ACT')
          AND c.FECHACREA >= SYSTIMESTAMP - NUMTODSINTERVAL(:validityDays, 'DAY')
        ORDER BY c.FECHACREA DESC, c.CODCOTI DESC
        FETCH FIRST 20 ROWS ONLY
      `;
    };

    let result;
    try {
      result = await connection.execute(
        buildSql(true),
        { email: cleanEmail, validityDays: days },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
    } catch (err) {
      const msg = String(err?.message || "");
      if (err?.errorNum === 942 || msg.includes("ORA-00942")) {
        logger.warn(
          "Tabla COTIZACION_FUN no disponible; usando fallback a COTIZACION_HCM en consulta por correo.",
          "PortalDB.getValidPendingQuotesByEmail",
        );
        result = await connection.execute(
          buildSql(false),
          { email: cleanEmail, validityDays: days },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
      } else {
        throw err;
      }
    }

    const data = (result.rows || []).map((row) => {
      const codProd = String(row.CODPROD || "");
      return {
        codCoti: Number(row.CODCOTI),
        codCotiRef: row.CODCOTI_REF || `${codProd}-${row.CODCOTI}`,
        codProd,
        producto: codProd === "1010" ? "Servicios Funerarios" : "Salud HCM",
        nombreAseg: row.NOMBRE_ASEG || "",
        email: row.EMAIL || cleanEmail,
        nombrePlan: row.NOMBREPLAN || null,
        prima: Number(row.PRIMA || 0),
        sumaAseg: Number(row.SUMA_ASEG || 0),
        stscot: row.STSCOT || "VAL",
        fechaCrea: row.FECHACREA || null,
      };
    });

    return { data };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar cotizaciones pendientes por correo",
      "PortalDB.getValidPendingQuotesByEmail",
      { error: serializeError(err) },
    );
    return {
      data: [],
      error: "Error en base de datos al consultar cotizaciones pendientes.",
      rawError: err,
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión WebPortal en getValidPendingQuotesByEmail",
          "PortalDB.getValidPendingQuotesByEmail",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
};

const getLatestExpiredQuoteByEmail = async ({ email, validityDays = 10 }) => {
  const cleanEmail = String(email || "").trim().toUpperCase();
  if (!cleanEmail) {
    return { data: null };
  }

  const days =
    Number.isFinite(Number(validityDays)) && Number(validityDays) > 0
      ? Number(validityDays)
      : 10;

  let connection;
  try {
    connection = await getPortalConnection();

    const buildSql = (withFunTable) => {
      const planSelect = withFunTable
        ? `COALESCE(CASE WHEN c.CODPROD = '1010' THEN f.NOMBREPLAN ELSE h.NOMBREPLAN END, h.NOMBREPLAN) AS NOMBREPLAN`
        : `h.NOMBREPLAN`;
      const funJoin = withFunTable
        ? `LEFT JOIN ${portalTable("COTIZACION_FUN")} f ON f.CODCOTI = c.CODCOTI`
        : "";

      return `
        SELECT
          c.CODCOTI,
          c.CODCOTI_REF,
          c.CODPROD,
          c.NOMBRE_ASEG,
          c.EMAIL,
          c.PRIMA,
          c.SUMA_ASEG,
          c.STSCOT,
          c.FECHACREA,
          ${planSelect}
        FROM ${portalTable("COTIZACIONES")} c
        LEFT JOIN ${portalTable("COTIZACION_HCM")} h ON h.CODCOTI = c.CODCOTI
        ${funJoin}
        WHERE UPPER(TRIM(c.EMAIL)) = :email
          AND c.IDEPOL IS NULL
          AND (
            UPPER(NVL(c.STSCOT, 'VAL')) = 'VEN'
            OR (
              c.FECHACREA IS NOT NULL
              AND c.FECHACREA < SYSTIMESTAMP - NUMTODSINTERVAL(:validityDays, 'DAY')
            )
          )
        ORDER BY c.FECHACREA DESC, c.CODCOTI DESC
        FETCH FIRST 1 ROWS ONLY
      `;
    };

    let result;
    try {
      result = await connection.execute(
        buildSql(true),
        { email: cleanEmail, validityDays: days },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      );
    } catch (err) {
      const msg = String(err?.message || "");
      if (err?.errorNum === 942 || msg.includes("ORA-00942")) {
        logger.warn(
          "Tabla COTIZACION_FUN no disponible; usando fallback a COTIZACION_HCM en consulta de última cotización vencida.",
          "PortalDB.getLatestExpiredQuoteByEmail",
        );
        result = await connection.execute(
          buildSql(false),
          { email: cleanEmail, validityDays: days },
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        );
      } else {
        throw err;
      }
    }

    const row = result.rows?.[0];
    if (!row) {
      return { data: null };
    }

    const codProd = String(row.CODPROD || "");
    return {
      data: {
        codCoti: Number(row.CODCOTI),
        codCotiRef: row.CODCOTI_REF || `${codProd}-${row.CODCOTI}`,
        codProd,
        producto: codProd === "1010" ? "Servicios Funerarios" : "Salud HCM",
        nombreAseg: row.NOMBRE_ASEG || "",
        email: row.EMAIL || cleanEmail,
        nombrePlan: row.NOMBREPLAN || null,
        prima: Number(row.PRIMA || 0),
        sumaAseg: Number(row.SUMA_ASEG || 0),
        stscot: row.STSCOT || "VEN",
        fechaCrea: row.FECHACREA || null,
      },
    };
  } catch (err) {
    logger.error(
      "Error en base de datos al consultar última cotización vencida por correo",
      "PortalDB.getLatestExpiredQuoteByEmail",
      { error: serializeError(err) },
    );
    return {
      data: null,
      error: "Error en base de datos al consultar última cotización vencida.",
      rawError: err,
    };
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión WebPortal en getLatestExpiredQuoteByEmail",
          "PortalDB.getLatestExpiredQuoteByEmail",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
};

const getAutoFullRate = async ({
  codmarca,
  codmodelo,
  codversion,
  anoveh,
}) => {
  let acselConn;
  try {
    acselConn = await getAcselConnection();

    const binds = {
      p_codmarca: String(codmarca).trim(),
      p_codmodelo: String(codmodelo).trim(),
      p_codversion: String(codversion).trim(),
      p_anoveh: Number(anoveh),
      p_cursor_planes: { dir: oracledb.BIND_OUT, type: oracledb.CURSOR },
      p_cursor_cobert: { dir: oracledb.BIND_OUT, type: oracledb.CURSOR },
      p_codigo_err: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      p_mensaje_err: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 4000 },
    };

    const result = await acselConn.execute(
      `BEGIN
         webportal.pr_portal.gen_auto(
           p_codmarca      => :p_codmarca,
           p_codmodelo     => :p_codmodelo,
           p_codversion    => :p_codversion,
           p_anoveh        => :p_anoveh,
           p_cursor_planes => :p_cursor_planes,
           p_cursor_cobert => :p_cursor_cobert,
           p_codigo_err    => :p_codigo_err,
           p_mensaje_err   => :p_mensaje_err
         );
       END;`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );

    const out = result.outBinds || {};
    let planes = [];
    let coberturas = [];

    if (out.p_cursor_planes) {
      const rsPlanes = out.p_cursor_planes;
      try {
        planes = await rsPlanes.getRows(500);
      } finally {
        await rsPlanes.close();
      }
    }

    if (out.p_cursor_cobert) {
      const rsCobert = out.p_cursor_cobert;
      try {
        coberturas = await rsCobert.getRows(2000);
      } finally {
        await rsCobert.close();
      }
    }

    const codigoErr = Number(out.p_codigo_err ?? 0);
    if (codigoErr !== 0) {
      return {
        ok: false,
        planes: [],
        coberturas: [],
        message: out.p_mensaje_err || "No se pudieron calcular las tarifas de automóvil.",
      };
    }

    return {
      ok: true,
      planes,
      coberturas,
      message: out.p_mensaje_err || "Tarifas de automóvil calculadas exitosamente.",
    };
  } catch (err) {
    logger.error(
      "Error en base de datos al ejecutar gen_auto",
      "Portal.getAutoFullRate",
      {
        codmarca,
        codmodelo,
        codversion,
        anoveh,
        error: serializeError(err),
      },
    );
    return {
      ok: false,
      planes: [],
      coberturas: [],
      error: "Error en base de datos al consultar las tarifas de automóvil.",
      rawError: err,
    };
  } finally {
    if (acselConn) {
      try {
        await acselConn.close();
      } catch (closeErr) {
        logger.error(
          "Error al cerrar conexión Acsel en getAutoFullRate",
          "Portal.getAutoFullRate",
          { error: serializeError(closeErr) },
        );
      }
    }
  }
};


const saveAutoQuote = async (payload = {}) => {
  return {
    ok: true,
    codCoti: 0,
    codCotiRef: "",
    resumeToken: "",
    message: "Pendiente de tablas de cotización de automóvil.",
    payload,
  };
};

const getAutoQuoteById = async ({ codCoti }) => {
  return {
    found: false,
    data: null,
    message: `Pendiente de tablas para consultar cotización ${codCoti}.`,
  };
};

export default {
  getOwner,
  getRolesByCedula,
  getFullRate,
  getFuneralRate,
  saveQuote,
  getQuoteById,
  getQuoteHeaderByCodCoti,
  getAnyQuoteById,
  getValidPendingQuotesByEmail,
  getLatestExpiredQuoteByEmail,
  emitPolicy,
  saveFuneralQuote,
  getFuneralQuoteById,
  updateQuoteIdepol,
  getEmittedQuoteByCodCoti,
  getPolicyReceiptInfoByIdepol,
  getEmittedQuotesByDocument,
  getAutoFullRate,
  saveAutoQuote,
  getAutoQuoteById
};
