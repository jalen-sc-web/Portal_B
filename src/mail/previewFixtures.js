import { buildFrontendUrl } from "./mailConfig.js";
import { buildPendingQuotesGroups } from "./index.js";

export const PREVIEW_TEMPLATE_LIST = [
  {
    key: "password-reset",
    label: "Recuperación de contraseña",
    description: "Enlace firmado de restablecimiento de clave con vigencia de 72 horas.",
  },
  {
    key: "welcome-credentials",
    label: "Bienvenida y credenciales (nuevo usuario)",
    description: "Correo enviado al confirmar el pago cuando se crea un usuario nuevo en el portal.",
  },
  {
    key: "payment-confirmed",
    label: "Pago confirmado (usuario existente)",
    description: "Correo enviado cuando el asegurado ya tiene una cuenta activa en el portal.",
  },
  {
    key: "quote-resume",
    label: "Cotización individual (con PDF adjunto)",
    description: "Resumen de una cotización específica con enlace firmado y aviso de PDF adjunto.",
  },
  {
    key: "pending-quotes-digest",
    label: "Resumen de cotizaciones vigentes (agrupadas)",
    description: "Tablas compactas separadas por producto con fecha legible en español.",
  },
];

export const getPreviewFixture = (templateKey) => {
  const meta = PREVIEW_TEMPLATE_LIST.find((item) => item.key === templateKey);
  if (!meta) {
    return null;
  }

  switch (templateKey) {
    case "password-reset": {
      const resetUrl = buildFrontendUrl("?reset_token=demo-reset-token-2026");
      return {
        ...meta,
        data: {
          subject: "Recuperación de Contraseña - Seguros Constitución",
          preheader: "Restablece tu contraseña de acceso al Portal del Asegurado.",
          nombre: "María Alejandra Pérez",
          resetUrl,
          fallbackUrl: resetUrl,
        },
      };
    }

    case "welcome-credentials": {
      const loginUrl = buildFrontendUrl("/login");
      return {
        ...meta,
        data: {
          subject: "Tu usuario del Portal del Asegurado - Seguros Constitución",
          preheader: "Tu póliza está activa y tu cuenta del portal ya fue creada.",
          nombre: "Carlos Eduardo Gómez",
          codCotiRef: "1007-1124",
          producto: "Salud HCM",
          username: "V18456789",
          tempPassword: "V18456789",
          credentialRows: [
            { label: "Usuario", value: "V18456789", isCode: false },
            { label: "Contraseña temporal", value: "V18456789", isCode: true },
          ],
          loginUrl,
          fallbackUrl: loginUrl,
          fallbackLabel: "Enlace directo:",
        },
      };
    }

    case "payment-confirmed": {
      const loginUrl = buildFrontendUrl("/login");
      return {
        ...meta,
        data: {
          subject: "Pago confirmado de tu póliza - Seguros Constitución",
          preheader: "Confirmamos el pago de tu nueva póliza.",
          nombre: "Ana Sofía Morales",
          codCotiRef: "1010-1138",
          producto: "Servicios Funerarios",
          policyRows: [
            { label: "Producto", value: "Servicios Funerarios", isCode: false },
            { label: "Referencia", value: "1010-1138", isCode: false },
          ],
          loginUrl,
          fallbackUrl: loginUrl,
          fallbackLabel: "Enlace directo:",
        },
      };
    }

    case "quote-resume": {
      const resumeUrl = buildFrontendUrl("/emitir/demo-quote-token-hcm-2026");
      return {
        ...meta,
        data: {
          subject: "Continúa la emisión de tu cotización 1007-1124 - Seguros Constitución",
          preheader: "Continúa la emisión de tu cotización 1007-1124.",
          nombre: "José Luis Ramírez",
          codCotiRef: "1007-1124",
          producto: "Salud HCM",
          nombrePlan: "CONSTISALUD $20.000 (EMI CON DEDUCIBLE 100)",
          sumaFmt: "USD 20,000.00",
          primaFmt: "USD 315.00",
          validityDays: 10,
          hasPdf: true,
          quoteRows: [
            { label: "Referencia", value: "1007-1124", isCode: false },
            { label: "Producto", value: "Salud HCM", isCode: false },
            {
              label: "Plan",
              value: "CONSTISALUD $20.000 (EMI CON DEDUCIBLE 100)",
              isCode: false,
            },
            { label: "Suma asegurada", value: "USD 20,000.00", isCode: false },
            { label: "Prima total", value: "USD 315.00", isCode: false },
          ],
          resumeUrl,
          fallbackUrl: resumeUrl,
        },
      };
    }

    case "pending-quotes-digest": {
      const sampleDate = "2026-12-29T12:00:00";
      const sampleQuotes = [
        {
          codCotiRef: "1007-1124",
          codProd: "1007",
          producto: "Salud HCM",
          nombrePlan: "CONSTISALUD $20.000 (EMI CON DEDUCIBLE 100)",
          prima: 315,
          sumaAseg: 20000,
          daysLeft: 10,
          fechaCrea: sampleDate,
          resumeUrl: buildFrontendUrl("/emitir/demo-hcm-1124"),
        },
        {
          codCotiRef: "1007-1107",
          codProd: "1007",
          producto: "Salud HCM",
          nombrePlan: "CONSTISALUD $50.000 (SIN DEDUCIBLE)",
          prima: 540,
          sumaAseg: 50000,
          daysLeft: 8,
          fechaCrea: "2026-12-27T12:00:00",
          resumeUrl: buildFrontendUrl("/emitir/demo-hcm-1107"),
        },
        {
          codCotiRef: "1010-1138",
          codProd: "1010",
          producto: "Servicios Funerarios",
          nombrePlan: "1.000$ TITULAR SOLO SERVFUNER",
          prima: 21,
          sumaAseg: 1000,
          daysLeft: 10,
          fechaCrea: sampleDate,
          resumeUrl: buildFrontendUrl("/emitir/demo-fun-1138"),
        },
        {
          codCotiRef: "1010-1060",
          codProd: "1010",
          producto: "Servicios Funerarios",
          nombrePlan: "3.000$ GRUPO FAMILIAR 6 INTEGRANTES SERVFUNER",
          prima: 122,
          sumaAseg: 3000,
          daysLeft: 1,
          fechaCrea: "2026-12-20T12:00:00",
          resumeUrl: buildFrontendUrl("/emitir/demo-fun-1060"),
        },
      ];

      return {
        ...meta,
        data: {
          subject: "Tus cotizaciones vigentes listas para emitir - Seguros Constitución",
          preheader: "Revisa tus cotizaciones vigentes y continúa la emisión en línea.",
          cardMaxWidth: "680px",
          nombre: "María Alejandra Pérez",
          validityDays: 10,
          groups: buildPendingQuotesGroups(sampleQuotes, 10),
        },
      };
    }

    default:
      return null;
  }
};

export default {
  PREVIEW_TEMPLATE_LIST,
  getPreviewFixture,
};
