-- Versioned site/CMS documents. JSON remains text so D1 can preserve the exact authored document.
CREATE TABLE IF NOT EXISTS site_content (
  key TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  updated_at TEXT
);
