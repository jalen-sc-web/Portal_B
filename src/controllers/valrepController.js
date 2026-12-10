import valrepService from '../services/valrepService.js';

const getCountry = async (req, res, next) => {
    try {
        const data = await valrepService.getCountries();
        return res.status(200).json({
            status: true,
            data,
            message: "Países obtenidos exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getState = async (req, res, next) => {
    try {
        const codpais = req.query.codpais || req.body?.codpais;
        const data = await valrepService.getStates(codpais);
        return res.status(200).json({
            status: true,
            state: data,
            message: "Estados obtenidos exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getCity = async (req, res, next) => {
    try {
        const codpais = req.query.codpais || req.body?.codpais;
        const codestado = req.query.codestado || req.body?.codestado;
        const data = await valrepService.getCities(codpais, codestado);
        return res.status(200).json({
            status: true,
            city: data,
            message: "Ciudades obtenidas exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getMunicipality = async (req, res, next) => {
    try {
        const codpais = req.query.codpais || req.body?.codpais;
        const codestado = req.query.codestado || req.body?.codestado;
        const codciudad = req.query.codciudad || req.body?.codciudad;
        const data = await valrepService.getMunicipalities(codpais, codestado, codciudad);
        return res.status(200).json({
            status: true,
            municipality: data,
            message: "Municipios obtenidos exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getLval = async (req, res, next) => {
    try {
        const tipolval = req.query.tipolval || req.body?.tipolval;
        const data = await valrepService.getLvals(tipolval);
        return res.status(200).json({
            status: true,
            data,
            message: "Lista de valores obtenida exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getParent = async (req, res, next) => {
    try {
        const data = await valrepService.getParents();
        return res.status(200).json({
            status: true,
            data,
            message: "Parentescos obtenidos exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getFuneralParent = async (req, res, next) => {
    try {
        const data = await valrepService.getFuneralParents();
        return res.status(200).json({
            status: true,
            data,
            message: "Parentescos funerarios obtenidos exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getQuestions = async (req, res, next) => {
    try {
        const data = await valrepService.getQuestions();
        return res.status(200).json({
            status: true,
            data,
            message: "Las preguntas de la Declaración de Salud obtenidos exitosamente."
        });
    } catch (error) {
        next(error);
    }
};

const getEnfermedades = async (req, res, next) => {
    try {
        const data = await valrepService.getEnfermedades();
        return res.status(200).json({
            status: true,
            data,
            message: "Las Enfermedades obtenidas exitosamente."
        });
    } catch (error) {
        next(error);
    }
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
    getEnfermedades
};