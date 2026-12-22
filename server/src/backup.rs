use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sqlx::SqlitePool;
use tokio::task::JoinHandle;

/// Convert days since Unix epoch (1970-01-01) into civil `(year, month, day)`.
/// Based on Howard Hinnant's `civil_from_days` algorithm.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m, d)
}

fn format_backup_filename(now: SystemTime) -> String {
    let dur = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let total_secs = dur.as_secs() as i64;
    let millis = dur.subsec_millis();
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let second = secs_of_day % 60;
    let (year, month, day) = civil_from_days(days);
    format!("cadence-{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}-{millis:03}.db")
}

/// Create a consistent single-file SQLite snapshot via `VACUUM INTO` and prune old snapshots.
pub async fn run_backup_once(
    pool: &SqlitePool,
    backup_dir: &Path,
    retention: usize,
) -> Result<PathBuf, String> {
    tokio::fs::create_dir_all(backup_dir)
        .await
        .map_err(|err| format!("Failed to create backup dir {}: {err}", backup_dir.display()))?;

    let filename = format_backup_filename(SystemTime::now());
    let target = backup_dir.join(filename);
    let target_str = target
        .to_str()
        .ok_or_else(|| "Backup path is not valid UTF-8.".to_string())?;

    sqlx::query("VACUUM INTO ?1")
        .bind(target_str)
        .execute(pool)
        .await
        .map_err(|err| format!("VACUUM INTO failed for {}: {err}", target.display()))?;

    if retention > 0 {
        prune_old_backups(backup_dir, retention).await?;
    }

    Ok(target)
}

async fn prune_old_backups(backup_dir: &Path, retention: usize) -> Result<(), String> {
    let mut entries = tokio::fs::read_dir(backup_dir)
        .await
        .map_err(|err| format!("Failed to read backup dir {}: {err}", backup_dir.display()))?;

    let mut files: Vec<(String, PathBuf)> = Vec::new();
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|err| format!("Failed to iterate backup dir: {err}"))?
    {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("cadence-") && name.ends_with(".db") {
            files.push((name, entry.path()));
        }
    }

    if files.len() <= retention {
        return Ok(());
    }

    // Filenames contain zero-padded UTC timestamps, so lexical sort is chronological.
    files.sort_by(|a, b| a.0.cmp(&b.0));
    let remove_count = files.len() - retention;
    for (_, path) in files.into_iter().take(remove_count) {
        if let Err(err) = tokio::fs::remove_file(&path).await {
            tracing::warn!("Failed to prune old backup {}: {}", path.display(), err);
        }
    }

    Ok(())
}

/// Spawn a periodic background task that creates SQLite snapshots using `VACUUM INTO`.
pub fn spawn_backup_task(
    pool: SqlitePool,
    backup_dir: PathBuf,
    interval: Duration,
    retention: usize,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(interval);
        // Skip immediate startup tick; wait for the first interval.
        ticker.tick().await;
        loop {
            ticker.tick().await;
            match run_backup_once(&pool, &backup_dir, retention).await {
                Ok(path) => {
                    tracing::info!("Created SQLite backup snapshot at {}", path.display());
                }
                Err(err) => {
                    tracing::error!("Scheduled SQLite backup failed: {}", err);
                }
            }
        }
    })
}
