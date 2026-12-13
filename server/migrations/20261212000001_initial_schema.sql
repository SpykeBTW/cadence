-- Cadence initial SQLite schema
-- Connection pragmas configured via SqliteConnectOptions:
-- journal_mode(Wal), foreign_keys(true), synchronous(Normal), busy_timeout(5s)

CREATE TABLE IF NOT EXISTS sync_meta (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('server_seq', 0);

CREATE TABLE IF NOT EXISTS sessions (
    id           TEXT UNIQUE NOT NULL,               -- UUIDv7 (safe public identifier for revocation)
    token_hash   TEXT PRIMARY KEY,                   -- SHA-256 hex of 32-byte opaque bearer token
    device_name  TEXT NOT NULL,                      -- e.g. "Pixel 9", "Work Laptop"
    created_at   INTEGER NOT NULL,                   -- UTC epoch ms
    last_used_at INTEGER NOT NULL                    -- UTC epoch ms
);

CREATE TABLE IF NOT EXISTS habits (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    name              TEXT NOT NULL,
    description       TEXT,
    color             TEXT NOT NULL,                 -- Hex or semantic token
    started_at        INTEGER NOT NULL,              -- UTC epoch ms (streak baseline)
    archived_at       INTEGER,                       -- Null if active; freezes streak when set
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,                       -- Soft delete tombstone
    server_seq        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_habits_server_seq ON habits(server_seq);

CREATE TABLE IF NOT EXISTS tag_categories (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    name              TEXT NOT NULL,                 -- e.g. "Place", "Mood", "Context"
    sort_order        INTEGER NOT NULL DEFAULT 0,    -- Display order in UI
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,                       -- Soft delete tombstone
    server_seq        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tag_categories_server_seq ON tag_categories(server_seq);

CREATE TABLE IF NOT EXISTS tags (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    category_id       TEXT NOT NULL REFERENCES tag_categories(id),
    label             TEXT NOT NULL,
    color             TEXT,
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,
    server_seq        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tags_server_seq ON tags(server_seq);
CREATE INDEX IF NOT EXISTS idx_tags_category ON tags(category_id);

CREATE TABLE IF NOT EXISTS log_entries (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    habit_id          TEXT NOT NULL REFERENCES habits(id),
    entry_type        TEXT NOT NULL CHECK (entry_type IN ('urge', 'relapse')),
    occurred_at       INTEGER NOT NULL,              -- UTC epoch ms
    occurred_tz       TEXT NOT NULL,                 -- IANA tz, e.g. "Europe/Rome"
    intensity         INTEGER CHECK (intensity BETWEEN 1 AND 5), -- Nullable for quick-log
    tag_ids           TEXT NOT NULL DEFAULT '[]',    -- JSON array of tag UUIDv7 strings
    thoughts          TEXT,                          -- Optional reflection text
    is_complete       INTEGER NOT NULL DEFAULT 0 CHECK (is_complete IN (0, 1)),
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,
    server_seq        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_server_seq ON log_entries(server_seq);
CREATE INDEX IF NOT EXISTS idx_entries_habit_occurred ON log_entries(habit_id, occurred_at);
