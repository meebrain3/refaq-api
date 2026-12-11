-- محتوى المساعد الذكي لكل فئة: صف واحد لكل (مرحلة|فئة) فيه JSON كامل
-- (دروس + سيناريوهات + أفكار وجبات). المساعد بيقرا منه ويبني عليه الرد.
CREATE TABLE IF NOT EXISTS assistant_content (
  key TEXT PRIMARY KEY,
  stage_id TEXT NOT NULL,
  category TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT
);
