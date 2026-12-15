-- 003: check-in por QR code e traçado da rota pelas ruas.
-- Código de embarque impresso no veículo (QR + 8 caracteres).
ALTER TABLE rf_vehicles ADD COLUMN IF NOT EXISTS board_code text UNIQUE;
-- Como o embarque foi registrado e a distância até o veículo no momento (quando o passageiro compartilhou a localização).
ALTER TABLE rf_checkins ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'manual';
ALTER TABLE rf_checkins ADD COLUMN IF NOT EXISTS distance_m integer;
-- Traçado calculado pelas ruas (lista de [lat,lng]); vazio quando não há provedor configurado.
ALTER TABLE rf_routes ADD COLUMN IF NOT EXISTS path jsonb;
