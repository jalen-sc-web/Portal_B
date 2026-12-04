/**
 * ============================================================================
 * CONFIGURACIÓN PLACEHOLDER DE VERIFICACIÓN DE PAGOS EN CONSSEG
 * ============================================================================
 * TODO: Validar con el equipo de Core/BD la tabla y columna exactas donde
 * la pasarela de pago o el core registra el estatus pagado del recibo
 * asociado a la póliza / cédula.
 *
 * Mientras `isConfigured` sea `false` (o `PAGO_VERIFY_MODE=SIMULATED`),
 * no se ejecutará SQL real contra CONSSEG y el entorno de pruebas usará
 * la estrategia simulada controlada desde el frontend.
 * ============================================================================
 */

export const PAYMENT_STATES = {
  PAGADO: "PAGADO",
  PENDIENTE: "PENDIENTE",
  NO_ENCONTRADO: "NO_ENCONTRADO",
  ERROR: "ERROR",
  TIMEOUT: "TIMEOUT",
};

export const SIMULATION_OPTIONS = [
  {
    value: PAYMENT_STATES.PAGADO,
    label: "Pago exitoso (PAGADO)",
    description: "Simula que el recibo fue pagado en pasarela y confirmado en el core.",
  },
  {
    value: PAYMENT_STATES.PENDIENTE,
    label: "Pago aún pendiente (PENDIENTE)",
    description: "Simula que el recibo existe pero continúa pendiente de pago.",
  },
  {
    value: PAYMENT_STATES.NO_ENCONTRADO,
    label: "Recibo no encontrado (NO_ENCONTRADO)",
    description: "Simula que no se encontró recibo asociado a la póliza/cédula.",
  },
  {
    value: PAYMENT_STATES.ERROR,
    label: "Error de consulta (ERROR)",
    description: "Simula un error técnico al consultar el estado del pago.",
  },
  {
    value: PAYMENT_STATES.TIMEOUT,
    label: "Tiempo de espera agotado (TIMEOUT)",
    description: "Simula timeout en la comunicación con la base de datos/servicio.",
  },
];

const parseCsvEnv = (val, fallback) => {
  if (!val || typeof val !== "string" || !val.trim()) return fallback;
  return val
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
};

export const getPaymentVerificationConfig = () => ({
  // Cambiar a `true` únicamente después de validar tabla/columna real en CONSSEG
  isConfigured: process.env.PAGO_ORACLE_CONFIGURED === "true",
  statusColumn: process.env.PAGO_ORACLE_STATUS_COL || "STSREC",
  paidStatusValues: parseCsvEnv(
    process.env.PAGO_PAID_STATUS_VALUES,
    ["PAG", "PAGADO", "COB", "COBRADO"],
  ),
  pendingStatusValues: parseCsvEnv(
    process.env.PAGO_PENDING_STATUS_VALUES,
    ["PEN", "PENDIENTE", "EMI", "ACT"],
  ),
  /*
   * TODO: Validar esquema/tabla/columnas reales en CONSSEG antes de activar.
   * Ejemplo de plantilla placeholder:
   *   SELECT r.STSREC AS ESTATUS_RECIBO, r.NUMREC AS NUMRECIBO
   *     FROM CONSSEG.PLACEHOLDER_RECIBO r
   *     JOIN CONSSEG.PLACEHOLDER_POLIZA p ON p.IDEPOL = r.IDEPOL
   *    WHERE r.IDEPOL = :idepol
   *      AND (:numrecibo IS NULL OR r.NUMREC = :numrecibo)
   *    FETCH FIRST 1 ROWS ONLY
   */
  sqlTemplate: process.env.PAGO_ORACLE_SQL || null,
});

export default {
  PAYMENT_STATES,
  SIMULATION_OPTIONS,
  getPaymentVerificationConfig,
};
