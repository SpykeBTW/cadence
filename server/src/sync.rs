use sqlx::sqlite::{SqliteConnection, SqliteRow};
use sqlx::{Row, SqlitePool};

use crate::auth::now_ms;
use crate::dto::{
    EXPORT_SCHEMA_VERSION, EntryType, ExportEnvelope, LogEntryDto, SyncConflict, SyncEntityBatch,
    SyncPullResponse, SyncPushResponse, TagCategoryDto, TagDto, TrackerConfigDto, UrgeTarget,
};

#[derive(Debug)]
pub enum SyncError {
    BadRequest(String),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for SyncError {
    fn from(err: sqlx::Error) -> Self {
        if let sqlx::Error::Database(ref db_err) = err {
            if db_err.is_foreign_key_violation() || db_err.is_check_violation() {
                return Self::BadRequest(db_err.message().to_string());
            }
        }
        Self::Database(err)
    }
}

fn row_to_tracker_config(row: &SqliteRow) -> TrackerConfigDto {
    TrackerConfigDto {
        started_at: row.get("started_at"),
        reminder_note: row.get("reminder_note"),
        client_updated_at: row.get("client_updated_at"),
        server_seq: Some(row.get("server_seq")),
    }
}

fn row_to_tag_category(row: &SqliteRow) -> TagCategoryDto {
    TagCategoryDto {
        id: row.get("id"),
        name: row.get("name"),
        sort_order: row.get("sort_order"),
        created_at: row.get("created_at"),
        client_updated_at: row.get("client_updated_at"),
        deleted_at: row.get("deleted_at"),
        server_seq: Some(row.get("server_seq")),
    }
}

fn row_to_tag(row: &SqliteRow) -> TagDto {
    TagDto {
        id: row.get("id"),
        category_id: row.get("category_id"),
        label: row.get("label"),
        color: row.get("color"),
        created_at: row.get("created_at"),
        client_updated_at: row.get("client_updated_at"),
        deleted_at: row.get("deleted_at"),
        server_seq: Some(row.get("server_seq")),
    }
}

fn entry_type_from_str(s: &str) -> EntryType {
    match s {
        "solo" => EntryType::Solo,
        "sex" => EntryType::Sex,
        "check_in" => EntryType::CheckIn,
        _ => EntryType::Urge,
    }
}

fn entry_type_to_str(t: EntryType) -> &'static str {
    match t {
        EntryType::Urge => "urge",
        EntryType::Solo => "solo",
        EntryType::Sex => "sex",
        EntryType::CheckIn => "check_in",
    }
}

fn urge_target_from_opt(s: Option<String>) -> Option<UrgeTarget> {
    match s.as_deref() {
        Some("porn") => Some(UrgeTarget::Porn),
        Some("masturbation") => Some(UrgeTarget::Masturbation),
        Some("both") => Some(UrgeTarget::Both),
        _ => None,
    }
}

fn urge_target_to_str(t: Option<UrgeTarget>) -> Option<&'static str> {
    t.map(|v| match v {
        UrgeTarget::Porn => "porn",
        UrgeTarget::Masturbation => "masturbation",
        UrgeTarget::Both => "both",
    })
}

fn bool_opt_from_sql(v: Option<i64>) -> Option<bool> {
    v.map(|n| n != 0)
}

fn bool_opt_to_sql(v: Option<bool>) -> Option<i64> {
    v.map(|b| if b { 1 } else { 0 })
}

fn row_to_log_entry(row: &SqliteRow) -> LogEntryDto {
    let entry_type_str: String = row.get("entry_type");
    let entry_type = entry_type_from_str(&entry_type_str);
    let urge_target_raw: Option<String> = row.get("urge_target");
    let watched_porn_raw: Option<i64> = row.get("watched_porn");
    let masturbated_raw: Option<i64> = row.get("masturbated");
    let orgasmed_raw: Option<i64> = row.get("orgasmed");
    let tag_ids_json: String = row.get("tag_ids");
    let tag_ids: Vec<String> = serde_json::from_str(&tag_ids_json).unwrap_or_default();
    let is_complete_int: i64 = row.get("is_complete");

    LogEntryDto {
        id: row.get("id"),
        entry_type,
        occurred_at: row.get("occurred_at"),
        occurred_tz: row.get("occurred_tz"),
        urge_target: urge_target_from_opt(urge_target_raw),
        watched_porn: bool_opt_from_sql(watched_porn_raw),
        masturbated: bool_opt_from_sql(masturbated_raw),
        orgasmed: bool_opt_from_sql(orgasmed_raw),
        duration_minutes: row.get("duration_minutes"),
        energy: row.get("energy"),
        horniness: row.get("horniness"),
        tag_ids,
        thoughts: row.get("thoughts"),
        is_complete: is_complete_int != 0,
        created_at: row.get("created_at"),
        client_updated_at: row.get("client_updated_at"),
        deleted_at: row.get("deleted_at"),
        server_seq: Some(row.get("server_seq")),
    }
}

/// Apply an idempotent LWW batch push inside a `BEGIN IMMEDIATE` SQLite transaction.
pub async fn process_push(
    pool: &SqlitePool,
    batch: SyncEntityBatch,
) -> Result<SyncPushResponse, SyncError> {
    for entry in &batch.log_entries {
        if let Some(energy) = entry.energy {
            if !(1..=5).contains(&energy) {
                return Err(SyncError::BadRequest(format!(
                    "Log entry {} energy must be between 1 and 5 (got {energy}).",
                    entry.id
                )));
            }
        }
        if let Some(horniness) = entry.horniness {
            if !(1..=5).contains(&horniness) {
                return Err(SyncError::BadRequest(format!(
                    "Log entry {} horniness must be between 1 and 5 (got {horniness}).",
                    entry.id
                )));
            }
        }
        if let Some(duration_minutes) = entry.duration_minutes {
            if duration_minutes < 1 {
                return Err(SyncError::BadRequest(format!(
                    "Log entry {} duration_minutes must be at least 1 (got {duration_minutes}).",
                    entry.id
                )));
            }
        }
    }

    let mut conn = pool.acquire().await?;
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;

    let result = process_push_inner(&mut conn, batch).await;
    match result {
        Ok(response) => {
            sqlx::query("COMMIT").execute(&mut *conn).await?;
            Ok(response)
        }
        Err(err) => {
            let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
            Err(err)
        }
    }
}

async fn process_push_inner(
    conn: &mut SqliteConnection,
    batch: SyncEntityBatch,
) -> Result<SyncPushResponse, SyncError> {
    let mut current_seq: i64 =
        sqlx::query_scalar("SELECT value FROM sync_meta WHERE key = 'server_seq'")
            .fetch_one(&mut *conn)
            .await?;

    let mut accepted = Vec::new();
    let mut conflicts = Vec::new();

    // 1. tracker_config (singleton)
    if let Some(cfg) = batch.tracker_config {
        let existing_row = sqlx::query(
            "SELECT started_at, reminder_note, client_updated_at, server_seq
             FROM tracker_config WHERE id = 'default'",
        )
        .fetch_optional(&mut *conn)
        .await?;

        let should_apply = match &existing_row {
            None => true,
            Some(row) => {
                let stored_updated: i64 = row.get("client_updated_at");
                cfg.client_updated_at >= stored_updated
            }
        };

        if should_apply {
            current_seq += 1;
            sqlx::query(
                "INSERT INTO tracker_config (id, started_at, reminder_note, client_updated_at, server_seq)
                 VALUES ('default', ?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                     started_at = excluded.started_at,
                     reminder_note = excluded.reminder_note,
                     client_updated_at = excluded.client_updated_at,
                     server_seq = excluded.server_seq",
            )
            .bind(cfg.started_at)
            .bind(cfg.reminder_note)
            .bind(cfg.client_updated_at)
            .bind(current_seq)
            .execute(&mut *conn)
            .await?;
            accepted.push("tracker_config:default".to_string());
        } else if let Some(row) = existing_row {
            conflicts.push(SyncConflict::TrackerConfig(row_to_tracker_config(&row)));
        }
    }

    // 2. tag_categories
    for cat in batch.tag_categories {
        let existing_row = sqlx::query(
            "SELECT id, name, sort_order, created_at, client_updated_at, deleted_at, server_seq
             FROM tag_categories WHERE id = ?1",
        )
        .bind(&cat.id)
        .fetch_optional(&mut *conn)
        .await?;

        let should_apply = match &existing_row {
            None => true,
            Some(row) => {
                let stored_updated: i64 = row.get("client_updated_at");
                cat.client_updated_at >= stored_updated
            }
        };

        if should_apply {
            current_seq += 1;
            sqlx::query(
                "INSERT INTO tag_categories (id, name, sort_order, created_at, client_updated_at, deleted_at, server_seq)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                     name = excluded.name,
                     sort_order = excluded.sort_order,
                     created_at = excluded.created_at,
                     client_updated_at = excluded.client_updated_at,
                     deleted_at = excluded.deleted_at,
                     server_seq = excluded.server_seq",
            )
            .bind(&cat.id)
            .bind(&cat.name)
            .bind(cat.sort_order)
            .bind(cat.created_at)
            .bind(cat.client_updated_at)
            .bind(cat.deleted_at)
            .bind(current_seq)
            .execute(&mut *conn)
            .await?;
            accepted.push(cat.id);
        } else if let Some(row) = existing_row {
            conflicts.push(SyncConflict::TagCategory(row_to_tag_category(&row)));
        }
    }

    // 3. tags (depends on tag_categories)
    for tag in batch.tags {
        let existing_row = sqlx::query(
            "SELECT id, category_id, label, color, created_at, client_updated_at, deleted_at, server_seq
             FROM tags WHERE id = ?1",
        )
        .bind(&tag.id)
        .fetch_optional(&mut *conn)
        .await?;

        let should_apply = match &existing_row {
            None => true,
            Some(row) => {
                let stored_updated: i64 = row.get("client_updated_at");
                tag.client_updated_at >= stored_updated
            }
        };

        if should_apply {
            current_seq += 1;
            sqlx::query(
                "INSERT INTO tags (id, category_id, label, color, created_at, client_updated_at, deleted_at, server_seq)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                     category_id = excluded.category_id,
                     label = excluded.label,
                     color = excluded.color,
                     created_at = excluded.created_at,
                     client_updated_at = excluded.client_updated_at,
                     deleted_at = excluded.deleted_at,
                     server_seq = excluded.server_seq",
            )
            .bind(&tag.id)
            .bind(&tag.category_id)
            .bind(&tag.label)
            .bind(&tag.color)
            .bind(tag.created_at)
            .bind(tag.client_updated_at)
            .bind(tag.deleted_at)
            .bind(current_seq)
            .execute(&mut *conn)
            .await?;
            accepted.push(tag.id);
        } else if let Some(row) = existing_row {
            conflicts.push(SyncConflict::Tag(row_to_tag(&row)));
        }
    }

    // 4. log_entries
    for entry in batch.log_entries {
        let existing_row = sqlx::query(
            "SELECT id, entry_type, occurred_at, occurred_tz, urge_target, watched_porn,
                    masturbated, orgasmed, duration_minutes, energy, horniness, tag_ids,
                    thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq
             FROM log_entries WHERE id = ?1",
        )
        .bind(&entry.id)
        .fetch_optional(&mut *conn)
        .await?;

        let should_apply = match &existing_row {
            None => true,
            Some(row) => {
                let stored_updated: i64 = row.get("client_updated_at");
                entry.client_updated_at >= stored_updated
            }
        };

        if should_apply {
            current_seq += 1;
            let entry_type_str = entry_type_to_str(entry.entry_type);
            let urge_target_str = urge_target_to_str(entry.urge_target);
            let watched_porn_int = bool_opt_to_sql(entry.watched_porn);
            let masturbated_int = bool_opt_to_sql(entry.masturbated);
            let orgasmed_int = bool_opt_to_sql(entry.orgasmed);
            let tag_ids_json =
                serde_json::to_string(&entry.tag_ids).unwrap_or_else(|_| "[]".to_string());
            let is_complete_int: i64 = if entry.is_complete { 1 } else { 0 };

            sqlx::query(
                "INSERT INTO log_entries (
                     id, entry_type, occurred_at, occurred_tz, urge_target, watched_porn,
                     masturbated, orgasmed, duration_minutes, energy, horniness, tag_ids,
                     thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                 ON CONFLICT(id) DO UPDATE SET
                     entry_type = excluded.entry_type,
                     occurred_at = excluded.occurred_at,
                     occurred_tz = excluded.occurred_tz,
                     urge_target = excluded.urge_target,
                     watched_porn = excluded.watched_porn,
                     masturbated = excluded.masturbated,
                     orgasmed = excluded.orgasmed,
                     duration_minutes = excluded.duration_minutes,
                     energy = excluded.energy,
                     horniness = excluded.horniness,
                     tag_ids = excluded.tag_ids,
                     thoughts = excluded.thoughts,
                     is_complete = excluded.is_complete,
                     created_at = excluded.created_at,
                     client_updated_at = excluded.client_updated_at,
                     deleted_at = excluded.deleted_at,
                     server_seq = excluded.server_seq",
            )
            .bind(&entry.id)
            .bind(entry_type_str)
            .bind(entry.occurred_at)
            .bind(&entry.occurred_tz)
            .bind(urge_target_str)
            .bind(watched_porn_int)
            .bind(masturbated_int)
            .bind(orgasmed_int)
            .bind(entry.duration_minutes)
            .bind(entry.energy)
            .bind(entry.horniness)
            .bind(tag_ids_json)
            .bind(&entry.thoughts)
            .bind(is_complete_int)
            .bind(entry.created_at)
            .bind(entry.client_updated_at)
            .bind(entry.deleted_at)
            .bind(current_seq)
            .execute(&mut *conn)
            .await?;
            accepted.push(entry.id);
        } else if let Some(row) = existing_row {
            conflicts.push(SyncConflict::LogEntry(row_to_log_entry(&row)));
        }
    }

    sqlx::query("UPDATE sync_meta SET value = ?1 WHERE key = 'server_seq'")
        .bind(current_seq)
        .execute(&mut *conn)
        .await?;

    Ok(SyncPushResponse {
        server_seq: current_seq,
        accepted,
        conflicts,
    })
}

/// Fetch a unified `server_seq` delta window across all synced tables.
pub async fn process_pull(
    pool: &SqlitePool,
    since: i64,
    limit: i64,
) -> Result<SyncPullResponse, SyncError> {
    let since = since.max(0);
    let limit = limit.clamp(1, 2000);

    let mut tx = pool.begin().await?;

    let seqs: Vec<i64> = sqlx::query_scalar(
        "SELECT DISTINCT server_seq FROM (
             SELECT server_seq FROM tracker_config WHERE server_seq > ?1
             UNION ALL
             SELECT server_seq FROM tag_categories WHERE server_seq > ?1
             UNION ALL
             SELECT server_seq FROM tags WHERE server_seq > ?1
             UNION ALL
             SELECT server_seq FROM log_entries WHERE server_seq > ?1
         ) ORDER BY server_seq ASC LIMIT ?2",
    )
    .bind(since)
    .bind(limit + 1)
    .fetch_all(&mut *tx)
    .await?;

    if seqs.is_empty() {
        tx.commit().await?;
        return Ok(SyncPullResponse {
            tracker_config: None,
            tag_categories: Vec::new(),
            tags: Vec::new(),
            log_entries: Vec::new(),
            next_cursor: since,
            has_more: false,
        });
    }

    let has_more = (seqs.len() as i64) > limit;
    let next_cursor = if has_more {
        seqs[(limit - 1) as usize]
    } else {
        *seqs.last().unwrap_or(&since)
    };

    let tracker_config = sqlx::query(
        "SELECT started_at, reminder_note, client_updated_at, server_seq
         FROM tracker_config
         WHERE server_seq > ?1 AND server_seq <= ?2
         ORDER BY server_seq ASC LIMIT 1",
    )
    .bind(since)
    .bind(next_cursor)
    .fetch_optional(&mut *tx)
    .await?
    .map(|r| row_to_tracker_config(&r));

    let tag_categories = sqlx::query(
        "SELECT id, name, sort_order, created_at, client_updated_at, deleted_at, server_seq
         FROM tag_categories
         WHERE server_seq > ?1 AND server_seq <= ?2
         ORDER BY server_seq ASC",
    )
    .bind(since)
    .bind(next_cursor)
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(row_to_tag_category)
    .collect();

    let tags = sqlx::query(
        "SELECT id, category_id, label, color, created_at, client_updated_at, deleted_at, server_seq
         FROM tags
         WHERE server_seq > ?1 AND server_seq <= ?2
         ORDER BY server_seq ASC",
    )
    .bind(since)
    .bind(next_cursor)
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(row_to_tag)
    .collect();

    let log_entries = sqlx::query(
        "SELECT id, entry_type, occurred_at, occurred_tz, urge_target, watched_porn,
                masturbated, orgasmed, duration_minutes, energy, horniness, tag_ids,
                thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq
         FROM log_entries
         WHERE server_seq > ?1 AND server_seq <= ?2
         ORDER BY server_seq ASC",
    )
    .bind(since)
    .bind(next_cursor)
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(row_to_log_entry)
    .collect();

    tx.commit().await?;

    Ok(SyncPullResponse {
        tracker_config,
        tag_categories,
        tags,
        log_entries,
        next_cursor,
        has_more,
    })
}

/// Build a full versioned JSON backup envelope including soft-delete tombstones.
pub async fn build_export_envelope(pool: &SqlitePool) -> Result<ExportEnvelope, SyncError> {
    let mut tx = pool.begin().await?;

    let tracker_config = sqlx::query(
        "SELECT started_at, reminder_note, client_updated_at, server_seq
         FROM tracker_config WHERE id = 'default'",
    )
    .fetch_optional(&mut *tx)
    .await?
    .map(|r| row_to_tracker_config(&r));

    let tag_categories = sqlx::query(
        "SELECT id, name, sort_order, created_at, client_updated_at, deleted_at, server_seq
         FROM tag_categories ORDER BY sort_order ASC, created_at ASC",
    )
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(row_to_tag_category)
    .collect();

    let tags = sqlx::query(
        "SELECT id, category_id, label, color, created_at, client_updated_at, deleted_at, server_seq
         FROM tags ORDER BY created_at ASC",
    )
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(row_to_tag)
    .collect();

    let log_entries = sqlx::query(
        "SELECT id, entry_type, occurred_at, occurred_tz, urge_target, watched_porn,
                masturbated, orgasmed, duration_minutes, energy, horniness, tag_ids,
                thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq
         FROM log_entries ORDER BY occurred_at ASC",
    )
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(row_to_log_entry)
    .collect();

    tx.commit().await?;

    Ok(ExportEnvelope {
        schema_version: EXPORT_SCHEMA_VERSION,
        exported_at: now_ms(),
        data: SyncEntityBatch {
            tracker_config,
            tag_categories,
            tags,
            log_entries,
        },
    })
}
