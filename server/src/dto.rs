use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

/// Supported sync protocol version expected in `X-Sync-Protocol`.
pub const SYNC_PROTOCOL_VERSION: u32 = 1;

/// Current JSON export envelope version.
pub const EXPORT_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EntryType {
    Urge,
    Relapse,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HabitDto {
    /// Client-generated UUIDv7.
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    /// Hex color or semantic token.
    pub color: String,
    /// UTC epoch milliseconds (streak baseline).
    pub started_at: i64,
    /// UTC epoch milliseconds when archived; freezes current streak.
    #[serde(default)]
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub client_updated_at: i64,
    /// Soft-delete tombstone (UTC epoch ms).
    #[serde(default)]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub server_seq: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct TagCategoryDto {
    /// Client-generated UUIDv7.
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub sort_order: i64,
    pub created_at: i64,
    pub client_updated_at: i64,
    #[serde(default)]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub server_seq: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct TagDto {
    /// Client-generated UUIDv7.
    pub id: String,
    pub category_id: String,
    pub label: String,
    #[serde(default)]
    pub color: Option<String>,
    pub created_at: i64,
    pub client_updated_at: i64,
    #[serde(default)]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub server_seq: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LogEntryDto {
    /// Client-generated UUIDv7.
    pub id: String,
    pub habit_id: String,
    pub entry_type: EntryType,
    /// UTC epoch milliseconds when the urge or relapse occurred.
    pub occurred_at: i64,
    /// Local IANA timezone identifier, e.g. "Europe/Rome".
    pub occurred_tz: String,
    /// Optional 1..=5 intensity rating.
    #[serde(default)]
    pub intensity: Option<i32>,
    /// Tag UUIDv7 identifiers associated with this entry.
    #[serde(default)]
    pub tag_ids: Vec<String>,
    /// Optional qualitative reflection text/markdown.
    #[serde(default)]
    pub thoughts: Option<String>,
    /// Whether follow-up completion has been performed.
    #[serde(default)]
    pub is_complete: bool,
    pub created_at: i64,
    pub client_updated_at: i64,
    #[serde(default)]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub server_seq: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct HealthResponse {
    pub status: String,
    pub database: String,
    pub sync_protocol: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ErrorResponse {
    pub error: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct LoginRequest {
    pub password: String,
    pub device_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct LoginResponse {
    pub session_id: String,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SessionInfo {
    pub id: String,
    pub device_name: String,
    pub created_at: i64,
    pub last_used_at: i64,
    pub is_current: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct SyncEntityBatch {
    #[serde(default)]
    pub habits: Vec<HabitDto>,
    #[serde(default)]
    pub tag_categories: Vec<TagCategoryDto>,
    #[serde(default)]
    pub tags: Vec<TagDto>,
    #[serde(default)]
    pub log_entries: Vec<LogEntryDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(tag = "entity_type", content = "server_record", rename_all = "snake_case")]
pub enum SyncConflict {
    Habit(HabitDto),
    TagCategory(TagCategoryDto),
    Tag(TagDto),
    LogEntry(LogEntryDto),
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SyncPushResponse {
    pub server_seq: i64,
    pub accepted: Vec<String>,
    pub conflicts: Vec<SyncConflict>,
}

#[derive(Debug, Clone, Deserialize, IntoParams)]
pub struct SyncPullQuery {
    /// Exclusive lower bound of `server_seq` already applied by the client.
    #[serde(default)]
    pub since: i64,
    /// Maximum number of records across all 4 tables in a unified `server_seq` window.
    #[serde(default = "default_pull_limit")]
    pub limit: i64,
}

fn default_pull_limit() -> i64 {
    500
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SyncPullResponse {
    pub habits: Vec<HabitDto>,
    pub tag_categories: Vec<TagCategoryDto>,
    pub tags: Vec<TagDto>,
    pub log_entries: Vec<LogEntryDto>,
    pub next_cursor: i64,
    pub has_more: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ExportEnvelope {
    pub schema_version: u32,
    pub exported_at: i64,
    pub data: SyncEntityBatch,
}
