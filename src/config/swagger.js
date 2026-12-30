/**
 * Especificación OpenAPI 3.0 para Portal del Asegurado (Portal B)
 */

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Portal del Asegurado - Backend API",
    version: "1.0.0",
    description:
      "Documentación interactiva de la API REST del Portal del Asegurado integrada con la base de datos de Acsel.",
  },
  servers: [
    {
      url: "http://localhost:5610",
      description: "Servidor Local (Desarrollo)",
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description:
          "Ingrese el token JWT obtenido en /login con el formato: Bearer <token>",
      },
      recoveryKeyAuth: {
        type: "apiKey",
        in: "header",
        name: "x-recovery-key",
        description:
          "Llave secreta de rescate configurada en ADMIN_RECOVERY_KEY del .env",
      },
    },
  },
  paths: {
    "/apixportal/api/v1/auth/login": {
      post: {
        tags: ["Autenticación"],
        summary: "Iniciar sesión y obtener token JWT",
        description:
          "Valida credenciales con hash bcrypt contra la base de datos. Si CAMBIOCLV es S, retorna un token temporal de 15 minutos para forzar el cambio en /set-password.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["username", "password"],
                properties: {
                  username: { type: "string", example: "admin" },
                  password: { type: "string", example: "123456" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Acceso exitoso o requerimiento de cambio de clave.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    requireChange: { type: "boolean", example: false },
                    token: {
                      type: "string",
                      example: "eyJhbGciOiJIUzI1NiIsIn...",
                    },
                    expiresIn: {
                      type: "integer",
                      example: 28800,
                      description: "Tiempo de vida del token en segundos",
                    },
                    data: {
                      type: "object",
                      properties: {
                        username: { type: "string", example: "admin" },
                        nombre: {
                          type: "string",
                          example: "Administrador Portal",
                        },
                        role: { type: "string", example: "ADMIN" },
                      },
                    },
                    message: { type: "string", example: "Acceso exitoso." },
                  },
                },
              },
            },
          },
          401: {
            description: "Credenciales inválidas.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/refresh-token": {
      post: {
        tags: ["Autenticación"],
        summary: "Renovar sesión (Token Refresh)",
        security: [{ bearerAuth: [] }],
        description:
          "Permite renovar el token antes de su expiración. Revoca el token actual y emite uno nuevo con TTL completo.",
        responses: {
          200: {
            description: "Token renovado exitosamente.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    token: {
                      type: "string",
                      example: "eyJhbGciOiJIUzI1NiIsIn...",
                    },
                    expiresIn: { type: "integer", example: 28800 },
                    data: {
                      type: "object",
                      properties: {
                        username: { type: "string", example: "admin" },
                        nombre: {
                          type: "string",
                          example: "Administrador Portal",
                        },
                        role: { type: "string", example: "ADMIN" },
                      },
                    },
                    message: {
                      type: "string",
                      example: "Token renovado exitosamente.",
                    },
                  },
                },
              },
            },
          },
          401: {
            description: "Token inválido o usuario inactivo.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/me": {
      get: {
        tags: ["Autenticación"],
        summary: "Obtener datos del usuario autenticado",
        security: [{ bearerAuth: [] }],
        description:
          "Retorna el perfil y estado de la sesión actual validando el token Bearer.",
        responses: {
          200: {
            description: "Datos del usuario.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        username: { type: "string", example: "admin" },
                        nombre: {
                          type: "string",
                          example: "Administrador Portal",
                        },
                        role: { type: "string", example: "ADMIN" },
                        requireChange: { type: "boolean", example: false },
                        status: { type: "string", example: "ACT" },
                      },
                    },
                  },
                },
              },
            },
          },
          401: {
            description: "No autorizado / Token ausente o inválido.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/logout": {
      post: {
        tags: ["Autenticación"],
        summary: "Cerrar sesión e invalidar token",
        security: [{ bearerAuth: [] }],
        description:
          "Invalida el token actual en la lista negra (blocklist) del servidor para impedir su reutilización.",
        responses: {
          200: {
            description: "Sesión finalizada exitosamente.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    message: {
                      type: "string",
                      example: "Sesión cerrada exitosamente. Token invalidado.",
                    },
                  },
                },
              },
            },
          },
          401: {
            description: "Token inválido o ya revocado.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/forgot-password": {
      post: {
        tags: ["Recuperación de Contraseña"],
        summary: "Solicitar enlace de recuperación de contraseña por correo (Token 72h)",
        description: "Envía un correo electrónico con un enlace seguro y token JWT con vigencia de 72 horas para restablecer la contraseña.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email"],
                properties: {
                  email: { type: "string", example: "admin@constitucion.com", description: "Correo electrónico o nombre de usuario registrado" }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Enlace enviado o respuesta neutral de seguridad.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    message: { type: "string", example: "Se ha enviado un enlace de recuperación a su correo electrónico. Válido por 72 horas." }
                  }
                }
              }
            }
          },
          400: {
            description: "Parámetro de correo inválido o usuario sin correo registrado."
          }
        }
      }
    },
    "/apixportal/api/v1/auth/verify-reset-token": {
      post: {
        tags: ["Recuperación de Contraseña"],
        summary: "Verificar validez de token de recuperación de 72 horas",
        description: "Verifica que el token de recuperación no haya expirado y no se encuentre en la lista de revocación.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["token"],
                properties: {
                  token: { type: "string", example: "eyJhbGciOiJIUzI1NiIsIn..." }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Token válido.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        valid: { type: "boolean", example: true },
                        username: { type: "string", example: "admin" },
                        nombre: { type: "string", example: "Administrador Portal" },
                        email: { type: "string", example: "admin@constitucion.com" }
                      }
                    },
                    message: { type: "string", example: "Token de recuperación válido." }
                  }
                }
              }
            }
          },
          401: {
            description: "Token inválido, expirado o ya revocado."
          }
        }
      }
    },
    "/apixportal/api/v1/auth/reset-password": {
      post: {
        tags: ["Recuperación de Contraseña"],
        summary: "Restablecer contraseña usando token de 72h e iniciar sesión",
        description: "Valida el token de recuperación de 72 horas, actualiza la contraseña con hash bcrypt en la BD (fijando CAMBIOCLV = 'N'), invalida el token de recuperación y emite un token JWT definitivo con sesión activa.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["token", "newPassword"],
                properties: {
                  token: { type: "string", example: "eyJhbGciOiJIUzI1NiIsIn..." },
                  newPassword: { type: "string", example: "MiNuevaClaveSegura2026!" }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: "Contraseña restablecida exitosamente y sesión iniciada.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    token: { type: "string", example: "eyJhbGciOiJIUzI1NiIsIn..." },
                    expiresIn: { type: "integer", example: 28800 },
                    data: {
                      type: "object",
                      properties: {
                        username: { type: "string", example: "admin" },
                        nombre: { type: "string", example: "Administrador Portal" },
                        role: { type: "string", example: "ADMIN" },
                        email: { type: "string", example: "admin@constitucion.com" }
                      }
                    },
                    message: { type: "string", example: "Contraseña restablecida exitosamente. Sesión iniciada." }
                  }
                }
              }
            }
          },
          400: {
            description: "Contraseña menor a 6 caracteres o token faltante."
          },
          401: {
            description: "Token inválido, expirado o ya utilizado."
          }
        }
      }
    },
    "/apixportal/api/v1/auth/update-password": {
      post: {
        tags: ["Autenticación"],
        summary: "Actualizar contraseña del usuario con clave anterior",
        security: [{ bearerAuth: [] }],
        description:
          "Actualiza la contraseña del usuario previa validación de la contraseña actual. Requiere token Bearer.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["currentPassword", "newPassword"],
                properties: {
                  username: {
                    type: "string",
                    example: "admin",
                    description: "Opcional si viene en el token JWT",
                  },
                  currentPassword: { type: "string", example: "123456" },
                  newPassword: {
                    type: "string",
                    example: "nueva_clave_segura_2026",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Clave actualizada exitosamente.",
          },
          400: {
            description:
              "Datos faltantes o contraseña nueva menor a 6 caracteres.",
          },
          401: {
            description: "Token inválido o contraseña actual incorrecta.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/set-password": {
      post: {
        tags: ["Autenticación"],
        summary:
          "Establecer nueva contraseña desde sesión activa (sin clave anterior)",
        security: [{ bearerAuth: [] }],
        description:
          "Permite definir una nueva contraseña sin suministrar la anterior. Utilizado para usuarios recién creados con clave temporal o cuando CAMBIOCLV es S. Emite un token definitivo con CAMBIOCLV = N.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["newPassword"],
                properties: {
                  newPassword: {
                    type: "string",
                    example: "MiClaveNuevaDefinitiva123#",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description:
              "Contraseña establecida exitosamente. Retorna token definitivo.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    token: {
                      type: "string",
                      example: "eyJhbGciOiJIUzI1NiIsIn...",
                    },
                    expiresIn: { type: "integer", example: 28800 },
                    message: {
                      type: "string",
                      example: "Contraseña establecida exitosamente.",
                    },
                  },
                },
              },
            },
          },
          400: {
            description: "Contraseña menor a 6 caracteres.",
          },
          401: {
            description: "Token inválido o sesión expirada.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/admin/create-user": {
      post: {
        tags: ["Administración de Usuarios"],
        summary: "Crear nuevo usuario con clave temporal",
        security: [{ bearerAuth: [] }],
        description:
          "Permite a un usuario con rol ADMIN dar de alta a un nuevo usuario (ej. ASEGURADO o ADMIN). Se le asigna una clave temporal y CAMBIOCLV = S para que en su primer inicio de sesión deba cambiarla obligatoriamente.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["username", "nombre"],
                properties: {
                  username: {
                    type: "string",
                    example: "V12345678",
                    description: "Cédula o login del usuario",
                  },
                  nombre: { type: "string", example: "Juan Pérez" },
                  role: {
                    type: "string",
                    example: "ASEGURADO",
                    description: "Rol asignado (ej. ASEGURADO o ADMIN)",
                  },
                  tempPassword: {
                    type: "string",
                    example: "ClaveTemp123#",
                    description:
                      "Opcional. Si se omite, el backend genera una aleatoria",
                  },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: "Usuario creado exitosamente.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        username: { type: "string", example: "V12345678" },
                        nombre: { type: "string", example: "Juan Pérez" },
                        role: { type: "string", example: "ASEGURADO" },
                        tempPassword: {
                          type: "string",
                          example: "ClaveTemp123#",
                        },
                      },
                    },
                    message: {
                      type: "string",
                      example:
                        "Usuario creado exitosamente con clave temporal.",
                    },
                  },
                },
              },
            },
          },
          400: {
            description: "El usuario ya existe o datos incompletos.",
          },
          403: {
            description: "Acceso denegado: se requiere rol ADMIN.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/admin/reset-password": {
      post: {
        tags: ["Administración de Usuarios"],
        summary: "Reseteo administrativo de clave a otro usuario",
        security: [{ bearerAuth: [] }],
        description:
          "Permite a un usuario con rol ADMIN asignar una clave temporal a otro usuario. La cuenta queda configurada con CAMBIOCLV = S para forzar el cambio en su próximo inicio de sesión.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["targetUsername"],
                properties: {
                  targetUsername: {
                    type: "string",
                    example: "jperez",
                    description:
                      "Nombre de usuario al que se le cambiará la clave",
                  },
                  tempPassword: {
                    type: "string",
                    example: "TempKey#2026",
                    description:
                      "Opcional. Si se omite, el backend genera una clave aleatoria segura",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description:
              "Contraseña reseteada exitosamente. Devuelve la clave temporal asignada.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    targetUsername: { type: "string", example: "jperez" },
                    tempPassword: { type: "string", example: "xK9#mQ2$aP" },
                    message: {
                      type: "string",
                      example:
                        "Contraseña reseteada exitosamente. El usuario deberá cambiarla obligatoriamente al iniciar sesión.",
                    },
                  },
                },
              },
            },
          },
          403: {
            description: "Acceso denegado: el usuario no tiene rol ADMIN.",
          },
          404: {
            description: "Usuario destino no encontrado.",
          },
        },
      },
    },
    "/apixportal/api/v1/auth/system/override-password": {
      post: {
        tags: ["Rescate de Emergencia"],
        summary: "Sobreescritura de clave por llave maestra (Break-Glass)",
        security: [{ recoveryKeyAuth: [] }],
        description:
          "Endpoint de emergencia para recuperar acceso al administrador o a cualquier cuenta cuando se han perdido las credenciales. Requiere el encabezado x-recovery-key con el valor configurado en ADMIN_RECOVERY_KEY del .env.",
        parameters: [
          {
            name: "x-recovery-key",
            in: "header",
            required: true,
            schema: {
              type: "string",
              example:
                "clave_maestra_de_rescate_emergencia_minimo_16_caracteres",
            },
            description: "Llave secreta de rescate",
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["username", "newPassword"],
                properties: {
                  username: { type: "string", example: "admin" },
                  newPassword: {
                    type: "string",
                    example: "NuevaClaveAdmin2026!",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Contraseña sobreescrita exitosamente.",
          },
          401: {
            description: "Llave de recuperación inválida o ausente.",
          },
          503: {
            description:
              "ADMIN_RECOVERY_KEY no está configurada en el servidor.",
          },
        },
      },
    },
    "/apixportal/api/v1/portal/search-owner": {
      post: {
        tags: ["Titulares (Portal)"],
        summary: "Consultar titular en Acsel por documento de identidad",
        security: [{ bearerAuth: [] }],
        description:
          "Realiza una consulta consolidada con JOIN a las tablas de Acsel (CLIENTE, TERCERO, PAIS, ESTADO, CIUDAD, MUNICIPIO, ZONA_POSTAL).",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["tipoid", "numid"],
                properties: {
                  tipoid: {
                    type: "string",
                    example: "V",
                    description: "Tipo de documento: V, E, J, G",
                  },
                  numid: {
                    type: "integer",
                    example: 12345678,
                    description: "Número de cédula o identificación",
                  },
                  dvid: {
                    type: "integer",
                    example: 0,
                    description: "Dígito verificador (opcional, por defecto 0)",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description:
              "Titular encontrado con datos completos y descripciones geográficas.",
          },
          404: {
            description: "Titular no encontrado en la base de datos de Acsel.",
          },
          401: {
            description: "No autorizado / Token ausente o expirado.",
          },
        },
      },
    },
    "/apixportal/api/v1/valrep/country": {
      get: {
        tags: ["Catálogos (Valrep)"],
        summary: "Obtener catálogo de países",
        description:
          "Retorna la lista de países desde LOCALCONSSEG.PAIS con respuesta en caché en memoria.",
        responses: {
          200: {
            description: "Lista de países obtenida exitosamente.",
          },
        },
      },
    },
    "/apixportal/api/v1/valrep/state": {
      get: {
        tags: ["Catálogos (Valrep)"],
        summary: "Obtener catálogo de estados",
        description:
          "Retorna los estados para un país específico desde LOCALCONSSEG.ESTADO.",
        parameters: [
          {
            name: "codpais",
            in: "query",
            required: true,
            schema: { type: "string", example: "001" },
            description: "Código del país",
          },
        ],
        responses: {
          200: {
            description: "Lista de estados.",
          },
          400: {
            description: "Parámetro codpais faltante.",
          },
        },
      },
    },
    "/apixportal/api/v1/valrep/city": {
      get: {
        tags: ["Catálogos (Valrep)"],
        summary: "Obtener catálogo de ciudades",
        description:
          "Retorna las ciudades para un país y estado específicos desde LOCALCONSSEG.CIUDAD.",
        parameters: [
          {
            name: "codpais",
            in: "query",
            required: true,
            schema: { type: "string", example: "001" },
          },
          {
            name: "codestado",
            in: "query",
            required: true,
            schema: { type: "string", example: "01" },
          },
        ],
        responses: {
          200: {
            description: "Lista de ciudades.",
          },
        },
      },
    },
    "/apixportal/api/v1/valrep/municipality": {
      get: {
        tags: ["Catálogos (Valrep)"],
        summary: "Obtener catálogo de municipios",
        description:
          "Retorna los municipios según país, estado y ciudad desde LOCALCONSSEG.MUNICIPIO.",
        parameters: [
          {
            name: "codpais",
            in: "query",
            required: true,
            schema: { type: "string", example: "001" },
          },
          {
            name: "codestado",
            in: "query",
            required: true,
            schema: { type: "string", example: "01" },
          },
          {
            name: "codciudad",
            in: "query",
            required: true,
            schema: { type: "string", example: "01" },
          },
        ],
        responses: {
          200: {
            description: "Lista de municipios.",
          },
        },
      },
    },
    "/apixportal/api/v1/valrep/lval": {
      get: {
        tags: ["Catálogos (Valrep)"],
        summary: "Obtener lista de valores (LVAL)",
        description:
          "Retorna los valores de un catálogo según su categoría (ej. SEXO, EDOCIVIL) desde LOCALCONSSEG.LVAL.",
        parameters: [
          {
            name: "tipolval",
            in: "query",
            required: true,
            schema: { type: "string", example: "SEXO" },
            description: "Categoría de la lista de valores",
          },
        ],
        responses: {
          200: {
            description: "Valores del catálogo.",
          },
        },
      },
    },
    "/apixportal/api/v1/portal/cotizaciones/{id}/enviar-enlace": {
      post: {
        tags: ["Cotizaciones"],
        summary: "Generar (y opcionalmente enviar por correo) el enlace firmado de emisión",
        security: [{ bearerAuth: [] }],
        description:
          "Valida que la cotización exista, no haya sido emitida (`IDEPOL IS NULL`) y esté vigente (≤ 10 días y `STSCOT != VEN`). Genera `resumeToken` y `resumeUrl` respetando `FRONTEND_BASE_PATH` (`/portal`). Solo envía correo SMTP cuando `sendEmail` es `true`.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Código interno numérico de la cotización (`CODCOTI`).",
            schema: { type: "integer", example: 90 },
          },
        ],
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  sendEmail: {
                    type: "boolean",
                    default: false,
                    example: false,
                    description:
                      "Si es true, envía el correo electrónico con el enlace (respetando EMAIL_WHITELIST). Por defecto es false.",
                  },
                  email: {
                    type: "string",
                    format: "email",
                    nullable: true,
                    example: "cliente@ejemplo.com",
                    description:
                      "Correo destino opcional; si se omite se usa el correo guardado en la cotización.",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Enlace generado (y enviado si `sendEmail: true`).",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        codCoti: { type: "integer", example: 90 },
                        codCotiRef: { type: "string", example: "1007-90" },
                        codProd: { type: "string", example: "1007" },
                        producto: { type: "string", example: "Salud HCM" },
                        resumeToken: { type: "string" },
                        resumeUrl: {
                          type: "string",
                          example: "http://localhost:4200/portal/emitir/eyJ...",
                        },
                        expiresIn: { type: "string", example: "10d" },
                        validityDays: { type: "integer", example: 10 },
                        emailSent: { type: "boolean", example: false },
                        emailBlocked: { type: "boolean", example: false },
                        emailReason: { type: "string", nullable: true },
                      },
                    },
                    message: {
                      type: "string",
                      example: "Enlace de emisión generado exitosamente.",
                    },
                  },
                },
              },
            },
          },
          400: {
            description:
              "ID inválido, cotización vencida (>10 días) o sin correo destino cuando `sendEmail: true`.",
          },
          401: { description: "No autorizado / Token ausente o inválido." },
          404: { description: "Cotización no encontrada." },
          409: {
            description: "La cotización ya fue emitida y no requiere enlace.",
          },
          429: {
            description: "Límite de tasa excedido (15 req / 15 min por IP).",
          },
        },
      },
    },
    "/apixportal/api/v1/portal/quotes/resume/{token}/send-email": {
      post: {
        tags: ["Cotizaciones"],
        summary: "Enviar por correo una cotización (con enlace y PDF adjunto opcional)",
        description:
          "Valida el token firmado (`purpose: quote_emission`), verifica que la cotización exista, no esté emitida (`409`) ni vencida (`400`, >10 días). Envía el correo únicamente a la dirección registrada en la cotización y adjunta el PDF si se envía `pdfBase64` válido (firma `%PDF-`, máx. 5 MB). Rate limit: 10 req / 15 min por IP.",
        parameters: [
          {
            name: "token",
            in: "path",
            required: true,
            schema: { type: "string" },
            description: "Token JWT firmado (`resumeToken`) devuelto al guardar la cotización.",
          },
        ],
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  pdfBase64: {
                    type: "string",
                    nullable: true,
                    description: "Contenido del PDF en base64 (con o sin prefijo data URI). Máximo 5 MB.",
                  },
                  pdfFilename: {
                    type: "string",
                    nullable: true,
                    example: "cotizacion-1007-90.pdf",
                  },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Resultado del envío por correo.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        codCoti: { type: "integer", example: 90 },
                        codCotiRef: { type: "string", example: "1007-90" },
                        emailSent: { type: "boolean", example: true },
                        emailBlocked: { type: "boolean", example: false },
                        emailReason: { type: "string", nullable: true },
                        hasAttachment: { type: "boolean", example: true },
                      },
                    },
                    message: { type: "string" },
                  },
                },
              },
            },
          },
          400: { description: "Token/cotización vencida, sin correo registrado o PDF inválido." },
          401: { description: "Token inválido." },
          404: { description: "Cotización no encontrada." },
          409: { description: "La cotización ya fue emitida." },
          429: { description: "Límite de tasa excedido." },
        },
      },
    },
    "/apixportal/api/v1/portal/quotes/request-resume-by-email": {
      post: {
        tags: ["Cotizaciones"],
        summary: "Solicitar por correo todas las cotizaciones pendientes y vigentes",
        description:
          "Busca todas las cotizaciones no emitidas (`IDEPOL IS NULL`) y vigentes (últimos 10 días, `STSCOT` en `VAL`/`ACT`) asociadas al correo indicado y envía un correo con un enlace individual firmado a `/portal/emitir/:token` para cada una (`outcome: EMAIL_SENT`). Si no hay vigentes pero sí cotizaciones vencidas, no envía correo y retorna `outcome: ONLY_EXPIRED` con los datos de la última cotización vencida (`latestExpiredQuote`) para informar en pantalla. Si no existen cotizaciones asociadas, no envía correo y retorna `outcome: NO_QUOTES` con mensaje explícito de no encontrado. Cooldown por correo al enviar (120 s por defecto) y rate limit 10 req / 15 min por IP.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email"],
                properties: {
                  email: { type: "string", format: "email", example: "cliente@correo.com" },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: "Solicitud procesada (`EMAIL_SENT`, `ONLY_EXPIRED` o `NO_QUOTES`).",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        requested: { type: "boolean", example: true },
                        outcome: {
                          type: "string",
                          enum: ["EMAIL_SENT", "ONLY_EXPIRED", "NO_QUOTES"],
                          example: "ONLY_EXPIRED",
                        },
                        emailSent: { type: "boolean", example: false },
                        validityDays: { type: "integer", example: 10 },
                        latestExpiredQuote: {
                          type: "object",
                          nullable: true,
                          properties: {
                            codCoti: { type: "integer", example: 1124 },
                            codCotiRef: { type: "string", example: "1007-1124" },
                            codProd: { type: "string", example: "1007" },
                            producto: { type: "string", example: "Salud HCM" },
                            nombrePlan: { type: "string", nullable: true, example: "CONSTISALUD $20.000" },
                            fechaCrea: { type: "string", nullable: true, example: "2026-12-15T14:20:00.000Z" },
                            fechaTexto: { type: "string", example: "martes 15 de diciembre" },
                          },
                        },
                        message: { type: "string" },
                      },
                    },
                    message: { type: "string" },
                  },
                },
              },
            },
          },
          400: { description: "Correo electrónico inválido." },
          429: { description: "Cooldown activo para este correo o límite por IP excedido." },
        },
      },
    },
    "/apixportal/api/v1/portal/quotes/resume/{token}": {
      get: {
        tags: ["Cotizaciones"],
        summary: "Consultar cotización para retomar emisión mediante token firmado (10 días)",
        description:
          "Valida un token JWT con propósito `quote_emission` (TTL por defecto de 10 días), resuelve automáticamente el producto (Salud HCM `1007` o Servicios Funerarios `1010`), verifica vencimiento (>10 días o `STSCOT = VEN`) y retorna el estado exacto del ciclo de vida en `data.resumeState` (`READY_TO_EMIT`, `EXPIRED`, `INVALID_TOKEN`, `IN_REVIEW`, `PENDING_PAYMENT`, `ALREADY_PAID`). Endpoint público con rate limit de 30 req / 15 min por IP.",
        parameters: [
          {
            name: "token",
            in: "path",
            required: true,
            description:
              "Token JWT firmado retornado en `data.resumeToken` al guardar la cotización (o generado por `createQuoteResumeLink`).",
            schema: {
              type: "string",
              example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
            },
          },
        ],
        responses: {
          200: {
            description:
              "Estado de la cotización evaluado correctamente. Revisar `data.resumeState` y `data.emittable` (`status` es `false` únicamente para `INVALID_TOKEN`).",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        resumeState: {
                          type: "string",
                          enum: [
                            "READY_TO_EMIT",
                            "EXPIRED",
                            "INVALID_TOKEN",
                            "IN_REVIEW",
                            "PENDING_PAYMENT",
                            "ALREADY_PAID",
                          ],
                          example: "READY_TO_EMIT",
                        },
                        emittable: { type: "boolean", example: true },
                        validityDays: { type: "integer", example: 10 },
                        quote: {
                          type: "object",
                          nullable: true,
                          description:
                            "Datos completos de la cotización en `READY_TO_EMIT` o resumen mínimo en `EXPIRED`, `IN_REVIEW`, `PENDING_PAYMENT` y `ALREADY_PAID`.",
                        },
                        emission: {
                          type: "object",
                          nullable: true,
                          description:
                            "Resumen de emisión/recibo cuando la cotización ya posee `IDEPOL` (`IN_REVIEW`, `PENDING_PAYMENT`, `ALREADY_PAID`).",
                        },
                        message: {
                          type: "string",
                          example: "Cotización vigente lista para continuar con la emisión.",
                        },
                      },
                    },
                    message: {
                      type: "string",
                      example: "Cotización vigente lista para continuar con la emisión.",
                    },
                  },
                },
              },
            },
          },
          429: {
            description: "Límite de tasa excedido (30 req / 15 min por IP).",
          },
        },
      },
    },
    "/apixportal/api/v1/emision/config": {
      get: {
        tags: ["Emisión y Pagos"],
        summary: "Obtener configuración pública de emisión y pagos",
        description:
          "Indica el modo activo de emisión (MOCK | ORACLE) y si la URL de pasarela de pago está configurada.",
        responses: {
          200: {
            description: "Configuración pública obtenida exitosamente.",
          },
        },
      },
    },
    "/apixportal/api/v1/emision/emitir": {
      post: {
        tags: ["Emisión y Pagos"],
        summary: "Emitir póliza web a partir de una cotización",
        description:
          "Genera la emisión (MOCK o ORACLE) a partir de una cotización existente en WEBPORTAL y retorna el recibo pendiente de pago junto con la URL de pasarela. Es idempotente: si la cotización ya posee `IDEPOL`, retorna la emisión existente con `reutilizada: true` sin duplicar la póliza.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["codCoti", "codProd", "holder", "asegurados"],
                properties: {
                  codCoti: { type: "number", example: 55 },
                  codProd: { type: "string", example: "1007", description: "1007=HCM, 1010=Funerario" },
                  holder: {
                    type: "object",
                    required: ["email"],
                    properties: {
                      email: { type: "string", format: "email", example: "asegurado@ejemplo.com" },
                      phone: { type: "string", example: "04121234567" },
                    },
                  },
                  asegurados: {
                    type: "array",
                    items: {
                      type: "object",
                      required: ["documentType", "documentNumber", "firstName", "lastName", "birthDate"],
                      properties: {
                        codParent: { type: "string", example: "0001" },
                        documentType: { type: "string", example: "V" },
                        documentNumber: { type: "string", example: "12345678" },
                        firstName: { type: "string", example: "María" },
                        lastName: { type: "string", example: "Pérez" },
                        sex: { type: "string", example: "Femenino" },
                        birthDate: { type: "string", example: "1992-05-10" },
                        civilStatus: { type: "string", example: "Soltero(a)" },
                        phone: { type: "string", example: "04121234567" },
                        state: { type: "string", example: "01" },
                        city: { type: "string", example: "01" },
                        municipality: { type: "string", example: "01" },
                        address: { type: "string", example: "Av. Principal" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          201: { description: "Emisión registrada con recibo pendiente de pago." },
          400: { description: "Datos de entrada inválidos, producto no habilitado o cotización vencida (>10 días)." },
          404: { description: "Cotización no encontrada." },
          422: { description: "Rechazo de negocio desde el core (ORA-20xxx)." },
          501: { description: "Procedure del core aún configurado como placeholder." },
        },
      },
    },
    "/apixportal/api/v1/emision/estado": {
      get: {
        tags: ["Emisión y Pagos"],
        summary: "Consultar estatus público de emisiones por cédula",
        description:
          "Consulta pública para la sección Reportar pago. Por privacidad expone únicamente estatus, producto, referencia, póliza/recibo, prima y fecha (sin datos personales).",
        parameters: [
          {
            name: "tipoid",
            in: "query",
            required: false,
            schema: { type: "string", example: "V" },
          },
          {
            name: "numid",
            in: "query",
            required: true,
            schema: { type: "string", example: "12345678" },
          },
        ],
        responses: {
          200: { description: "Lista de estatus de emisiones asociadas al documento." },
          400: { description: "Número de documento inválido." },
        },
      },
    },
    "/apixportal/api/v1/emision/{codEmi}/verificar-pago": {
      post: {
        tags: ["Emisión y Pagos"],
        summary: "Validar el estado de pago de una emisión",
        description:
          "Verifica en Oracle (CONSSEG.RECIBO) si el recibo asociado a la emisión tiene estatus COB. Si se confirma PAGADO, dispara el aprovisionamiento asíncrono de usuario.",
        parameters: [
          {
            name: "codEmi",
            in: "path",
            required: true,
            description: "Identificador de emisión (equivale a codCoti).",
            schema: { type: "number", example: 101 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["numid"],
                properties: {
                  numid: { type: "string", example: "12345678" },
                },
              },
            },
          },
        },
        responses: {
          200: { description: "Resultado de la verificación de pago." },
          400: { description: "Parámetros inválidos." },
          404: { description: "Emisión no encontrada para la cédula indicada." },
        },
      },
    },
    "/apixportal/api/v1/emision/consultar-usuario": {
      post: {
        tags: ["Emisión y Pagos"],
        summary: "Asistente backup: verificar si el usuario ya fue creado",
        description:
          "Permite al asegurado verificar por cédula si su usuario ya existe en WEBPORTAL.USUARIO (muestra guía de ingreso) o si debe contactar a soporte, sin exponer correo ni datos sensibles.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["numid"],
                properties: {
                  tipoid: { type: "string", example: "V" },
                  numid: { type: "string", example: "12345678" },
                },
              },
            },
          },
        },
        responses: {
          200: { description: "Instrucción resultante (INGRESO_EXISTENTE o SOPORTE)." },
          400: { description: "Documento inválido." },
        },
      },
    },
    "/apixportal/api/v1/portal/polizas/asegurado": {
      get: {
        tags: ["Pólizas"],
        summary: "Listar pólizas del asegurado autenticado (paginado)",
        security: [{ bearerAuth: [] }],
        description:
          "Consulta CONSSEG.POLIZA (TIPOCOTPOL = 'P') para las pólizas donde el usuario autenticado figura como titular o asegurado. Filtra por defecto el grupo MAIN (ACT, VAL, ANU), conservando registro y consulta de otros estatus (OTHER, ALL o un código puntual como REN). Utiliza el formato oficial CODPOL-CODOFIEMI-NUMPOL y oculta el número de póliza por normativa legal cuando STSPOL = 'VAL'.",
        parameters: [
          {
            name: "page",
            in: "query",
            required: false,
            description: "Número de página (base 1).",
            schema: { type: "integer", default: 1, minimum: 1 },
          },
          {
            name: "pageSize",
            in: "query",
            required: false,
            description: "Cantidad de pólizas por página (máximo 50).",
            schema: { type: "integer", default: 6, minimum: 1, maximum: 50 },
          },
          {
            name: "status",
            in: "query",
            required: false,
            description:
              "Filtro de estatus: MAIN (ACT/VAL/ANU por defecto), ACT, VAL, ANU, OTHER (otros estatus históricos), ALL (todos), o un código específico (ej. REN).",
            schema: {
              type: "string",
              default: "MAIN",
              example: "MAIN",
            },
          },
          {
            name: "codprod",
            in: "query",
            required: false,
            description: "Filtrar por código de producto (ALL para todos).",
            schema: { type: "string", default: "ALL", example: "1007" },
          },
          {
            name: "search",
            in: "query",
            required: false,
            description:
              "Texto de búsqueda por producto, plan, titular o número de póliza (excluye NUMPOL de pólizas en estatus VAL).",
            schema: { type: "string", example: "HCM" },
          },
          {
            name: "numid",
            in: "query",
            required: false,
            description: "Cédula a consultar (permitido únicamente para usuarios con rol ADMIN).",
            schema: { type: "string", example: "27941043" },
          },
        ],
        responses: {
          200: {
            description: "Listado paginado de pólizas, estadísticas por estatus y productos disponibles.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    message: {
                      type: "string",
                      example: "Pólizas del asegurado obtenidas exitosamente.",
                    },
                    data: {
                      type: "object",
                      properties: {
                        items: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: {
                              idePol: { type: "integer", example: 3438453 },
                              codPol: { type: "string", nullable: true, example: "1007" },
                              codOfiEmi: { type: "string", nullable: true, example: "100101" },
                              numRen: { type: "integer", example: 0 },
                              status: { type: "string", example: "ACT" },
                              statusLabel: { type: "string", example: "Activa" },
                              statusTone: { type: "string", example: "success" },
                              esEnEspera: { type: "boolean", example: false },
                              mostrarNumeroPoliza: { type: "boolean", example: true },
                              numPol: { type: "integer", nullable: true, example: 12661 },
                              numeroPoliza: {
                                type: "string",
                                nullable: true,
                                example: "1007-100101-12661",
                              },
                              codProd: { type: "string", example: "1007" },
                              producto: { type: "string", example: "Salud HCM" },
                              descProd: { type: "string", example: "H.C.M. INDIVIDUAL" },
                              codPlan: { type: "string", nullable: true, example: "EML" },
                              revPlan: { type: "string", nullable: true, example: "012" },
                              nombrePlan: {
                                type: "string",
                                example: "CONSTISALUD $20.000",
                              },
                              codMoneda: { type: "string", example: "DL" },
                              moneda: { type: "string", example: "USD" },
                              simboloMoneda: { type: "string", example: "$" },
                              sumaAsegurada: { type: "number", example: 20000 },
                              primaTotal: { type: "number", example: 1499 },
                              primaAnual: { type: "number", example: 1499 },
                              primaMensualEstimada: { type: "number", example: 124.92 },
                              formaPago: { type: "string", example: "A" },
                              formaPagoLabel: { type: "string", example: "Anual" },
                              tipoVigencia: { type: "string", example: "A" },
                              fechaInicioVigencia: { type: "string", nullable: true, example: "2026-12-29" },
                              fechaFinVigencia: { type: "string", nullable: true, example: "2027-12-29" },
                              fechaEmision: { type: "string", nullable: true, example: "2026-12-29" },
                              fechaAnulacion: { type: "string", nullable: true, example: null },
                              totalAsegurados: { type: "integer", example: 2 },
                              relacion: { type: "string", example: "TITULAR" },
                              nombreTitular: { type: "string", example: "LUIS COVIS" },
                            },
                          },
                          example: [
                            {
                              idePol: 3438453,
                              status: "ACT",
                              statusLabel: "Activa",
                              statusTone: "success",
                              esEnEspera: false,
                              mostrarNumeroPoliza: true,
                              numPol: 12661,
                              numeroPoliza: "1007-100101-12661",
                              codProd: "1007",
                              producto: "Salud HCM",
                              nombrePlan: "CONSTISALUD $20.000",
                              moneda: "USD",
                              simboloMoneda: "$",
                              sumaAsegurada: 20000,
                              primaAnual: 1499,
                              primaMensualEstimada: 124.92,
                              formaPagoLabel: "Anual",
                              fechaInicioVigencia: "2026-12-29",
                              fechaFinVigencia: "2027-12-29",
                              totalAsegurados: 2,
                              relacion: "TITULAR",
                            },
                            {
                              idePol: 3438447,
                              status: "VAL",
                              statusLabel: "En espera",
                              statusTone: "warning",
                              esEnEspera: true,
                              mostrarNumeroPoliza: false,
                              numPol: null,
                              numeroPoliza: null,
                              codProd: "1007",
                              producto: "Salud HCM",
                              nombrePlan: "CONSTISALUD $20.000",
                              moneda: "USD",
                              simboloMoneda: "$",
                              sumaAsegurada: 20000,
                              primaAnual: 315,
                              primaMensualEstimada: 26.25,
                              formaPagoLabel: "Anual",
                              fechaInicioVigencia: "2026-12-28",
                              fechaFinVigencia: "2027-12-28",
                              totalAsegurados: 1,
                              relacion: "TITULAR",
                            },
                            {
                              idePol: 3438100,
                              status: "ANU",
                              statusLabel: "Anulada",
                              statusTone: "danger",
                              esEnEspera: false,
                              mostrarNumeroPoliza: true,
                              numPol: 2010,
                              numeroPoliza: "1010-100101-2010",
                              codProd: "1010",
                              producto: "Servicios Funerarios",
                              nombrePlan: "3.000$ TITULAR SOLO",
                              moneda: "BS",
                              simboloMoneda: "Bs.",
                              sumaAsegurada: 2850150,
                              primaAnual: 32301.7,
                              primaMensualEstimada: 2691.81,
                              formaPagoLabel: "Anual",
                              fechaInicioVigencia: "2025-01-10",
                              fechaFinVigencia: "2026-01-10",
                              fechaAnulacion: "2025-06-10",
                              totalAsegurados: 1,
                              relacion: "TITULAR",
                            },
                          ],
                        },
                        pagination: {
                          type: "object",
                          properties: {
                            page: { type: "integer", example: 1 },
                            pageSize: { type: "integer", example: 6 },
                            totalItems: { type: "integer", example: 3 },
                            totalPages: { type: "integer", example: 1 },
                            hasNext: { type: "boolean", example: false },
                            hasPrev: { type: "boolean", example: false },
                          },
                        },
                        stats: {
                          type: "object",
                          properties: {
                            total: { type: "integer", example: 3 },
                            activas: { type: "integer", example: 1 },
                            enEspera: { type: "integer", example: 1 },
                            anuladas: { type: "integer", example: 1 },
                            otros: { type: "integer", example: 2 },
                            totalGeneral: { type: "integer", example: 5 },
                            porEstatus: {
                              type: "object",
                              example: { ACT: 1, VAL: 1, ANU: 1, REN: 2 },
                            },
                          },
                        },
                        products: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: {
                              codProd: { type: "string", example: "1007" },
                              label: { type: "string", example: "Salud HCM" },
                              descProd: { type: "string", example: "H.C.M. INDIVIDUAL" },
                            },
                          },
                        },
                        appliedFilters: {
                          type: "object",
                          properties: {
                            status: { type: "string", example: "MAIN" },
                            codprod: { type: "string", example: "ALL" },
                            search: { type: "string", example: "" },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          401: { description: "Token no proporcionado, inválido o expirado." },
        },
      },
    },
    "/apixportal/api/v1/portal/polizas/{idepol}": {
      get: {
        tags: ["Pólizas"],
        summary: "Obtener detalle completo de una póliza (asegurados y coberturas)",
        security: [{ bearerAuth: [] }],
        description:
          "Retorna la información detallada de la póliza solicitada verificando pertenencia al usuario autenticado (prevención anti-IDOR). Incluye titular, desglose por asegurado y coberturas con deducibles y estatus. Si STSPOL = 'VAL', oculta numPol y numeroPoliza por normativa legal.",
        parameters: [
          {
            name: "idepol",
            in: "path",
            required: true,
            description: "Identificador interno de la póliza en CONSSEG.POLIZA (IDEPOL).",
            schema: { type: "integer", example: 3438453 },
          },
          {
            name: "numid",
            in: "query",
            required: false,
            description: "Cédula asociada (opcional, únicamente para rol ADMIN).",
            schema: { type: "string", example: "27941043" },
          },
        ],
        responses: {
          200: {
            description: "Detalle completo de la póliza.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "boolean", example: true },
                    message: {
                      type: "string",
                      example: "Detalle de la póliza obtenido exitosamente.",
                    },
                    data: {
                      type: "object",
                      properties: {
                        idePol: { type: "integer", example: 3438453 },
                        status: { type: "string", example: "ACT" },
                        statusLabel: { type: "string", example: "Activa" },
                        numeroPoliza: {
                          type: "string",
                          nullable: true,
                          example: "1007-100101-12661",
                        },
                        mostrarNumeroPoliza: { type: "boolean", example: true },
                        primaAnual: { type: "number", example: 1499 },
                        primaMensualEstimada: { type: "number", example: 124.92 },
                        codOfiSusc: { type: "string", nullable: true, example: "100101" },
                        codMotivoAnulacion: { type: "string", nullable: true, example: null },
                        motivoAnulacion: { type: "string", nullable: true, example: null },
                        fechaIngreso: { type: "string", nullable: true, example: "2026-12-29" },
                        titular: {
                          type: "object",
                          properties: {
                            nombreCompleto: { type: "string", nullable: true, example: "LUIS COVIS" },
                            tipoId: { type: "string", nullable: true, example: "V" },
                            numId: { type: "string", nullable: true, example: "27941043" },
                            documento: { type: "string", nullable: true, example: "V-27941043" },
                            email: { type: "string", nullable: true, example: "luis@correo.com" },
                            telefono: { type: "string", nullable: true, example: "04141234567" },
                          },
                        },
                        asegurados: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: {
                              ideAseg: { type: "integer", example: 10 },
                              nombreCompleto: { type: "string", example: "LUIS COVIS" },
                              documento: { type: "string", nullable: true, example: "V-27941043" },
                              descParent: { type: "string", example: "Titular (Masculino)" },
                              esTitular: { type: "boolean", example: true },
                              edad: { type: "integer", nullable: true, example: 25 },
                              status: { type: "string", nullable: true, example: "ACT" },
                              primaIndividual: { type: "number", example: 1499 },
                              coberturas: { type: "array", items: { type: "object" } },
                            },
                          },
                        },
                        coberturas: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: {
                              ideCobert: { type: "integer", example: 1001 },
                              ideAseg: { type: "integer", example: 10 },
                              nombreAsegurado: { type: "string", nullable: true, example: "LUIS COVIS" },
                              codCobert: { type: "string", example: "8064" },
                              descCobert: { type: "string", example: "GASTOS MEDICOS HOSPITALARIOS" },
                              esBase: { type: "boolean", example: true },
                              status: { type: "string", nullable: true, example: "ACT" },
                              sumaAsegurada: { type: "number", example: 20000 },
                              prima: { type: "number", example: 1200 },
                              deducibleMonto: { type: "number", example: 100 },
                              deduciblePorcentaje: { type: "number", example: 0 },
                              plazoEspera: { type: "boolean", example: false },
                              moneda: { type: "string", example: "USD" },
                              simboloMoneda: { type: "string", example: "$" },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          400: { description: "Identificador de póliza inválido." },
          401: { description: "Token no proporcionado, inválido o expirado." },
          404: { description: "Póliza no encontrada o sin permisos para consultarla." },
        },
      },
    },
  },
};
