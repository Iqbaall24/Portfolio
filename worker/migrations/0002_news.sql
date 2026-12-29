-- One row per news entry; body is JSON, see NEWS in index.html for its format.
CREATE TABLE IF NOT EXISTS news (id TEXT PRIMARY KEY, published_at TEXT NOT NULL, topic TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL);
