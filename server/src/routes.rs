use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use rust_embed::Embed;
use sqlx::SqlitePool;
use utoipa::OpenApi;

use crate::dto::{
    EntryType, ErrorResponse, ExportEnvelope, HealthResponse, LogEntryDto, LoginRequest,
    LoginResponse, SYNC_PROTOCOL_VERSION, SessionInfo, SyncConflict, SyncEntityBatch,
    SyncPullQuery, SyncPullResponse, SyncPushResponse, TagCategoryDto, TagDto, TrackerConfigDto,
};

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
}

#[derive(Embed)]
#[folder = "../web/dist"]
struct WebAssets;

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Cadence Sync & Self-Hosted API",
        version = "0.1.0",
        description = "Single-user offline-first porn addiction recovery & urge tracker backend API."
    ),
    paths(
        health,
        auth_login,
        auth_logout,
        auth_list_sessions,
        auth_revoke_session,
        sync_push,
        sync_pull,
        export_all,
    ),
    components(schemas(
        EntryType,
        TrackerConfigDto,
        TagCategoryDto,
        TagDto,
        LogEntryDto,
        HealthResponse,
        ErrorResponse,
        LoginRequest,
        LoginResponse,
        SessionInfo,
        SyncEntityBatch,
        SyncConflict,
        SyncPushResponse,
        SyncPullResponse,
        ExportEnvelope,
    ))
)]
pub struct ApiDoc;

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/openapi.json", get(openapi_json))
        .route("/api/auth/login", post(auth_login))
        .route("/api/auth/logout", post(auth_logout))
        .route("/api/auth/sessions", get(auth_list_sessions))
        .route("/api/auth/sessions/{id}", delete(auth_revoke_session))
        .route("/api/sync/push", post(sync_push))
        .route("/api/sync/pull", get(sync_pull))
        .route("/api/export", get(export_all))
        .fallback(serve_embedded_spa)
        .with_state(state)
}

async fn openapi_json() -> impl IntoResponse {
    Json(ApiDoc::openapi())
}

#[utoipa::path(
    get,
    path = "/api/health",
    tag = "System",
    responses(
        (status = 200, description = "Service and database healthy", body = HealthResponse),
        (status = 503, description = "Database unavailable", body = ErrorResponse)
    )
)]
pub async fn health(State(state): State<AppState>) -> Response {
    match sqlx::query_scalar::<_, i64>("SELECT 1")
        .fetch_one(&state.db)
        .await
    {
        Ok(_) => (
            StatusCode::OK,
            Json(HealthResponse {
                status: "ok".to_string(),
                database: "connected".to_string(),
                sync_protocol: SYNC_PROTOCOL_VERSION,
            }),
        )
            .into_response(),
        Err(err) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ErrorResponse {
                error: "database_unavailable".to_string(),
                message: err.to_string(),
            }),
        )
            .into_response(),
    }
}

fn phase2_not_implemented(feature: &str) -> (StatusCode, Json<ErrorResponse>) {
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(ErrorResponse {
            error: "not_implemented".to_string(),
            message: format!("{feature} is scheduled for Phase 2."),
        }),
    )
}

#[utoipa::path(
    post,
    path = "/api/auth/login",
    tag = "Auth",
    request_body = LoginRequest,
    responses(
        (status = 200, description = "Device session created", body = LoginResponse),
        (status = 401, description = "Invalid password", body = ErrorResponse),
        (status = 429, description = "Rate limit exceeded", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn auth_login(Json(_payload): Json<LoginRequest>) -> impl IntoResponse {
    phase2_not_implemented("POST /api/auth/login")
}

#[utoipa::path(
    post,
    path = "/api/auth/logout",
    tag = "Auth",
    responses(
        (status = 204, description = "Current device session revoked"),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn auth_logout() -> impl IntoResponse {
    phase2_not_implemented("POST /api/auth/logout")
}

#[utoipa::path(
    get,
    path = "/api/auth/sessions",
    tag = "Auth",
    responses(
        (status = 200, description = "List active device sessions", body = [SessionInfo]),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn auth_list_sessions() -> impl IntoResponse {
    phase2_not_implemented("GET /api/auth/sessions")
}

#[utoipa::path(
    delete,
    path = "/api/auth/sessions/{id}",
    tag = "Auth",
    params(("id" = String, Path, description = "Public session UUIDv7")),
    responses(
        (status = 204, description = "Target device session revoked"),
        (status = 404, description = "Session not found", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn auth_revoke_session(Path(_id): Path<String>) -> impl IntoResponse {
    phase2_not_implemented("DELETE /api/auth/sessions/{id}")
}

#[utoipa::path(
    post,
    path = "/api/sync/push",
    tag = "Sync",
    request_body = SyncEntityBatch,
    responses(
        (status = 200, description = "Idempotent LWW batch push result", body = SyncPushResponse),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 426, description = "Client X-Sync-Protocol mismatch", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn sync_push(Json(_batch): Json<SyncEntityBatch>) -> impl IntoResponse {
    phase2_not_implemented("POST /api/sync/push")
}

#[utoipa::path(
    get,
    path = "/api/sync/pull",
    tag = "Sync",
    params(SyncPullQuery),
    responses(
        (status = 200, description = "Delta records within unified server_seq window", body = SyncPullResponse),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 426, description = "Client X-Sync-Protocol mismatch", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn sync_pull(Query(_query): Query<SyncPullQuery>) -> impl IntoResponse {
    phase2_not_implemented("GET /api/sync/pull")
}

#[utoipa::path(
    get,
    path = "/api/export",
    tag = "Sync",
    responses(
        (status = 200, description = "Full JSON backup snapshot including tombstones", body = ExportEnvelope),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 501, description = "Scheduled for Phase 2", body = ErrorResponse)
    )
)]
pub async fn export_all() -> impl IntoResponse {
    phase2_not_implemented("GET /api/export")
}

async fn serve_embedded_spa(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    if raw_path.starts_with("api/") {
        return (
            StatusCode::NOT_FOUND,
            Json(ErrorResponse {
                error: "not_found".to_string(),
                message: format!("Unknown API route: /{}", raw_path),
            }),
        )
            .into_response();
    }

    let candidate = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(asset) = WebAssets::get(candidate) {
        return asset_response(candidate, asset.data.into_owned());
    }

    // SPA fallback to index.html for client-side routes
    if let Some(index) = WebAssets::get("index.html") {
        return asset_response("index.html", index.data.into_owned());
    }

    (
        StatusCode::NOT_FOUND,
        "Frontend bundle not built yet. Run `pnpm build` in web/.",
    )
        .into_response()
}

fn asset_response(path: &str, body: Vec<u8>) -> Response {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    ([(header::CONTENT_TYPE, mime.as_ref().to_string())], body).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_pool;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    #[tokio::test]
    async fn health_endpoint_and_server_seeding_work() {
        let pool = init_pool("sqlite::memory:").await.expect("init memory db");

        let seeded: Vec<(String, i64)> =
            sqlx::query_as("SELECT name, sort_order FROM tag_categories ORDER BY sort_order ASC")
                .fetch_all(&pool)
                .await
                .expect("query seeded categories");
        assert_eq!(
            seeded,
            vec![
                ("Mood".to_string(), 0),
                ("Trigger".to_string(), 1),
                ("Location".to_string(), 2),
                ("Device".to_string(), 3),
            ]
        );

        let server_seq: i64 =
            sqlx::query_scalar("SELECT value FROM sync_meta WHERE key = 'server_seq'")
                .fetch_one(&pool)
                .await
                .expect("query server_seq");
        assert_eq!(server_seq, 4);

        // Verify singleton tracker_config accepts 'default' and rejects any other id
        sqlx::query(
            "INSERT INTO tracker_config (id, started_at, reminder_note, client_updated_at, server_seq)
             VALUES ('default', 1700000000000, 'Stay clear', 1700000000000, 5)",
        )
        .execute(&pool)
        .await
        .expect("insert default tracker_config");

        let invalid_config_res = sqlx::query(
            "INSERT INTO tracker_config (id, started_at, reminder_note, client_updated_at, server_seq)
             VALUES ('other', 1700000000000, NULL, 1700000000000, 6)",
        )
        .execute(&pool)
        .await;
        assert!(invalid_config_res.is_err(), "tracker_config must enforce id = 'default'");

        // Verify log_entries accepts inserts without habit_id
        sqlx::query(
            "INSERT INTO log_entries (id, entry_type, occurred_at, occurred_tz, intensity, tag_ids, thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq)
             VALUES ('01900000-0000-7000-8000-000000000001', 'urge', 1700000001000, 'UTC', 3, '[]', NULL, 0, 1700000001000, 1700000001000, NULL, 6)",
        )
        .execute(&pool)
        .await
        .expect("insert log_entry without habit_id");

        let app = build_router(AppState { db: pool });
        let response = app
            .oneshot(Request::builder().uri("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[test]
    fn openapi_contains_all_sync_and_auth_paths() {
        let doc = ApiDoc::openapi();
        let json = serde_json::to_value(&doc).expect("serialize openapi");
        let paths = json["paths"].as_object().expect("paths map");
        for expected in [
            "/api/health",
            "/api/auth/login",
            "/api/auth/logout",
            "/api/auth/sessions",
            "/api/auth/sessions/{id}",
            "/api/sync/push",
            "/api/sync/pull",
            "/api/export",
        ] {
            assert!(paths.contains_key(expected), "missing path {expected}");
        }

        let schemas = json["components"]["schemas"]
            .as_object()
            .expect("schemas map");
        assert!(schemas.contains_key("TrackerConfigDto"), "missing TrackerConfigDto");
        assert!(!schemas.contains_key("HabitDto"), "HabitDto should be removed");
        let log_props = schemas["LogEntryDto"]["properties"]
            .as_object()
            .expect("LogEntryDto properties");
        assert!(!log_props.contains_key("habit_id"), "habit_id should be removed from LogEntryDto");
    }
}
