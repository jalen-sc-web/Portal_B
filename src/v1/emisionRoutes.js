import express from "express";
import emisionController from "../controllers/emisionController.js";
import { createRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

const emitirLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message:
    "Demasiadas solicitudes de emisión desde esta dirección IP. Por favor espere unos minutos.",
});

const estadoLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message:
    "Demasiadas consultas de estatus desde esta dirección IP. Por favor espere unos minutos.",
});

const verifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message:
    "Demasiados intentos de validación de pago desde esta dirección IP. Por favor espere unos minutos.",
});

const userCheckLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message:
    "Demasiadas verificaciones de usuario desde esta dirección IP. Por favor espere 15 minutos.",
});

router
  .get("/config", emisionController.getConfig)
  .post("/emitir", emitirLimiter, emisionController.emitir)
  .get("/estado", estadoLimiter, emisionController.getEstado)
  .post("/:codEmi/verificar-pago", verifyLimiter, emisionController.verificarPago)
  .post("/consultar-usuario", userCheckLimiter, emisionController.consultarUsuario);

export default router;
