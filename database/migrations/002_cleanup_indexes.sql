-- 002: índices para a limpeza diária (api/cron/cleanup.js) não varrer tabelas inteiras.
CREATE INDEX IF NOT EXISTS rf_sessions_expires_idx ON rf_sessions(expires_at);
CREATE INDEX IF NOT EXISTS rf_client_sessions_expires_idx ON rf_client_sessions(expires_at);
CREATE INDEX IF NOT EXISTS rf_rate_until_idx ON rf_rate(until_at);
CREATE INDEX IF NOT EXISTS rf_trips_ended_idx ON rf_trips(ended_at) WHERE ended_at IS NOT NULL;
