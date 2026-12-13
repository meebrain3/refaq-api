-- Aggregate model usage only; no questions, account identifiers, or child data are stored.
CREATE TABLE IF NOT EXISTS provider_usage (
  day TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  PRIMARY KEY (day, provider, model)
);
