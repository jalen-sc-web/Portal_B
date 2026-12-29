import express from 'express';
import valrepController from '../controllers/valrepController.js';

const router = express.Router();

router
    // Endpoints REST estándar (GET)
    .get("/country", valrepController.getCountry)
    .get("/state", valrepController.getState)
    .get("/city", valrepController.getCity)
    .get("/municipality", valrepController.getMunicipality)
    .get("/lval", valrepController.getLval)
    .get("/parent", valrepController.getParent)
    .get("/funerario/parent", valrepController.getFuneralParent)

    // Soporte retrocompatible (POST)
    .post("/country", valrepController.getCountry)
    .post("/state", valrepController.getState)
    .post("/city", valrepController.getCity)
    .post("/municipality", valrepController.getMunicipality)
    .post("/lval", valrepController.getLval)
    .post("/parent", valrepController.getParent)
    .post("/funerario/parent", valrepController.getFuneralParent)
    .post("/brand", valrepController.getBrands)
    .post("/models", valrepController.getModels)
    .post("/version", valrepController.getVersions)

    .post("/questions", valrepController.getQuestions)
    .post("/enfermedades", valrepController.getEnfermedades)
       
export default router;