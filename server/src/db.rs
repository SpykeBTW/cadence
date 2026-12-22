use std::str::FromStr;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

/// Connect to SQLite with WAL mode, foreign keys, NORMAL sync, and a 5s busy timeout,
/// run pending migrations, and seed default server-only tag categories if empty.
pub async fn init_pool(database_url: &str) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(Duration::from_secs(5));

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    seed_default_tag_categories(&pool).await?;

    Ok(pool)
}

/// Server-only default seeding of `Mood`, `Trigger`, `Location`, and `Device` when `tag_categories` is empty.
async fn seed_default_tag_categories(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;

    let existing_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tag_categories")
        .fetch_one(&mut *tx)
        .await?;

    if existing_count > 0 {
        tx.commit().await?;
        return Ok(());
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;

    let mut current_seq: i64 = sqlx::query("SELECT value FROM sync_meta WHERE key = 'server_seq'")
        .fetch_one(&mut *tx)
        .await?
        .get("value");

    for (sort_order, name) in [
        (0_i64, "Mood"),
        (1_i64, "Trigger"),
        (2_i64, "Location"),
        (3_i64, "Device"),
    ] {
        current_seq += 1;
        let id = Uuid::now_v7().to_string();

        sqlx::query(
            "INSERT INTO tag_categories (id, name, sort_order, created_at, client_updated_at, deleted_at, server_seq)
             VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)",
        )
        .bind(id)
        .bind(name)
        .bind(sort_order)
        .bind(now_ms)
        .bind(now_ms)
        .bind(current_seq)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query("UPDATE sync_meta SET value = ?1 WHERE key = 'server_seq'")
        .bind(current_seq)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(())
}
