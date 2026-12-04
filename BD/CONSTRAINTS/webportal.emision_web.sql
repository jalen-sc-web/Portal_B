-- Llave primaria, llave foránea y checks para WEBPORTAL.EMISION_WEB
ALTER TABLE webportal.emision_web
   ADD CONSTRAINT pk_emision_web PRIMARY KEY ( codemi );

ALTER TABLE webportal.emision_web
   ADD CONSTRAINT fk_emision_web_coti
      FOREIGN KEY ( codcoti )
         REFERENCES webportal.cotizaciones ( codcoti );

ALTER TABLE webportal.emision_web
   ADD CONSTRAINT ck_emision_web_stsemi
      CHECK ( stsemi IN ( 'PRO',
                          'PEP',
                          'PAG',
                          'ERR' ) );

ALTER TABLE webportal.emision_web
   ADD CONSTRAINT ck_emision_web_ind_usu
      CHECK ( ind_usuario IN ( 'N',
                               'P',
                               'S',
                               'E',
                               'C' ) );

ALTER TABLE webportal.emision_web
   ADD CONSTRAINT ck_emision_web_ind_cor
      CHECK ( ind_correo IN ( 'N',
                              'S' ) );
