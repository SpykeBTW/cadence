use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use axum::Json;
use axum::extract::{FromRequestParts, Request};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use rand::RngCore;
use rand::rngs::OsRng;
use sha2::{Digest, Sha256};

use crate::dto::{ErrorResponse, SYNC_PROTOCOL_VERSION};
use crate::routes::AppState;

/// Current UTC timestamp in epoch milliseconds.
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

/// Hash a plaintext password into an Argon2id PHC string.
pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|err| format!("Failed to hash password: {err}"))
}

/// Verify a plaintext password against a stored Argon2id PHC hash string.
pub fn verify_password(password: &str, phc_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(phc_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Generate a cryptographically random 32-byte opaque bearer token (hex)
/// and its SHA-256 hex digest for storage.
pub fn generate_session_token() -> (String, String) {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let raw_token = hex::encode(bytes);
    let token_hash = hash_token(&raw_token);
    (raw_token, token_hash)
}

/// Compute the SHA-256 hex digest of a raw bearer token.
pub fn hash_token(raw_token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(raw_token.as_bytes());
    hex::encode(hasher.finalize())
}

/// In-memory sliding-window rate limiter keyed by client IP string.
pub struct LoginRateLimiter {
    max_attempts: usize,
    window: Duration,
    buckets: Mutex<HashMap<String, Vec<Instant>>>,
}

impl LoginRateLimiter {
    pub fn new(max_attempts: usize, window: Duration) -> Self {
        Self {
            max_attempts,
            window,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Returns `true` if the attempt is allowed and recorded, or `false` if rate-limited.
    pub fn check_and_record(&self, key: &str) -> bool {
        let now = Instant::now();
        let cutoff = now.checked_sub(self.window).unwrap_or(now);

        let mut map = self
            .buckets
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if map.len() > 1024 {
            map.retain(|_, attempts| {
                attempts.retain(|&ts| ts >= cutoff);
                !attempts.is_empty()
            });
        }

        let attempts = map.entry(key.to_string()).or_default();
        attempts.retain(|&ts| ts >= cutoff);

        if attempts.len() >= self.max_attempts {
            return false;
        }

        attempts.push(now);
        true
    }
}

/// Extract a best-effort client IP key from `X-Forwarded-For` or peer socket address.
pub fn extract_client_key(headers: &HeaderMap, connect_info: Option<SocketAddr>) -> String {
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first_ip) = xff.split(',').next().map(str::trim) {
            if !first_ip.is_empty() {
                return first_ip.to_string();
            }
        }
    }
    if let Some(addr) = connect_info {
        return addr.ip().to_string();
    }
    "unknown".to_string()
}

/// Authenticated device session extracted from `Authorization: Bearer <token>`.
#[derive(Debug, Clone)]
pub struct AuthenticatedSession {
    pub id: String,
    pub token_hash: String,
    pub device_name: String,
}

fn unauthorized_response(message: impl Into<String>) -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(ErrorResponse {
            error: "unauthorized".to_string(),
            message: message.into(),
        }),
    )
        .into_response()
}

impl FromRequestParts<AppState> for AuthenticatedSession {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth_header = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok());

        let Some(raw_token) = auth_header.and_then(|h| {
            let trimmed = h.trim();
            let (scheme, token) = trimmed.split_once(' ')?;
            if scheme.eq_ignore_ascii_case("bearer") && !token.trim().is_empty() {
                Some(token.trim())
            } else {
                None
            }
        }) else {
            return Err(unauthorized_response("Missing or malformed Bearer token."));
        };

        let token_hash = hash_token(raw_token);
        let row: Option<(String, String, String)> = sqlx::query_as(
            "SELECT id, token_hash, device_name FROM sessions WHERE token_hash = ?1",
        )
        .bind(&token_hash)
        .fetch_optional(&state.db)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "database_error".to_string(),
                    message: err.to_string(),
                }),
            )
                .into_response()
        })?;

        let Some((id, stored_hash, device_name)) = row else {
            return Err(unauthorized_response("Invalid or revoked device session."));
        };

        let _ = sqlx::query("UPDATE sessions SET last_used_at = ?1 WHERE token_hash = ?2")
            .bind(now_ms())
            .bind(&stored_hash)
            .execute(&state.db)
            .await;

        Ok(Self {
            id,
            token_hash: stored_hash,
            device_name,
        })
    }
}

/// Middleware enforcing the `X-Sync-Protocol` integer header on `/api/sync/*` routes.
pub async fn require_sync_protocol(req: Request, next: Next) -> Response {
    let valid = req
        .headers()
        .get("x-sync-protocol")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u32>().ok())
        .map(|v| v == SYNC_PROTOCOL_VERSION)
        .unwrap_or(false);

    if !valid {
        return (
            StatusCode::UPGRADE_REQUIRED,
            Json(ErrorResponse {
                error: "sync_protocol_mismatch".to_string(),
                message: format!("Expected X-Sync-Protocol: {SYNC_PROTOCOL_VERSION}"),
            }),
        )
            .into_response();
    }

    next.run(req).await
}
