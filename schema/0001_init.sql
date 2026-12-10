-- Baraem API - D1 schema (public content + accounts + media index)
CREATE TABLE IF NOT EXISTS stages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sort INTEGER NOT NULL,
  cases INTEGER NOT NULL DEFAULT 0,
  category_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cloudinary_public_id TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  secure_url TEXT NOT NULL,
  resource_type TEXT,
  format TEXT,
  bytes INTEGER,
  width INTEGER,
  height INTEGER,
  owner_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stage_id TEXT NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rank INTEGER NOT NULL,
  cases INTEGER NOT NULL DEFAULT 0,
  pct INTEGER NOT NULL DEFAULT 0,
  card_normal TEXT,
  card_say TEXT,
  card_avoid TEXT,
  media_id INTEGER REFERENCES media(id),
  updated_at TEXT,
  UNIQUE (stage_id, name)
);

CREATE INDEX IF NOT EXISTS categories_stage_idx ON categories (stage_id, rank);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT,
  name TEXT,
  picture TEXT,
  neon_schema TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- لوحة الإدارة: بس الـ Google subs المسموح لها تدخل
CREATE TABLE IF NOT EXISTS admins (
  sub TEXT PRIMARY KEY,
  email TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
