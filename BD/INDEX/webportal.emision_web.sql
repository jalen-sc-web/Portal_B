-- Índices de consulta para WEBPORTAL.EMISION_WEB
CREATE INDEX webportal.idx_emision_web_numid_sts ON
   webportal.emision_web (
      numid,
      stsemi
   );

CREATE INDEX webportal.idx_emision_web_codcoti ON
   webportal.emision_web (
      codcoti
   );

CREATE INDEX webportal.idx_emision_web_cron ON
   webportal.emision_web (
      stsemi,
      ind_usuario
   );
