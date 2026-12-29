import express from "express";
import portalController from "../controllers/portalController.js";
import quoteController from "../controllers/quoteController.js";
import { verifyToken } from "../middlewares/authMiddleware.js";
import { createRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

const resumeQuoteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message:
    "Demasiadas consultas de enlace de cotización desde esta dirección IP. Por favor espere unos minutos.",
});

const sendResumeLinkLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message:
    "Demasiadas solicitudes de enlace de emisión desde esta dirección IP. Por favor espere unos minutos.",
});

router
    .post("/owner", portalController.getOwner)
    .post("/full-rate", portalController.getFullRate)
    .post("/save-quote", portalController.saveQuote)
    .get("/get-quote/:codCoti", portalController.getQuote)
    .get("/quotes/resume/:token", resumeQuoteLimiter, portalController.resumeQuoteByToken)
    .post("/emit-policy", portalController.emitPolicy)
    .post("/funerario/full-rate", portalController.getFuneralFullRate)
    .post("/funerario/save-quote", portalController.saveFuneralQuote)
    .get("/funerario/get-quote/:codCoti", portalController.getFuneralQuote)
    .get("/cotizaciones/asegurado", verifyToken, quoteController.getInsuredQuotes)
    .get(
      "/cotizaciones/intermediario",
      verifyToken,
      quoteController.getIntermediaryQuotes,
    )
    .post(
      "/cotizaciones/:id/enviar-enlace",
      verifyToken,
      sendResumeLinkLimiter,
      portalController.sendQuoteResumeLink,
    )
    .get("/cotizaciones/:id", verifyToken, quoteController.getQuoteById);

export default router;
