-- Índices de consulta por CODCOTI para tablas de cotización de Servicios Funerarios
CREATE INDEX webportal.idx_cotizacion_fun_codcoti ON
   webportal.cotizacion_fun ( codcoti );

CREATE INDEX webportal.idx_cotizacion_fun_aseg_coti ON
   webportal.cotizacion_fun_aseg ( codcoti );

CREATE INDEX webportal.idx_cotizacion_fun_cob_coti ON
   webportal.cotizacion_fun_cob ( codcoti );
