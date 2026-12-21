export const PAYMENT_STATES = {
  PAGADO: "PAGADO",
  PENDIENTE: "PENDIENTE",
  NO_ENCONTRADO: "NO_ENCONTRADO",
  ERROR: "ERROR",
  TIMEOUT: "TIMEOUT",
};

export const PAID_RECEIPT_STATUS = "COB";

export const isReceiptPaid = (status) =>
  String(status || "").trim().toUpperCase() === PAID_RECEIPT_STATUS;

export default {
  PAYMENT_STATES,
  PAID_RECEIPT_STATUS,
  isReceiptPaid,
};
