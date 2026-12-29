-- One row per news entry. kind: brief, btc, idx, weekly, alert or research.
-- published_at is the entry's own time in UTC, so older entries can be added later.
-- body is JSON; its format is described at NEWS in index.html.
CREATE TABLE IF NOT EXISTS news (id TEXT PRIMARY KEY, kind TEXT NOT NULL, published_at TEXT NOT NULL, topic TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL);
