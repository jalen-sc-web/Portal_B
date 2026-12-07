-- Llaves primarias y foráneas para WEBPORTAL.COTIZACION_FUN*
ALTER TABLE webportal.cotizacion_fun
   ADD CONSTRAINT pk_cotizacion_fun PRIMARY KEY ( codfun );

ALTER TABLE webportal.cotizacion_fun
   ADD CONSTRAINT fk_cotizacion_fun
      FOREIGN KEY ( codcoti )
         REFERENCES webportal.cotizaciones ( codcoti )
            ON DELETE CASCADE;

ALTER TABLE webportal.cotizacion_fun_aseg
   ADD CONSTRAINT pk_cotizacion_fun_aseg PRIMARY KEY ( codaseg );

ALTER TABLE webportal.cotizacion_fun_aseg
   ADD CONSTRAINT fk_cotizacion_fun_aseg
      FOREIGN KEY ( codcoti )
         REFERENCES webportal.cotizaciones ( codcoti )
            ON DELETE CASCADE;

ALTER TABLE webportal.cotizacion_fun_cob
   ADD CONSTRAINT pk_cotizacion_fun_cob PRIMARY KEY ( codcob );

ALTER TABLE webportal.cotizacion_fun_cob
   ADD CONSTRAINT fk_fun_cobertura
      FOREIGN KEY ( codcoti )
         REFERENCES webportal.cotizaciones ( codcoti )
            ON DELETE CASCADE;
