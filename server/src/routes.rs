use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{ConnectInfo, Extension, Path, Query, State};
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use rust_embed::Embed;
use sqlx::{Row, SqlitePool};
use utoipa::OpenApi;
use uuid::Uuid;

use crate::auth::{
    AuthenticatedSession, LoginRateLimiter, extract_client_key, generate_session_token, now_ms,
    require_sync_protocol, verify_password,
};
use crate::dto::{
    EntryType, ErrorResponse, ExportEnvelope, HealthResponse, LogEntryDto, LoginRequest,
    LoginResponse, SYNC_PROTOCOL_VERSION, SessionInfo, SyncConflict, SyncEntityBatch,
    SyncPullQuery, SyncPullResponse, SyncPushResponse, TagCategoryDto, TagDto, TrackerConfigDto,
    UrgeTarget,
};
use crate::sync::{self, SyncError};

pub const DEFAULT_LOGIN_MAX_ATTEMPTS: usize = 10;
pub const DEFAULT_LOGIN_WINDOW_SECS: u64 = 60;

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub password_hash: Option<String>,
    pub login_limiter: Arc<LoginRateLimiter>,
}

impl AppState {
    pub fn new(db: SqlitePool, password_hash: Option<String>) -> Self {
        Self {
            db,
            password_hash,
            login_limiter: Arc::new(LoginRateLimiter::new(
                DEFAULT_LOGIN_MAX_ATTEMPTS,
                Duration::from_secs(DEFAULT_LOGIN_WINDOW_SECS),
            )),
        }
    }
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
        UrgeTarget,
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
    let sync_routes = Router::new()
        .route("/api/sync/push", post(sync_push))
        .route("/api/sync/pull", get(sync_pull))
        .layer(middleware::from_fn(require_sync_protocol));

    Router::new()
        .route("/api/health", get(health))
        .route("/api/openapi.json", get(openapi_json))
        .route("/api/auth/login", post(auth_login))
        .route("/api/auth/logout", post(auth_logout))
        .route("/api/auth/sessions", get(auth_list_sessions))
        .route("/api/auth/sessions/{id}", delete(auth_revoke_session))
        .route("/api/export", get(export_all))
        .merge(sync_routes)
        .fallback(serve_embedded_spa)
        .with_state(state)
}

async fn openapi_json() -> impl IntoResponse {
    Json(ApiDoc::openapi())
}

fn error_response(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (
        status,
        Json(ErrorResponse {
            error: code.to_string(),
            message: message.into(),
        }),
    )
        .into_response()
}

fn sync_error_response(err: SyncError) -> Response {
    match err {
        SyncError::BadRequest(msg) => error_response(StatusCode::BAD_REQUEST, "bad_request", msg),
        SyncError::Database(db_err) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_error",
            db_err.to_string(),
        ),
    }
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
        Err(err) => error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            err.to_string(),
        ),
    }
}

#[utoipa::path(
    post,
    path = "/api/auth/login",
    tag = "Auth",
    request_body = LoginRequest,
    responses(
        (status = 200, description = "Device session created", body = LoginResponse),
        (status = 400, description = "Invalid login payload", body = ErrorResponse),
        (status = 401, description = "Invalid password", body = ErrorResponse),
        (status = 429, description = "Rate limit exceeded", body = ErrorResponse),
        (status = 503, description = "Server password not configured", body = ErrorResponse)
    )
)]
pub async fn auth_login(
    State(state): State<AppState>,
    headers: HeaderMap,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(payload): Json<LoginRequest>,
) -> Response {
    let client_key = extract_client_key(&headers, connect_info.map(|c| c.0 .0));
    if !state.login_limiter.check_and_record(&client_key) {
        return error_response(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many login attempts. Please wait a minute and try again.",
        );
    }

    let Some(password_hash) = state.password_hash.clone() else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_not_configured",
            "APP_PASSWORD_HASH is not configured on this server.",
        );
    };

    let device_name = payload.device_name.trim().to_string();
    if device_name.is_empty() {
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid_device_name",
            "device_name must not be empty.",
        );
    }
    let device_name: String = device_name.chars().take(120).collect();

    let password = payload.password;
    let is_valid = tokio::task::spawn_blocking(move || verify_password(&password, &password_hash))
        .await
        .unwrap_or(false);

    if !is_valid {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "invalid_password",
            "Invalid password.",
        );
    }

    let session_id = Uuid::now_v7().to_string();
    let (raw_token, token_hash) = generate_session_token();
    let now = now_ms();

    if let Err(err) = sqlx::query(
        "INSERT INTO sessions (id, token_hash, device_name, created_at, last_used_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )
    .bind(&session_id)
    .bind(&token_hash)
    .bind(&device_name)
    .bind(now)
    .bind(now)
    .execute(&state.db)
    .await
    {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_error",
            err.to_string(),
        );
    }

    (
        StatusCode::OK,
        Json(LoginResponse {
            session_id,
            token: raw_token,
        }),
    )
        .into_response()
}

#[utoipa::path(
    post,
    path = "/api/auth/logout",
    tag = "Auth",
    responses(
        (status = 204, description = "Current device session revoked"),
        (status = 401, description = "Unauthorized", body = ErrorResponse)
    )
)]
pub async fn auth_logout(
    State(state): State<AppState>,
    session: AuthenticatedSession,
) -> Response {
    if let Err(err) = sqlx::query("DELETE FROM sessions WHERE token_hash = ?1")
        .bind(&session.token_hash)
        .execute(&state.db)
        .await
    {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_error",
            err.to_string(),
        );
    }

    StatusCode::NO_CONTENT.into_response()
}

#[utoipa::path(
    get,
    path = "/api/auth/sessions",
    tag = "Auth",
    responses(
        (status = 200, description = "List active device sessions", body = [SessionInfo]),
        (status = 401, description = "Unauthorized", body = ErrorResponse)
    )
)]
pub async fn auth_list_sessions(
    State(state): State<AppState>,
    session: AuthenticatedSession,
) -> Response {
    let rows = match sqlx::query(
        "SELECT id, device_name, created_at, last_used_at
         FROM sessions
         ORDER BY last_used_at DESC",
    )
    .fetch_all(&state.db)
    .await
    {
        Ok(r) => r,
        Err(err) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "database_error",
                err.to_string(),
            );
        }
    };

    let sessions: Vec<SessionInfo> = rows
        .into_iter()
        .map(|row| {
            let id: String = row.get("id");
            SessionInfo {
                is_current: id == session.id,
                id,
                device_name: row.get("device_name"),
                created_at: row.get("created_at"),
                last_used_at: row.get("last_used_at"),
            }
        })
        .collect();

    (StatusCode::OK, Json(sessions)).into_response()
}

#[utoipa::path(
    delete,
    path = "/api/auth/sessions/{id}",
    tag = "Auth",
    params(("id" = String, Path, description = "Public session UUIDv7")),
    responses(
        (status = 204, description = "Target device session revoked"),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 404, description = "Session not found", body = ErrorResponse)
    )
)]
pub async fn auth_revoke_session(
    State(state): State<AppState>,
    _session: AuthenticatedSession,
    Path(id): Path<String>,
) -> Response {
    match sqlx::query("DELETE FROM sessions WHERE id = ?1")
        .bind(&id)
        .execute(&state.db)
        .await
    {
        Ok(res) if res.rows_affected() == 0 => error_response(
            StatusCode::NOT_FOUND,
            "session_not_found",
            format!("Session {id} not found."),
        ),
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_error",
            err.to_string(),
        ),
    }
}

#[utoipa::path(
    post,
    path = "/api/sync/push",
    tag = "Sync",
    request_body = SyncEntityBatch,
    responses(
        (status = 200, description = "Idempotent LWW batch push result", body = SyncPushResponse),
        (status = 400, description = "Invalid sync payload", body = ErrorResponse),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 426, description = "Client X-Sync-Protocol mismatch", body = ErrorResponse)
    )
)]
pub async fn sync_push(
    State(state): State<AppState>,
    _session: AuthenticatedSession,
    Json(batch): Json<SyncEntityBatch>,
) -> Response {
    match sync::process_push(&state.db, batch).await {
        Ok(result) => (StatusCode::OK, Json(result)).into_response(),
        Err(err) => sync_error_response(err),
    }
}

#[utoipa::path(
    get,
    path = "/api/sync/pull",
    tag = "Sync",
    params(SyncPullQuery),
    responses(
        (status = 200, description = "Delta records within unified server_seq window", body = SyncPullResponse),
        (status = 401, description = "Unauthorized", body = ErrorResponse),
        (status = 426, description = "Client X-Sync-Protocol mismatch", body = ErrorResponse)
    )
)]
pub async fn sync_pull(
    State(state): State<AppState>,
    _session: AuthenticatedSession,
    Query(query): Query<SyncPullQuery>,
) -> Response {
    match sync::process_pull(&state.db, query.since, query.limit).await {
        Ok(result) => (StatusCode::OK, Json(result)).into_response(),
        Err(err) => sync_error_response(err),
    }
}

#[utoipa::path(
    get,
    path = "/api/export",
    tag = "Sync",
    responses(
        (status = 200, description = "Full JSON backup snapshot including tombstones", body = ExportEnvelope),
        (status = 401, description = "Unauthorized", body = ErrorResponse)
    )
)]
pub async fn export_all(
    State(state): State<AppState>,
    _session: AuthenticatedSession,
) -> Response {
    match sync::build_export_envelope(&state.db).await {
        Ok(envelope) => (StatusCode::OK, Json(envelope)).into_response(),
        Err(err) => sync_error_response(err),
    }
}

async fn serve_embedded_spa(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    if raw_path.starts_with("api/") {
        return error_response(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("Unknown API route: /{}", raw_path),
        );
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
    use crate::auth::hash_password;
    use crate::backup::run_backup_once;
    use crate::db::init_pool;
    use axum::body::{Body, to_bytes};
    use axum::http::Request;
    use tower::ServiceExt;

    async fn read_json<T: serde::de::DeserializeOwned>(response: Response) -> T {
        let bytes = to_bytes(response.into_body(), 16 * 1024 * 1024)
            .await
            .expect("collect body");
        serde_json::from_slice(&bytes).expect("parse json response")
    }

    async fn login_device(app: &Router, password: &str, device_name: &str) -> LoginResponse {
        let req = Request::builder()
            .method("POST")
            .uri("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_vec(&LoginRequest {
                    password: password.to_string(),
                    device_name: device_name.to_string(),
                })
                .unwrap(),
            ))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        read_json(resp).await
    }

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

        let app = build_router(AppState::new(pool, None));
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn auth_lifecycle_and_rate_limiting_work() {
        let pool = init_pool("sqlite::memory:").await.expect("init memory db");

        // Unconfigured password -> 503
        let unconfigured_app = build_router(AppState::new(pool.clone(), None));
        let req = Request::builder()
            .method("POST")
            .uri("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_vec(&LoginRequest {
                    password: "secret".to_string(),
                    device_name: "Phone".to_string(),
                })
                .unwrap(),
            ))
            .unwrap();
        assert_eq!(
            unconfigured_app.oneshot(req).await.unwrap().status(),
            StatusCode::SERVICE_UNAVAILABLE
        );

        let phc = hash_password("correct-horse-battery").expect("hash password");
        let app = build_router(AppState::new(pool.clone(), Some(phc.clone())));

        // Wrong password -> 401
        let bad_req = Request::builder()
            .method("POST")
            .uri("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_vec(&LoginRequest {
                    password: "wrong".to_string(),
                    device_name: "Phone".to_string(),
                })
                .unwrap(),
            ))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(bad_req).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );

        // Two devices login
        let s1 = login_device(&app, "correct-horse-battery", "Pixel 9").await;
        let s2 = login_device(&app, "correct-horse-battery", "Laptop").await;

        // List sessions from s1 marks s1 as is_current
        let list_req = Request::builder()
            .uri("/api/auth/sessions")
            .header(header::AUTHORIZATION, format!("Bearer {}", s1.token))
            .body(Body::empty())
            .unwrap();
        let list_resp = app.clone().oneshot(list_req).await.unwrap();
        assert_eq!(list_resp.status(), StatusCode::OK);
        let sessions: Vec<SessionInfo> = read_json(list_resp).await;
        assert_eq!(sessions.len(), 2);
        assert!(sessions.iter().any(|s| s.id == s1.session_id && s.is_current));
        assert!(sessions.iter().any(|s| s.id == s2.session_id && !s.is_current));

        // Revoke s2 from s1 -> 204, unknown id -> 404
        let revoke_req = Request::builder()
            .method("DELETE")
            .uri(format!("/api/auth/sessions/{}", s2.session_id))
            .header(header::AUTHORIZATION, format!("Bearer {}", s1.token))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(revoke_req).await.unwrap().status(),
            StatusCode::NO_CONTENT
        );

        let revoke_missing = Request::builder()
            .method("DELETE")
            .uri("/api/auth/sessions/nonexistent")
            .header(header::AUTHORIZATION, format!("Bearer {}", s1.token))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(revoke_missing).await.unwrap().status(),
            StatusCode::NOT_FOUND
        );

        // Revoked s2 token -> 401
        let s2_check = Request::builder()
            .uri("/api/auth/sessions")
            .header(header::AUTHORIZATION, format!("Bearer {}", s2.token))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(s2_check).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );

        // Logout s1 -> 204, subsequent call -> 401
        let logout_req = Request::builder()
            .method("POST")
            .uri("/api/auth/logout")
            .header(header::AUTHORIZATION, format!("Bearer {}", s1.token))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(logout_req).await.unwrap().status(),
            StatusCode::NO_CONTENT
        );

        let after_logout = Request::builder()
            .uri("/api/auth/sessions")
            .header(header::AUTHORIZATION, format!("Bearer {}", s1.token))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(after_logout).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );

        // Rate limiting returns 429 after max attempts
        let limited_app = build_router(AppState {
            db: pool,
            password_hash: Some(phc),
            login_limiter: Arc::new(LoginRateLimiter::new(2, Duration::from_secs(60))),
        });
        for expected in [StatusCode::UNAUTHORIZED, StatusCode::UNAUTHORIZED, StatusCode::TOO_MANY_REQUESTS] {
            let req = Request::builder()
                .method("POST")
                .uri("/api/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-forwarded-for", "203.0.113.7")
                .body(Body::from(
                    serde_json::to_vec(&LoginRequest {
                        password: "nope".to_string(),
                        device_name: "Bot".to_string(),
                    })
                    .unwrap(),
                ))
                .unwrap();
            assert_eq!(limited_app.clone().oneshot(req).await.unwrap().status(), expected);
        }
    }

    #[tokio::test]
    async fn sync_protocol_middleware_lww_pagination_and_export_work() {
        let pool = init_pool("sqlite::memory:").await.expect("init memory db");
        let phc = hash_password("pw123").expect("hash");
        let app = build_router(AppState::new(pool, Some(phc)));
        let session = login_device(&app, "pw123", "Desktop").await;

        // Missing or wrong X-Sync-Protocol -> 426 Upgrade Required
        for header_val in [None, Some("999")] {
            let mut builder = Request::builder()
                .uri("/api/sync/pull?since=0&limit=10")
                .header(header::AUTHORIZATION, format!("Bearer {}", session.token));
            if let Some(v) = header_val {
                builder = builder.header("x-sync-protocol", v);
            }
            let resp = app.clone().oneshot(builder.body(Body::empty()).unwrap()).await.unwrap();
            assert_eq!(resp.status(), StatusCode::UPGRADE_REQUIRED);

            let mut push_builder = Request::builder()
                .method("POST")
                .uri("/api/sync/push")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {}", session.token));
            if let Some(v) = header_val {
                push_builder = push_builder.header("x-sync-protocol", v);
            }
            let push_resp = app
                .clone()
                .oneshot(push_builder.body(Body::from("{}")).unwrap())
                .await
                .unwrap();
            assert_eq!(push_resp.status(), StatusCode::UPGRADE_REQUIRED);
        }

        // Push in dependency order: tracker_config, tag_category, tag, log_entry (plus tombstoned entry)
        let cat_id = "01900000-0000-7000-8000-000000000100".to_string();
        let tag_id = "01900000-0000-7000-8000-000000000200".to_string();
        let entry_id = "01900000-0000-7000-8000-000000000300".to_string();
        let deleted_id = "01900000-0000-7000-8000-000000000301".to_string();

        let batch = SyncEntityBatch {
            tracker_config: Some(TrackerConfigDto {
                started_at: 1_700_000_000_000,
                reminder_note: Some("Stay sharp".to_string()),
                client_updated_at: 1_700_000_010_000,
                server_seq: None,
            }),
            tag_categories: vec![TagCategoryDto {
                id: cat_id.clone(),
                name: "Custom".to_string(),
                sort_order: 10,
                created_at: 1_700_000_010_000,
                client_updated_at: 1_700_000_010_000,
                deleted_at: None,
                server_seq: None,
            }],
            tags: vec![TagDto {
                id: tag_id.clone(),
                category_id: cat_id.clone(),
                label: "Late night".to_string(),
                color: None,
                created_at: 1_700_000_010_000,
                client_updated_at: 1_700_000_010_000,
                deleted_at: None,
                server_seq: None,
            }],
            log_entries: vec![
                LogEntryDto {
                    id: entry_id.clone(),
                    entry_type: EntryType::Urge,
                    occurred_at: 1_700_000_020_000,
                    occurred_tz: "Europe/Rome".to_string(),
                    urge_target: Some(UrgeTarget::Porn),
                    watched_porn: None,
                    masturbated: None,
                    orgasmed: None,
                    duration_minutes: None,
                    energy: Some(3),
                    horniness: Some(4),
                    tag_ids: vec![tag_id.clone()],
                    thoughts: Some("Server newer note".to_string()),
                    is_complete: true,
                    created_at: 1_700_000_020_000,
                    client_updated_at: 1_700_000_050_000,
                    deleted_at: None,
                    server_seq: None,
                },
                LogEntryDto {
                    id: deleted_id.clone(),
                    entry_type: EntryType::Solo,
                    occurred_at: 1_700_000_025_000,
                    occurred_tz: "UTC".to_string(),
                    urge_target: None,
                    watched_porn: Some(true),
                    masturbated: Some(true),
                    orgasmed: Some(false),
                    duration_minutes: Some(45),
                    energy: None,
                    horniness: Some(5),
                    tag_ids: vec![],
                    thoughts: None,
                    is_complete: false,
                    created_at: 1_700_000_025_000,
                    client_updated_at: 1_700_000_026_000,
                    deleted_at: Some(1_700_000_026_000),
                    server_seq: None,
                },
            ],
        };

        let push_req = Request::builder()
            .method("POST")
            .uri("/api/sync/push")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
            .header("x-sync-protocol", SYNC_PROTOCOL_VERSION.to_string())
            .body(Body::from(serde_json::to_vec(&batch).unwrap()))
            .unwrap();
        let push_resp = app.clone().oneshot(push_req).await.unwrap();
        assert_eq!(push_resp.status(), StatusCode::OK);
        let push_body: SyncPushResponse = read_json(push_resp).await;
        assert_eq!(push_body.accepted.len(), 5);
        assert!(push_body.conflicts.is_empty());
        assert_eq!(push_body.server_seq, 9); // 4 seeded + 5 pushed

        // Push stale entry -> returns conflict with server winner
        let stale_batch = SyncEntityBatch {
            log_entries: vec![LogEntryDto {
                id: entry_id.clone(),
                entry_type: EntryType::Urge,
                occurred_at: 1_700_000_020_000,
                occurred_tz: "Europe/Rome".to_string(),
                urge_target: Some(UrgeTarget::Both),
                watched_porn: None,
                masturbated: None,
                orgasmed: None,
                duration_minutes: None,
                energy: Some(2),
                horniness: Some(2),
                tag_ids: vec![],
                thoughts: Some("Stale local note".to_string()),
                is_complete: false,
                created_at: 1_700_000_020_000,
                client_updated_at: 1_700_000_030_000, // older than 50_000
                deleted_at: None,
                server_seq: None,
            }],
            ..Default::default()
        };
        let stale_req = Request::builder()
            .method("POST")
            .uri("/api/sync/push")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
            .header("x-sync-protocol", SYNC_PROTOCOL_VERSION.to_string())
            .body(Body::from(serde_json::to_vec(&stale_batch).unwrap()))
            .unwrap();
        let stale_resp = app.clone().oneshot(stale_req).await.unwrap();
        assert_eq!(stale_resp.status(), StatusCode::OK);
        let stale_body: SyncPushResponse = read_json(stale_resp).await;
        assert!(stale_body.accepted.is_empty());
        assert_eq!(stale_body.conflicts.len(), 1);
        match &stale_body.conflicts[0] {
            SyncConflict::LogEntry(winner) => {
                assert_eq!(winner.thoughts.as_deref(), Some("Server newer note"));
            }
            other => panic!("Expected LogEntry conflict, got {other:?}"),
        }

        // Unified pagination across all 4 tables with limit=2 (9 total rows -> 5 pages)
        let mut cursor = 0_i64;
        let mut total_cats = 0;
        let mut total_tags = 0;
        let mut total_entries = 0;
        let mut saw_config = false;
        let mut pages = 0;

        loop {
            let pull_req = Request::builder()
                .uri(format!("/api/sync/pull?since={cursor}&limit=2"))
                .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
                .header("x-sync-protocol", SYNC_PROTOCOL_VERSION.to_string())
                .body(Body::empty())
                .unwrap();
            let pull_resp = app.clone().oneshot(pull_req).await.unwrap();
            assert_eq!(pull_resp.status(), StatusCode::OK);
            let page: SyncPullResponse = read_json(pull_resp).await;
            pages += 1;
            if page.tracker_config.is_some() {
                saw_config = true;
            }
            total_cats += page.tag_categories.len();
            total_tags += page.tags.len();
            total_entries += page.log_entries.len();
            assert!(page.next_cursor > cursor);
            cursor = page.next_cursor;
            if !page.has_more {
                break;
            }
        }

        assert_eq!(pages, 5);
        assert!(saw_config);
        assert_eq!(total_cats, 5); // 4 seeded + 1 pushed
        assert_eq!(total_tags, 1);
        assert_eq!(total_entries, 2);
        assert_eq!(cursor, 9);

        // Export includes soft-delete tombstones
        let export_req = Request::builder()
            .uri("/api/export")
            .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
            .body(Body::empty())
            .unwrap();
        let export_resp = app.clone().oneshot(export_req).await.unwrap();
        assert_eq!(export_resp.status(), StatusCode::OK);
        let export: ExportEnvelope = read_json(export_resp).await;
        assert_eq!(export.schema_version, 2);
        assert!(export.data.tracker_config.is_some());
        assert_eq!(export.data.tag_categories.len(), 5);
        assert_eq!(export.data.tags.len(), 1);
        assert_eq!(export.data.log_entries.len(), 2);
        assert!(
            export
                .data
                .log_entries
                .iter()
                .any(|e| e.id == deleted_id
                    && e.entry_type == EntryType::Solo
                    && e.watched_porn == Some(true)
                    && e.masturbated == Some(true)
                    && e.orgasmed == Some(false)
                    && e.duration_minutes == Some(45)
                    && e.deleted_at.is_some())
        );

        // Round-trip sex & check_in entries and verify validation rejects bad ranges
        let sex_id = "01900000-0000-7000-8000-000000000400".to_string();
        let checkin_id = "01900000-0000-7000-8000-000000000401".to_string();
        let extra_batch = SyncEntityBatch {
            log_entries: vec![
                LogEntryDto {
                    id: sex_id.clone(),
                    entry_type: EntryType::Sex,
                    occurred_at: 1_700_000_030_000,
                    occurred_tz: "UTC".to_string(),
                    urge_target: None,
                    watched_porn: None,
                    masturbated: None,
                    orgasmed: Some(true),
                    duration_minutes: Some(30),
                    energy: Some(4),
                    horniness: Some(5),
                    tag_ids: vec![],
                    thoughts: None,
                    is_complete: true,
                    created_at: 1_700_000_030_000,
                    client_updated_at: 1_700_000_030_000,
                    deleted_at: None,
                    server_seq: None,
                },
                LogEntryDto {
                    id: checkin_id.clone(),
                    entry_type: EntryType::CheckIn,
                    occurred_at: 1_700_000_040_000,
                    occurred_tz: "UTC".to_string(),
                    urge_target: None,
                    watched_porn: None,
                    masturbated: None,
                    orgasmed: None,
                    duration_minutes: None,
                    energy: Some(3),
                    horniness: Some(2),
                    tag_ids: vec![tag_id.clone()],
                    thoughts: Some("Feeling steady".to_string()),
                    is_complete: true,
                    created_at: 1_700_000_040_000,
                    client_updated_at: 1_700_000_040_000,
                    deleted_at: None,
                    server_seq: None,
                },
            ],
            ..Default::default()
        };
        let extra_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/sync/push")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
                    .header("x-sync-protocol", SYNC_PROTOCOL_VERSION.to_string())
                    .body(Body::from(serde_json::to_vec(&extra_batch).unwrap()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(extra_resp.status(), StatusCode::OK);

        let pull_extra: SyncPullResponse = read_json(
            app.clone()
                .oneshot(
                    Request::builder()
                        .uri("/api/sync/pull?since=9&limit=10")
                        .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
                        .header("x-sync-protocol", SYNC_PROTOCOL_VERSION.to_string())
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap(),
        )
        .await;
        assert_eq!(pull_extra.log_entries.len(), 2);
        let pulled_sex = pull_extra
            .log_entries
            .iter()
            .find(|e| e.id == sex_id)
            .unwrap();
        assert_eq!(pulled_sex.entry_type, EntryType::Sex);
        assert_eq!(pulled_sex.orgasmed, Some(true));
        assert_eq!(pulled_sex.horniness, Some(5));
        assert_eq!(pulled_sex.duration_minutes, Some(30));

        let pulled_checkin = pull_extra
            .log_entries
            .iter()
            .find(|e| e.id == checkin_id)
            .unwrap();
        assert_eq!(pulled_checkin.entry_type, EntryType::CheckIn);
        assert_eq!(pulled_checkin.energy, Some(3));
        assert_eq!(pulled_checkin.horniness, Some(2));
        assert_eq!(pulled_checkin.tag_ids, vec![tag_id]);

        // Validation rejects out-of-range energy, horniness, and duration_minutes
        for bad_entry in [
            LogEntryDto {
                id: "bad-energy".to_string(),
                energy: Some(6),
                ..pulled_checkin.clone()
            },
            LogEntryDto {
                id: "bad-horniness".to_string(),
                horniness: Some(0),
                ..pulled_checkin.clone()
            },
            LogEntryDto {
                id: "bad-duration".to_string(),
                duration_minutes: Some(0),
                ..pulled_sex.clone()
            },
        ] {
            let bad_batch = SyncEntityBatch {
                log_entries: vec![bad_entry],
                ..Default::default()
            };
            let bad_resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method("POST")
                        .uri("/api/sync/push")
                        .header(header::CONTENT_TYPE, "application/json")
                        .header(header::AUTHORIZATION, format!("Bearer {}", session.token))
                        .header("x-sync-protocol", SYNC_PROTOCOL_VERSION.to_string())
                        .body(Body::from(serde_json::to_vec(&bad_batch).unwrap()))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(bad_resp.status(), StatusCode::BAD_REQUEST);
        }
    }

    #[tokio::test]
    async fn expand_log_entries_migration_preserves_legacy_rows() {
        let base_dir =
            std::env::temp_dir().join(format!("cadence-migrate-test-{}", Uuid::now_v7()));
        tokio::fs::create_dir_all(&base_dir).await.unwrap();
        let db_path = base_dir.join("legacy.db");
        let db_url = format!("sqlite://{}?mode=rwc", db_path.display());

        // Apply only the initial schema migration and seed legacy rows
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .connect(&db_url)
            .await
            .unwrap();
        let initial_sql = include_str!("../migrations/20261212000001_initial_schema.sql");
        sqlx::query(initial_sql).execute(&pool).await.unwrap();
        sqlx::query(
            "INSERT INTO log_entries (id, entry_type, occurred_at, occurred_tz, intensity, tag_ids, thoughts, is_complete, created_at, client_updated_at, deleted_at, server_seq)
             VALUES ('legacy-urge', 'urge', 1000, 'UTC', 4, '[]', 'urge note', 1, 1000, 1000, NULL, 1),
                    ('legacy-relapse', 'relapse', 2000, 'UTC', 5, '[]', 'relapse note', 0, 2000, 2000, NULL, 2)",
        )
        .execute(&pool)
        .await
        .unwrap();

        // Run the expand migration
        let expand_sql = include_str!("../migrations/20261223000001_expand_log_entries.sql");
        sqlx::query(expand_sql).execute(&pool).await.unwrap();

        let rows: Vec<(String, String, Option<i64>, Option<i64>, Option<i64>, Option<i64>)> =
            sqlx::query_as(
                "SELECT id, entry_type, watched_porn, masturbated, orgasmed, horniness
                 FROM log_entries ORDER BY occurred_at ASC",
            )
            .fetch_all(&pool)
            .await
            .unwrap();

        assert_eq!(
            rows,
            vec![
                ("legacy-urge".to_string(), "urge".to_string(), None, None, None, Some(4)),
                ("legacy-relapse".to_string(), "solo".to_string(), Some(1), None, None, Some(5)),
            ]
        );

        pool.close().await;
        let _ = tokio::fs::remove_dir_all(&base_dir).await;
    }

    #[tokio::test]
    async fn vacuum_into_backup_creates_valid_snapshot_and_prunes() {
        let base_dir =
            std::env::temp_dir().join(format!("cadence-backup-test-{}", Uuid::now_v7()));
        let db_path = base_dir.join("live.db");
        let backup_dir = base_dir.join("backups");
        tokio::fs::create_dir_all(&base_dir).await.unwrap();

        let db_url = format!("sqlite://{}?mode=rwc", db_path.display());
        let pool = init_pool(&db_url).await.expect("init file db");

        let p1 = run_backup_once(&pool, &backup_dir, 2)
            .await
            .expect("backup 1");
        tokio::time::sleep(Duration::from_millis(10)).await;
        let p2 = run_backup_once(&pool, &backup_dir, 2)
            .await
            .expect("backup 2");
        tokio::time::sleep(Duration::from_millis(10)).await;
        let p3 = run_backup_once(&pool, &backup_dir, 2)
            .await
            .expect("backup 3");

        assert!(!p1.exists(), "oldest backup should be pruned");
        assert!(p2.exists(), "second backup should remain");
        assert!(p3.exists(), "newest backup should remain");

        // Verify snapshot is a valid readable SQLite DB containing seeded categories
        let snap_pool = sqlx::sqlite::SqlitePoolOptions::new()
            .connect(&format!("sqlite://{}?mode=ro", p3.display()))
            .await
            .expect("open snapshot");
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tag_categories")
            .fetch_one(&snap_pool)
            .await
            .expect("query snapshot");
        assert_eq!(count, 4);

        snap_pool.close().await;
        pool.close().await;
        let _ = tokio::fs::remove_dir_all(&base_dir).await;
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
        assert!(schemas.contains_key("TrackerConfigDto"));
        assert!(!schemas.contains_key("HabitDto"));
        let log_props = schemas["LogEntryDto"]["properties"]
            .as_object()
            .expect("LogEntryDto properties");
        assert!(!log_props.contains_key("habit_id"));
        assert!(!log_props.contains_key("intensity"));
        for prop in [
            "urge_target",
            "watched_porn",
            "masturbated",
            "orgasmed",
            "duration_minutes",
            "energy",
            "horniness",
        ] {
            assert!(log_props.contains_key(prop), "missing LogEntryDto property {prop}");
        }
        assert!(schemas.contains_key("UrgeTarget"));
    }
}
