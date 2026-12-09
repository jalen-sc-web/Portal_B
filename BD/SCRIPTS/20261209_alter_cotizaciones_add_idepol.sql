-- =============================================================================
-- Fecha: 2026-12-09
-- Descripción: Agrega la columna IDEPOL a WEBPORTAL.COTIZACIONES para vincular
--              la cotización con la póliza (y su recibo) generada en CONSSEG.
-- =============================================================================

ALTER TABLE WEBPORTAL.COTIZACIONES ADD (
    IDEPOL NUMBER
);

COMMENT ON COLUMN WEBPORTAL.COTIZACIONES.IDEPOL IS
    'ID de la póliza generada en CONSSEG.POLIZA al emitir';
