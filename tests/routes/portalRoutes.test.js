import { describe, test, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.mock('../../src/services/portalService.js', () => ({
  default: {
    getOwnerDetails: vi.fn(),
    getFullRateDetails: vi.fn(),
    getFuneralRateDetails: vi.fn(),
    saveQuoteDetails: vi.fn(),
    saveFuneralQuoteDetails: vi.fn(),
    getQuoteDetails: vi.fn(),
    getFuneralQuoteDetails: vi.fn(),
    getQuoteForResume: vi.fn(),
    resendQuoteResumeLink: vi.fn(),
    sendQuoteEmailByResumeToken: vi.fn(),
    requestPendingQuotesByEmail: vi.fn()
  }
}));

import portalService from '../../src/services/portalService.js';
import app from '../../src/portal.js';
import { getJwtSecret } from '../../src/middlewares/authMiddleware.js';

describe('Portal Routes - Rutas de Consulta de Titulares Acsel (HTTP)', () => {
  const validToken = jwt.sign(
    { username: 'LCOVIS', role: 'ADMIN' },
    getJwtSecret(),
    { expiresIn: '1h' }
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * ID: C001-PORT
   * Descripción: Validar que la ruta rechace solicitudes sin token Bearer con HTTP 401
   * Resultado Esperado: Debe responder status 401 y status: false
   */
  test('[C001-PORT] Debería rechazar la consulta de titular sin cabecera de autenticación con 401', async () => {
    const res = await request(app)
      .post('/apixportal/api/v1/portal/search-owner')
      .send({ tipoid: 'V', numid: 12345678 });

    expect(res.status).toBe(401);
    expect(res.body.status).toBe(false);
  });

  /**
   * ID: C002-PORT
   * Descripción: Validar que responda HTTP 200 cuando el titular es encontrado exitosamente
   * Resultado Esperado: Debe retornar statusCode 200, status: true y los datos del titular
   */
  test('[C002-PORT] Debería retornar HTTP 200 y los datos del cliente ante consulta válida', async () => {
    const mockData = {
      numid: 12345678,
      nomter: 'JUAN',
      apeter: 'PEREZ',
      titular: 'JUAN PEREZ',
      tipocli: 'P'
    };
    portalService.getOwnerDetails.mockResolvedValue({
      found: true,
      data: mockData,
      message: 'Titular obtenido exitosamente.'
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/search-owner')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ tipoid: 'V', numid: 12345678, dvid: 0 });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.titular).toBe('JUAN PEREZ');
  });

  /**
   * ID: C003-PORT
   * Descripción: Validar que responda HTTP 404 cuando el titular no existe en la base de datos
   * Resultado Esperado: Debe responder statusCode 404, status: false y mensaje descriptivo
   */
  test('[C003-PORT] Debería retornar HTTP 404 cuando el titular no es encontrado en Acsel', async () => {
    portalService.getOwnerDetails.mockResolvedValue({
      found: false,
      data: { tipocli: 'P', indnacional: 'N' },
      message: 'No se encontró el titular con los datos proporcionados.'
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/search-owner')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ tipoid: 'V', numid: 99999999 });

    expect(res.status).toBe(404);
    expect(res.body.status).toBe(false);
    expect(res.body.message).toContain('No se encontró el titular');
  });

  /**
   * ID: C004-PORT
   * Descripción: Validar que responda HTTP 400 cuando se omiten parámetros requeridos
   * Resultado Esperado: Debe retornar statusCode 400 con mensaje de validación operacional
   */
  test('[C004-PORT] Debería retornar HTTP 400 cuando faltan tipoid o numid en el payload', async () => {
    const error = new Error('Los campos tipoid y numid son requeridos.');
    error.statusCode = 400;
    error.isOperational = true;
    portalService.getOwnerDetails.mockRejectedValue(error);

    const res = await request(app)
      .post('/apixportal/api/v1/portal/search-owner')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ tipoid: '' });

    expect(res.status).toBe(400);
    expect(res.body.status).toBe(false);
    expect(res.body.message).toContain('requeridos');
  });

  test('[C005-PORT] Debería retornar HTTP 200 con planes funerarios en POST /funerario/full-rate para codProd 1010', async () => {
    portalService.getFuneralRateDetails.mockResolvedValue({
      found: true,
      data: {
        planes: [{ codPlan: '80', revPlan: '001', descPlan: '1.000$ TITULAR SOLO SERVFUNER', primaTotal: 21, sumaAsegurada: 1000, deducible: 0 }],
        coberturas: [],
        tarifasIndividuales: []
      },
      message: 'Tarifas funerarias obtenidas exitosamente.'
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/funerario/full-rate')
      .send({
        indTipoPlan: 'I',
        familiares: [{ codParent: '0001', fechanac: '1988-06-15' }]
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.planes[0].codPlan).toBe('80');
    expect(portalService.getFuneralRateDetails).toHaveBeenCalledWith({
      indTipoPlan: 'I',
      familiares: [{ codParent: '0001', fechanac: '1988-06-15' }]
    });
  });

  test('[C006-PORT] Debería retornar HTTP 201 al guardar cotización funeraria en POST /funerario/save-quote', async () => {
    portalService.saveFuneralQuoteDetails.mockResolvedValue({
      success: true,
      data: { codCoti: 205, codCotiRef: '1010-205' },
      message: 'Cotización almacenada satisfactoriamente en el esquema WEBPORTAL.'
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/funerario/save-quote')
      .send({
        nombreAseg: 'MARIA LOPEZ',
        prima: 74,
        sumaAseg: 1000,
        funPlan: { codProd: '1010', codPlan: '80', revplan: '002', nombrePlan: '1.000$ GRUPO FAMILIAR', prima: 74, sumaAseg: 1000, deducible: 0 },
        asegurados: [{ codParent: '0002', fechanac: '1988-06-15', prima: 74 }],
        coberturas: [{ codCobert: '1001', descCobert: 'GASTOS FUNERARIOS', sumaAsegCob: 1000, deducible: 0, primaCob: 74 }]
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe(true);
    expect(res.body.data.codCotiRef).toBe('1010-205');
  });

  test('[C007-PORT] Debería retornar HTTP 200 con el estado de la cotización en GET /quotes/resume/:token', async () => {
    portalService.getQuoteForResume.mockResolvedValue({
      resumeState: 'READY_TO_EMIT',
      emittable: true,
      validityDays: 10,
      quote: { codCoti: 90, codCotiRef: '1007-90', codProd: '1007' },
      emission: null,
      message: 'Cotización vigente lista para continuar con la emisión.'
    });

    const res = await request(app).get('/apixportal/api/v1/portal/quotes/resume/sample-jwt-token');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.resumeState).toBe('READY_TO_EMIT');
    expect(portalService.getQuoteForResume).toHaveBeenCalledWith('sample-jwt-token');
  });

  test('[C008-PORT] Debería exigir Bearer token y retornar enlace en POST /cotizaciones/:id/enviar-enlace', async () => {
    const unauth = await request(app)
      .post('/apixportal/api/v1/portal/cotizaciones/90/enviar-enlace')
      .send({ sendEmail: false });
    expect(unauth.status).toBe(401);

    portalService.resendQuoteResumeLink.mockResolvedValue({
      codCoti: 90,
      codCotiRef: '1007-90',
      codProd: '1007',
      producto: 'Salud HCM',
      resumeToken: 'jwt-token',
      resumeUrl: 'http://localhost:4200/portal/emitir/jwt-token',
      expiresIn: '10d',
      validityDays: 10,
      emailSent: false,
      emailBlocked: false,
      emailReason: null
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/cotizaciones/90/enviar-enlace')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ sendEmail: false });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.resumeUrl).toContain('/portal/emitir/');
    expect(portalService.resendQuoteResumeLink).toHaveBeenCalledWith({
      codCoti: 90,
      sendEmail: false,
      emailOverride: null
    });
  });

  test('[C009-PORT] Debería enviar cotización con PDF adjunto en POST /quotes/resume/:token/send-email', async () => {
    portalService.sendQuoteEmailByResumeToken.mockResolvedValue({
      codCoti: 90,
      codCotiRef: '1007-90',
      emailSent: true,
      emailBlocked: false,
      emailReason: null,
      hasAttachment: true
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/quotes/resume/sample-jwt/send-email')
      .send({ pdfBase64: 'JVBERi0xLjQK', pdfFilename: 'cotizacion.pdf' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.hasAttachment).toBe(true);
    expect(portalService.sendQuoteEmailByResumeToken).toHaveBeenCalledWith({
      token: 'sample-jwt',
      pdfBase64: 'JVBERi0xLjQK',
      pdfFilename: 'cotizacion.pdf'
    });
  });

  test('[C010-PORT] Debería responder neutro en POST /quotes/request-resume-by-email', async () => {
    portalService.requestPendingQuotesByEmail.mockResolvedValue({
      requested: true,
      validityDays: 10,
      message: 'Si existen cotizaciones pendientes y vigentes, te hemos enviado un correo.'
    });

    const res = await request(app)
      .post('/apixportal/api/v1/portal/quotes/request-resume-by-email')
      .send({ email: 'cliente@correo.com' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data.requested).toBe(true);
    expect(portalService.requestPendingQuotesByEmail).toHaveBeenCalledWith({
      email: 'cliente@correo.com'
    });
  });
});
