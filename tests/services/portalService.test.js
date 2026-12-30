import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/db/Portal.js', () => ({
  default: {
    getOwner: vi.fn(),
    getFullRate: vi.fn(),
    getFuneralRate: vi.fn(),
    saveQuote: vi.fn(),
    saveFuneralQuote: vi.fn(),
    getQuoteById: vi.fn(),
    getQuoteHeaderByCodCoti: vi.fn(),
    getAnyQuoteById: vi.fn(),
    getValidPendingQuotesByEmail: vi.fn(),
    getLatestExpiredQuoteByEmail: vi.fn(),
    getFuneralQuoteById: vi.fn(),
    getPolicyReceiptInfoByIdepol: vi.fn(),
    emitPolicy: vi.fn(),
    updateQuoteIdepol: vi.fn()
  }
}));

vi.mock('../../src/services/emision/emisionMailer.js', () => ({
  sendQuoteResumeEmail: vi.fn().mockResolvedValue({ sent: true, messageId: 'msg-1' }),
  sendPendingQuotesDigestEmail: vi.fn().mockResolvedValue({ sent: true, messageId: 'msg-2' }),
  default: {
    sendQuoteResumeEmail: vi.fn().mockResolvedValue({ sent: true, messageId: 'msg-1' }),
    sendPendingQuotesDigestEmail: vi.fn().mockResolvedValue({ sent: true, messageId: 'msg-2' })
  }
}));

import Portal from '../../src/db/Portal.js';
import {
  sendQuoteResumeEmail,
  sendPendingQuotesDigestEmail
} from '../../src/services/emision/emisionMailer.js';
import {
  getOwnerDetails,
  getFuneralRateDetails,
  emitPolicyDetails,
  saveQuoteDetails,
  getQuoteForResume,
  resendQuoteResumeLink,
  sendQuoteEmailByResumeToken,
  requestPendingQuotesByEmail
} from '../../src/services/portalService.js';
import { signQuoteResumeToken } from '../../src/services/quoteResumeToken.js';

describe('PortalService - Consulta de Titulares y Clientes Acsel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * ID: S001-PORT
   * Descripción: Validar que getOwnerDetails requiera tipoid y numid obligatoriamente
   * Resultado Esperado: Debe arrojar error 400 si tipoid o numid están ausentes
   */
  test('[S001-PORT] Debería rechazar la consulta si faltan tipoid o numid', async () => {
    await expect(getOwnerDetails({ tipoid: '', numid: '12345' }))
      .rejects.toThrow('Los campos tipoid y numid son requeridos.');
    await expect(getOwnerDetails({ tipoid: 'V', numid: '' }))
      .rejects.toThrow('Los campos tipoid y numid son requeridos.');
  });

  /**
   * ID: S002-PORT
   * Descripción: Validar mapeo correcto de tipoid a tipocli (P para V/E, G para G, E por defecto)
   * Resultado Esperado: tipocli debe asignarse acordemente según el tipo de documento
   */
  test('[S002-PORT] Debería mapear correctamente tipoid a la clasificación tipocli de Acsel', async () => {
    Portal.getOwner.mockResolvedValue({ data: null });

    const resV = await getOwnerDetails({ tipoid: 'V', numid: '1000' });
    expect(resV.data.tipocli).toBe('P');

    const resG = await getOwnerDetails({ tipoid: 'G', numid: '2000' });
    expect(resG.data.tipocli).toBe('G');

    const resJ = await getOwnerDetails({ tipoid: 'J', numid: '3000' });
    expect(resJ.data.tipocli).toBe('E');
  });

  /**
   * ID: S003-PORT
   * Descripción: Validar que retorne estructura limpia con found en false cuando el titular no existe
   * Resultado Esperado: Debe retornar found: false y mensaje informativo sin lanzar excepciones
   */
  test('[S003-PORT] Debería retornar found en false cuando el titular no existe en la base de datos', async () => {
    Portal.getOwner.mockResolvedValue({ data: null });

    const result = await getOwnerDetails({ tipoid: 'V', numid: '99999999' });

    expect(result.found).toBe(false);
    expect(result.message).toContain('No se encontró el titular');
    expect(result.data.indnacional).toBe('N');
  });

  /**
   * ID: S004-PORT
   * Descripción: Validar que retorne datos completos del titular cuando existe en Acsel
   * Resultado Esperado: Debe retornar found: true y los datos consolidados del cliente
   */
  test('[S004-PORT] Debería retornar los datos completos del titular cuando es localizado', async () => {
    const mockData = {
      CODCLI: 101,
      TIPOID: 'V',
      NUMID: 12345678,
      DVID: 0,
      NOMTER: 'GONZALEZ',
      APETER: 'PEDRO',
      EMAIL: 'pedro@correo.com'
    };
    Portal.getOwner.mockResolvedValue({ data: mockData });

    const result = await getOwnerDetails({ tipoid: 'V', numid: '12345678' });

    expect(result.found).toBe(true);
    expect(result.data.codcli).toBe(101);
    expect(result.data.nomter).toBe('GONZALEZ');
  });

  test('[S005-PORT] Debería calcular tarifas funerarias individuales para codProd 1010', async () => {
    Portal.getFuneralRate.mockResolvedValue({
      status: true,
      data: [
        {
          CODPLAN: '80',
          REVPLAN: '001',
          INDTIPOPLAN: 'I',
          DESCPLAN: '1.000$ TITULAR SOLO SERVFUNER',
          CODCOBERT: '1001',
          DESCCOBERT: 'GASTOS FUNERARIOS',
          DEDUCIBLE: 0,
          ID_FAMILIAR: 1,
          CODPARENT: '0001',
          EDADFAMILIAR: 36,
          PRIMACOBERT: 21,
          SUMAASEG: 1000,
          MAXPARENT: 1
        }
      ]
    });

    const result = await getFuneralRateDetails({
      indTipoPlan: 'I',
      familiares: [{ codParent: '0001', fechanac: '1990-01-10' }]
    });

    expect(result.found).toBe(true);
    expect(result.data.planes).toHaveLength(1);
    expect(result.data.planes[0]).toMatchObject({
      codPlan: '80',
      revPlan: '001',
      primaTotal: 21,
      sumaAsegurada: 1000,
      indTipoPlan: 'I'
    });
  });

  test('[S006-PORT] Debería calcular tarifas funerarias familiares y excluir planes con edad fuera de rango', async () => {
    Portal.getFuneralRate.mockResolvedValue({
      status: true,
      data: [
        {
          CODPLAN: '80',
          REVPLAN: '002',
          INDTIPOPLAN: 'G',
          DESCPLAN: '1.000$ GRUPO FAMILIAR',
          CODCOBERT: '1001',
          DESCCOBERT: 'GASTOS FUNERARIOS',
          DEDUCIBLE: 0,
          ID_FAMILIAR: 1,
          CODPARENT: '0001',
          EDADFAMILIAR: 40,
          PRIMACOBERT: 74,
          SUMAASEG: 1000,
          MAXPARENT: 1
        },
        {
          CODPLAN: '80',
          REVPLAN: '002',
          INDTIPOPLAN: 'G',
          DESCPLAN: '1.000$ GRUPO FAMILIAR',
          CODCOBERT: '1001',
          DESCCOBERT: 'GASTOS FUNERARIOS',
          DEDUCIBLE: 0,
          ID_FAMILIAR: 2,
          CODPARENT: '0008',
          EDADFAMILIAR: 77,
          PRIMACOBERT: 0,
          SUMAASEG: 1000,
          MAXPARENT: 1
        },
        {
          CODPLAN: '80',
          REVPLAN: '004',
          INDTIPOPLAN: 'G',
          DESCPLAN: '3.000$ GRUPO FAMILIAR',
          CODCOBERT: '1001',
          DESCCOBERT: 'GASTOS FUNERARIOS',
          DEDUCIBLE: 0,
          ID_FAMILIAR: 1,
          CODPARENT: '0001',
          EDADFAMILIAR: 40,
          PRIMACOBERT: 122,
          SUMAASEG: 3000,
          MAXPARENT: 1
        },
        {
          CODPLAN: '80',
          REVPLAN: '004',
          INDTIPOPLAN: 'G',
          DESCPLAN: '3.000$ GRUPO FAMILIAR',
          CODCOBERT: '1001',
          DESCCOBERT: 'GASTOS FUNERARIOS',
          DEDUCIBLE: 0,
          ID_FAMILIAR: 2,
          CODPARENT: '0008',
          EDADFAMILIAR: 77,
          PRIMACOBERT: null,
          SUMAASEG: null,
          MAXPARENT: null
        }
      ]
    });

    const result = await getFuneralRateDetails({
      indTipoPlan: 'G',
      familiares: [
        { codParent: '0001', edad: 40 },
        { codParent: '0008', edad: 77 }
      ]
    });

    expect(result.found).toBe(true);
    expect(result.data.planes).toHaveLength(1);
    expect(result.data.planes[0].codPlan).toBe('80');
    expect(result.data.planes[0].revPlan).toBe('002');
  });

  test('[S007-PORT] Debería rechazar titular menor de 18 años o más de 6 asegurados en Funerario', async () => {
    const anioMenor = new Date().getFullYear() - 15;
    await expect(
      getFuneralRateDetails({
        indTipoPlan: 'I',
        familiares: [{ codParent: '0001', fechanac: `${anioMenor}-01-01` }]
      })
    ).rejects.toThrow('mayor de edad');

    await expect(
      getFuneralRateDetails({
        indTipoPlan: 'G',
        familiares: [
          { codParent: '0001', edad: 40 },
          { codParent: '0004', edad: 38 },
          { codParent: '0005', edad: 12 },
          { codParent: '0006', edad: 10 },
          { codParent: '0007', edad: 65 },
          { codParent: '0008', edad: 63 },
          { codParent: '0009', edad: 25 }
        ]
      })
    ).rejects.toThrow('máximo de 6 asegurados');
  });

  test('[S008-PORT] emitPolicyDetails debe persistir IDEPOL en COTIZACIONES cuando emitPolicy retorna idepol', async () => {
    Portal.emitPolicy.mockResolvedValue({
      data: {
        idepol: 9001,
        numfinanc: null,
        numpolFull: '1007-100101-123'
      }
    });
    Portal.updateQuoteIdepol.mockResolvedValue({ success: true });

    const res = await emitPolicyDetails({
      codCoti: 55,
      asegurados: [{ nroase: 1, numid: '12345678' }],
      coberturas: [{ codcobert: 'BASIC', sumaaseg: 1000, prima: 50 }]
    });

    expect(Portal.updateQuoteIdepol).toHaveBeenCalledWith(55, 9001);
    expect(res).toMatchObject({
      success: true,
      data: {
        codCoti: 55,
        idepol: 9001,
        numfinanc: null,
        numpolFull: '1007-100101-123'
      }
    });
  });

  test('[S009-PORT] emitPolicyDetails no debe llamar updateQuoteIdepol si idepol es null o emitPolicy falla', async () => {
    Portal.emitPolicy.mockResolvedValueOnce({
      data: { idepol: null, numfinanc: null, numpolFull: null }
    });

    const res = await emitPolicyDetails({
      codCoti: 56,
      asegurados: [{ nroase: 1, numid: '12345678' }],
      coberturas: [{ codcobert: 'BASIC', sumaaseg: 1000, prima: 50 }]
    });

    expect(res.data.idepol).toBeNull();
    expect(Portal.updateQuoteIdepol).not.toHaveBeenCalled();

    Portal.emitPolicy.mockResolvedValueOnce({
      error: 'Error al emitir en Acsel'
    });

    await expect(
      emitPolicyDetails({
        codCoti: 57,
        asegurados: [{ nroase: 1, numid: '12345678' }],
        coberturas: [{ codcobert: 'BASIC', sumaaseg: 1000, prima: 50 }]
      })
    ).rejects.toMatchObject({ statusCode: 500, isOperational: true });
    expect(Portal.updateQuoteIdepol).not.toHaveBeenCalled();
  });

  test('[S010-PORT] saveQuoteDetails debe retornar resumeToken y resumeUrl listos para emisión', async () => {
    Portal.saveQuote.mockResolvedValue({
      status: true,
      data: { codCoti: 88, codCotiRef: '1007-88' }
    });

    const res = await saveQuoteDetails({
      codProd: '1007',
      nombreAseg: 'MARIA LOPEZ',
      email: 'maria@example.com',
      prima: 120,
      sumaAseg: 10000,
      hcmPlan: { codProd: '1007', codPlan: '01', revplan: '01', nombrePlan: 'Plan A', prima: 120, sumaAseg: 10000 },
      asegurados: [{ codParent: '0002', fechanac: '1990-05-05', prima: 120 }],
      coberturas: [{ codCobert: '8064', descCobert: 'HCM', sumaAsegCob: 10000, primaCob: 120 }]
    });

    expect(res.success).toBe(true);
    expect(res.data.resumeToken).toBeTruthy();
    expect(res.data.resumeUrl).toContain('/emitir/');
  });

  test('[S011-PORT] getQuoteForResume debe cubrir los 6 estados de la máquina de estados', async () => {
    const token = signQuoteResumeToken({ codCoti: 90, codProd: '1007', email: 'a@b.com' });

    // 1. INVALID_TOKEN
    const invalidRes = await getQuoteForResume('no-valido');
    expect(invalidRes).toMatchObject({ resumeState: 'INVALID_TOKEN', emittable: false });

    // 2. READY_TO_EMIT
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1007',
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: null,
        hcmPlan: { nombrePlan: 'Plan A' }
      }
    });
    const readyRes = await getQuoteForResume(token);
    expect(readyRes).toMatchObject({ resumeState: 'READY_TO_EMIT', emittable: true, validityDays: 10 });
    expect(readyRes.quote.codCoti).toBe(90);

    // 3. EXPIRED (> 10 días)
    const hace12Dias = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString();
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1007',
        stscot: 'VAL',
        fechaCrea: hace12Dias,
        idepol: null,
        hcmPlan: { nombrePlan: 'Plan A' }
      }
    });
    const expiredRes = await getQuoteForResume(token);
    expect(expiredRes).toMatchObject({ resumeState: 'EXPIRED', emittable: false });

    // 4. IN_REVIEW
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1007',
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: 7001,
        prima: 100
      }
    });
    Portal.getPolicyReceiptInfoByIdepol.mockResolvedValueOnce({
      data: { IDEPOL: 7001, STSPOL: 'VAL', STSREC: null, NUMID: '19876543' }
    });
    const reviewRes = await getQuoteForResume(token);
    expect(reviewRes).toMatchObject({ resumeState: 'IN_REVIEW', emittable: false });
    expect(reviewRes.emission.estatus).toBe('PRO');

    // 5. PENDING_PAYMENT
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1010',
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: 7002,
        prima: 50
      }
    });
    Portal.getPolicyReceiptInfoByIdepol.mockResolvedValueOnce({
      data: { IDEPOL: 7002, STSPOL: 'ACT', STSREC: 'ACT', NUMPOL: 123, NUMREC: 456, CODREC: 'REC', CODOFIEMI: '100101', NUMID: '19876543', TIPOID: 'V' }
    });
    const pendingRes = await getQuoteForResume(token);
    expect(pendingRes).toMatchObject({ resumeState: 'PENDING_PAYMENT', emittable: false });
    expect(pendingRes.emission.estatus).toBe('PEP');

    // 6. ALREADY_PAID
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1010',
        stscot: 'EMI',
        fechaCrea: new Date().toISOString(),
        idepol: 7003,
        prima: 50
      }
    });
    Portal.getPolicyReceiptInfoByIdepol.mockResolvedValueOnce({
      data: { IDEPOL: 7003, STSPOL: 'ACT', STSREC: 'COB', NUMID: '19876543' }
    });
    const paidRes = await getQuoteForResume(token);
    expect(paidRes).toMatchObject({ resumeState: 'ALREADY_PAID', emittable: false });
    expect(paidRes.emission.estatus).toBe('PAG');
  });

  test('[S012-PORT] emitPolicyDetails debe ser idempotente y rechazar cotizaciones vencidas', async () => {
    Portal.getQuoteHeaderByCodCoti.mockResolvedValueOnce({
      found: true,
      data: { CODCOTI: 60, CODCOTI_REF: '1007-60', CODPROD: '1007', IDEPOL: 8888, STSCOT: 'VAL', PRIMA: 90 }
    });
    Portal.getPolicyReceiptInfoByIdepol.mockResolvedValueOnce({
      data: { IDEPOL: 8888, NUMPOL: 444, STSPOL: 'ACT', STSREC: 'ACT', TIPOID: 'V', NUMID: '19876543' }
    });

    const reused = await emitPolicyDetails({
      codCoti: 60,
      asegurados: [{ nroase: 1, numid: '19876543' }],
      coberturas: [{ codcobert: 'BASIC', sumaaseg: 1000, prima: 90 }]
    });
    expect(reused.data.reutilizada).toBe(true);
    expect(reused.data.idepol).toBe(8888);
    expect(Portal.emitPolicy).not.toHaveBeenCalled();

    const hace15Dias = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
    Portal.getQuoteHeaderByCodCoti.mockResolvedValueOnce({
      found: true,
      data: { CODCOTI: 61, CODPROD: '1007', IDEPOL: null, STSCOT: 'VAL', FECHACREA: hace15Dias }
    });

    await expect(
      emitPolicyDetails({
        codCoti: 61,
        asegurados: [{ nroase: 1, numid: '19876543' }],
        coberturas: [{ codcobert: 'BASIC', sumaaseg: 1000, prima: 90 }]
      })
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('vencida') });
    expect(Portal.emitPolicy).not.toHaveBeenCalled();
  });

  test('[S013-PORT] resendQuoteResumeLink debe generar enlace, enviar correo solo bajo demanda y validar estado', async () => {
    // 1. Vigente con sendEmail: false -> no invoca mailer
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1007',
        nombreAseg: 'MARIA',
        email: 'maria@correo.com',
        prima: 120,
        sumaAseg: 10000,
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: null,
        hcmPlan: { nombrePlan: 'Plan A' }
      }
    });
    const linkOnly = await resendQuoteResumeLink({ codCoti: 90, sendEmail: false });
    expect(linkOnly.resumeToken).toBeTruthy();
    expect(linkOnly.resumeUrl).toContain('/portal/emitir/');
    expect(linkOnly.emailSent).toBe(false);
    expect(sendQuoteResumeEmail).not.toHaveBeenCalled();

    // 2. Vigente con sendEmail: true -> invoca sendQuoteResumeEmail
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 90,
        codCotiRef: '1007-90',
        codProd: '1007',
        nombreAseg: 'MARIA',
        email: 'maria@correo.com',
        prima: 120,
        sumaAseg: 10000,
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: null,
        hcmPlan: { nombrePlan: 'Plan A' }
      }
    });
    const linkWithMail = await resendQuoteResumeLink({ codCoti: 90, sendEmail: true });
    expect(linkWithMail.emailSent).toBe(true);
    expect(sendQuoteResumeEmail).toHaveBeenCalledTimes(1);

    // 3. No encontrada -> 404
    Portal.getAnyQuoteById.mockResolvedValueOnce({ found: false, data: null });
    await expect(resendQuoteResumeLink({ codCoti: 999 }))
      .rejects.toMatchObject({ statusCode: 404 });

    // 4. Ya emitida -> 409
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: { codCoti: 91, codProd: '1007', idepol: 5000, stscot: 'VAL', fechaCrea: new Date().toISOString() }
    });
    await expect(resendQuoteResumeLink({ codCoti: 91 }))
      .rejects.toMatchObject({ statusCode: 409 });

    // 5. Vencida (>10 días) -> 400
    const hace12Dias = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString();
    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: { codCoti: 92, codProd: '1007', idepol: null, stscot: 'VAL', fechaCrea: hace12Dias }
    });
    await expect(resendQuoteResumeLink({ codCoti: 92 }))
      .rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('vencida') });
  });

  test('[S014-PORT] sendQuoteEmailByResumeToken debe adjuntar PDF válido y rechazar PDF inválido o token inválido', async () => {
    const token = signQuoteResumeToken({ codCoti: 95, codProd: '1007', email: 'cliente@correo.com' });
    const validPdfBase64 = Buffer.from('%PDF-1.4\n%test\n').toString('base64');

    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 95,
        codCotiRef: '1007-95',
        codProd: '1007',
        nombreAseg: 'CARLOS',
        email: 'cliente@correo.com',
        prima: 140,
        sumaAseg: 15000,
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: null,
        hcmPlan: { nombrePlan: 'Plan Oro' }
      }
    });

    const okRes = await sendQuoteEmailByResumeToken({
      token,
      pdfBase64: `data:application/pdf;base64,${validPdfBase64}`,
      pdfFilename: 'cotizacion-1007-95.pdf'
    });
    expect(okRes.emailSent).toBe(true);
    expect(okRes.hasAttachment).toBe(true);
    expect(sendQuoteResumeEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'cliente@correo.com',
        pdfFilename: 'cotizacion-1007-95.pdf',
        pdfBuffer: expect.any(Buffer)
      })
    );

    await expect(
      sendQuoteEmailByResumeToken({ token: 'token-malo' })
    ).rejects.toMatchObject({ statusCode: 401 });

    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: {
        codCoti: 95,
        codProd: '1007',
        email: 'cliente@correo.com',
        stscot: 'VAL',
        fechaCrea: new Date().toISOString(),
        idepol: null
      }
    });
    await expect(
      sendQuoteEmailByResumeToken({
        token,
        pdfBase64: Buffer.from('NO_ES_PDF').toString('base64')
      })
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('PDF') });

    Portal.getAnyQuoteById.mockResolvedValueOnce({
      found: true,
      data: { codCoti: 95, codProd: '1007', email: 'cliente@correo.com', idepol: 4001 }
    });
    await expect(sendQuoteEmailByResumeToken({ token }))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  test('[S015-PORT] requestPendingQuotesByEmail debe enviar digest con enlaces, responder neutro sin resultados y aplicar cooldown', async () => {
    Portal.getValidPendingQuotesByEmail.mockResolvedValueOnce({
      data: [
        {
          codCoti: 101,
          codCotiRef: '1007-101',
          codProd: '1007',
          producto: 'Salud HCM',
          nombreAseg: 'ANA PEREZ',
          email: 'ana@correo.com',
          nombrePlan: 'Plan A',
          prima: 120,
          sumaAseg: 10000,
          stscot: 'VAL',
          fechaCrea: new Date().toISOString()
        }
      ]
    });

    const first = await requestPendingQuotesByEmail({ email: 'ana@correo.com' });
    expect(first.requested).toBe(true);
    expect(first.outcome).toBe('EMAIL_SENT');
    expect(first.emailSent).toBe(true);
    expect(first.validityDays).toBe(10);
    expect(sendPendingQuotesDigestEmail).toHaveBeenCalledTimes(1);
    expect(sendPendingQuotesDigestEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ana@correo.com',
        quotes: [expect.objectContaining({ codCotiRef: '1007-101', resumeUrl: expect.stringContaining('/portal/emitir/') })]
      })
    );

    // Cooldown activo para el mismo correo
    await expect(
      requestPendingQuotesByEmail({ email: 'ana@correo.com' })
    ).rejects.toMatchObject({ statusCode: 429 });

    // Correo sin vigentes pero con última cotización vencida: informa en portal sin mandar correo ni consumir cooldown
    sendPendingQuotesDigestEmail.mockClear();
    Portal.getValidPendingQuotesByEmail.mockResolvedValueOnce({ data: [] });
    Portal.getLatestExpiredQuoteByEmail.mockResolvedValueOnce({
      data: {
        codCoti: 88,
        codCotiRef: '1007-88',
        codProd: '1007',
        producto: 'Salud HCM',
        nombrePlan: 'Plan A',
        fechaCrea: '2026-12-29T12:00:00',
        stscot: 'VEN'
      }
    });
    const expiredOnlyRes = await requestPendingQuotesByEmail({ email: 'vencida@correo.com' });
    expect(expiredOnlyRes).toMatchObject({
      requested: true,
      outcome: 'ONLY_EXPIRED',
      emailSent: false,
      validityDays: 10,
      latestExpiredQuote: {
        codCoti: 88,
        codCotiRef: '1007-88',
        producto: 'Salud HCM',
        fechaTexto: 'martes 29 de diciembre'
      }
    });
    expect(expiredOnlyRes.message).toContain('La cotización del martes 29 de diciembre se encuentra vencida');
    expect(sendPendingQuotesDigestEmail).not.toHaveBeenCalled();

    // Otro correo sin cotizaciones vigentes ni vencidas responde neutro y no envía correo
    sendPendingQuotesDigestEmail.mockClear();
    Portal.getValidPendingQuotesByEmail.mockResolvedValueOnce({ data: [] });
    Portal.getLatestExpiredQuoteByEmail.mockResolvedValueOnce({ data: null });
    const emptyRes = await requestPendingQuotesByEmail({ email: 'sin.coti@correo.com' });
    expect(emptyRes).toMatchObject({
      requested: true,
      outcome: 'NO_QUOTES',
      emailSent: false
    });
    expect(emptyRes.message).toContain('No encontramos ninguna cotización asociada');
    expect(sendPendingQuotesDigestEmail).not.toHaveBeenCalled();

    // Correo inválido
    await expect(
      requestPendingQuotesByEmail({ email: 'invalido' })
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
