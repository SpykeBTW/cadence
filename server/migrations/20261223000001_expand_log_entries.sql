-- Expand log_entries to Option 1 orthogonal schema:
-- entry_type IN ('urge', 'solo', 'sex', 'check_in')
-- Replaces intensity with merged horniness; replaces relapse type with solo + watched_porn = 1.

CREATE TABLE log_entries_new (
    id                TEXT PRIMARY KEY,
    entry_type        TEXT NOT NULL CHECK (entry_type IN ('urge', 'solo', 'sex', 'check_in')),
    occurred_at       INTEGER NOT NULL,
    occurred_tz       TEXT NOT NULL,
    urge_target       TEXT CHECK (urge_target IN ('porn', 'masturbation', 'both')),
    watched_porn      INTEGER CHECK (watched_porn IN (0, 1)),
    masturbated       INTEGER CHECK (masturbated IN (0, 1)),
    orgasmed          INTEGER CHECK (orgasmed IN (0, 1)),
    duration_minutes  INTEGER CHECK (duration_minutes >= 1),
    energy            INTEGER CHECK (energy BETWEEN 1 AND 5),
    horniness         INTEGER CHECK (horniness BETWEEN 1 AND 5),
    tag_ids           TEXT NOT NULL DEFAULT '[]',
    thoughts          TEXT,
    is_complete       INTEGER NOT NULL DEFAULT 0 CHECK (is_complete IN (0, 1)),
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,
    server_seq        INTEGER NOT NULL
);

INSERT INTO log_entries_new (
    id, entry_type, occurred_at, occurred_tz,
    urge_target, watched_porn, masturbated, orgasmed,
    duration_minutes, energy, horniness,
    tag_ids, thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq
)
SELECT
    id,
    CASE WHEN entry_type = 'relapse' THEN 'solo' ELSE 'urge' END,
    occurred_at,
    occurred_tz,
    NULL,
    CASE WHEN entry_type = 'relapse' THEN 1 ELSE NULL END,
    NULL,
    NULL,
    NULL,
    NULL,
    intensity,
    tag_ids,
    thoughts,
    is_complete,
    created_at,
    client_updated_at,
    deleted_at,
    server_seq
FROM log_entries;

DROP TABLE log_entries;
ALTER TABLE log_entries_new RENAME TO log_entries;

CREATE INDEX idx_entries_server_seq ON log_entries(server_seq);
CREATE INDEX idx_entries_occurred ON log_entries(occurred_at);
CREATE INDEX idx_entries_type_occurred ON log_entries(entry_type, occurred_at);
