use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use cadence_server::backup::spawn_backup_task;
use cadence_server::db::init_pool;
use cadence_server::routes::{AppState, build_router};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let db_url =
        std::env::var("CADENCE_DB_URL").unwrap_or_else(|_| "sqlite://cadence.db?mode=rwc".into());
    let bind_addr: SocketAddr = std::env::var("CADENCE_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8080".into())
        .parse()?;

    let password_hash = std::env::var("APP_PASSWORD_HASH")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if password_hash.is_none() {
        tracing::warn!(
            "APP_PASSWORD_HASH is not set; /api/auth/login will return 503 until configured. Generate a hash with `hash-password`."
        );
    }

    let db = init_pool(&db_url).await?;

    if let Ok(backup_dir) = std::env::var("CADENCE_BACKUP_DIR") {
        let trimmed = backup_dir.trim();
        if !trimmed.is_empty() {
            let interval_hours: u64 = std::env::var("CADENCE_BACKUP_INTERVAL_HOURS")
                .ok()
                .and_then(|s| s.parse().ok())
                .filter(|&h| h > 0)
                .unwrap_or(24);
            let retention: usize = std::env::var("CADENCE_BACKUP_RETENTION")
                .ok()
                .and_then(|s| s.parse().ok())
                .unwrap_or(7);
            tracing::info!(
                "Scheduling SQLite VACUUM INTO backups in {} every {}h (retention: {})",
                trimmed,
                interval_hours,
                retention
            );
            spawn_backup_task(
                db.clone(),
                PathBuf::from(trimmed),
                Duration::from_secs(interval_hours * 3600),
                retention,
            );
        }
    }

    let app = build_router(AppState::new(db, password_hash))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());

    tracing::info!("Cadence server listening on http://{}", bind_addr);
    let listener = tokio::net::TcpListener::bind(bind_addr).await?;
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;

    Ok(())
}
