# Cadence (Porn Recovery & Urge Tracker) — Technical Specification & Requirements

> [!NOTE]
> This specification reflects the focused pivot to a dedicated porn addiction recovery tracker (no multi-habit/multi-addiction selection), incorporating all architectural, domain, UX, and sync decisions.

## 1. Project Overview & Scope

**Cadence** is a solo-maintained, non-commercial, **single-user self-hosted** web application dedicated to **porn addiction recovery**: tracking a single porn-free streak, logging urges and relapses with structured trigger context, and visualizing patterns over time.

* **App Identity & Discretion:** Discreet PWA name (**Cadence**), neutral browser metadata/manifest description, and subtle abstract wave/ring icon on the outside, with explicit, calm, non-judgmental porn-recovery copy inside the app UI (e.g., *"Porn-free streak"*, *"Porn recovery journal"*). Dark-first minimalist theme with light/system toggle and generous whitespace. Relies on OS/device lock rather than an in-app lock screen.
* **Deployment Model:** Single-user, self-hosted monorepo (`server/` + `web/`) compiled into a **single Rust binary** (embedding/serving the built Vite/Solid PWA static assets in production) backed by a single SQLite database.
* **Encryption:** No client-side end-to-end encryption (E2EE); data is stored unencrypted on the self-hosted server and locally in IndexedDB.
* **Architecture:** Offline-first Progressive Web App (PWA) with client-side analytics and a lightweight delta-sync backend designed to remain compatible with future native mobile clients.
* **Cross-Device Web Access:** Fully responsive across mobile and desktop browsers (with optional PWA standalone installation), adapting from compact 1-tap mobile quick-log controls to a wider desktop layout (sidebar navigation, multi-chart analytics, longer reflections).

---

## 2. Product & Domain Requirements

### 2.1 Event-Sourced Streaks

* Do **not** store a mutable `current_streak_days` counter.
* Derive current and longest porn-free streaks dynamically from the singleton `tracker_config.started_at` timestamp and the timestamps of all non-deleted porn-relapse events (`deleted_at IS NULL AND watched_porn = 1`, unified via `isPornRelapse(entry)`). Urges, porn-free masturbation, sex, and check-ins never reset the streak.
* **Exact Elapsed Duration:** Streaks are calculated purely in UTC milliseconds as continuous elapsed duration (formatted e.g. `14d 6h 22m`, live-ticking against `now_ms`).
* **Boundary Rules:**
  * Relapses with `occurred_at < tracker_config.started_at` are **ignored** for streak math (the UI offers a checkbox prompt to move `started_at` earlier when backfilling before the baseline, without silently mutating `started_at`).
  * Relapses with `occurred_at > now_ms` (if any) are excluded from the active window.
  * Given sorted valid relapse timestamps $r_1 \le r_2 \le \dots \le r_k$ inside `[started_at, now_ms]`:
    * Segments are `[started_at, r_1], [r_1, r_2], ..., [r_k, now_ms]` (or `[started_at, now_ms]` if $k = 0$).
    * **Current streak:** `now_ms - (r_k ?? started_at)`.
    * **Longest streak:** maximum duration across all segments.
* Backfilling a forgotten relapse or deleting an accidental entry automatically recalculates streaks without sync drift.

### 2.2 Time & Timezone Semantics

* Store all timestamps as **UTC epoch milliseconds** (`INTEGER`) to avoid string formatting drift across JavaScript, Rust, SQLite, and future native clients.
* Store the local **IANA timezone** (`occurred_tz`, e.g., `"Europe/Rome"`, sourced from `Intl.DateTimeFormat().resolvedOptions().timeZone` on the web) on each log entry rather than numeric UTC offsets, ensuring historical DST transitions and hour-of-day heatmaps resolve identically across web, JVM/Kotlin, and Swift.

### 2.3 Structured Dimensions, Tag Categories & Soft-Delete Semantics

* Avoid unconstrained free-text fields for trigger dimensions to prevent fragmented chart buckets.
* Split each log entry into:
  * **Structured, chartable fields:**
    * `entry_type`: `'urge' | 'solo' | 'sex' | 'check_in'`
    * `occurred_at`, `occurred_tz`
    * `urge_target` (`'porn' | 'masturbation' | 'both'`, nullable — on `urge`)
    * `watched_porn` (boolean/0–1, nullable — on `solo`; `true` resets the porn-free streak)
    * `masturbated` (boolean/0–1, nullable — on `solo`)
    * `orgasmed` (boolean/0–1, nullable — on `solo` and `sex`)
    * `duration_minutes` (integer ≥ 1, nullable — on `solo` and `sex`)
    * `energy` (1–5 scale, nullable — on any entry)
    * `horniness` (1–5 scale, nullable — on any entry; labeled **Enjoyment / Horniness** on `sex`)
    * User-defined tags grouped under customizable **tag categories** (including `Mood`), selectable on all entry types.
  * **Qualitative field:** Optional `thoughts` text/markdown for reflection.
* **Customizable Tag Categories (All Multi-Select):**
  * Users can create, rename, reorder (`sort_order`), and soft-delete tag categories (e.g., `Mood`, `Trigger`, `Location`, `Device`) and manage tags within each category.
  * All categories are uniformly **multi-select** (toggleable chips) to keep the UI, edit forms, offline sync, and chart aggregations simple.
* **Server-Only Default Seeding & Opt-In Local Starter Tags:**
  * On first **server** database initialization (when `tag_categories` is empty), the backend seeds `Mood` (`sort_order = 0`), `Trigger` (`sort_order = 1`), `Location` (`sort_order = 2`), and `Device` (`sort_order = 3`) with generated UUIDv7 IDs and initial `server_seq` values so connected clients pull them automatically.
  * Local-only clients (before connecting to a server) start with **no** auto-seeded categories so first sync never creates duplicates; the Tags screen provides an opt-in 1-click **Load starter recovery tags** action that populates curated categories/tags while skipping case-insensitive duplicates.
* **Soft-Delete Preservation Rules:**
  * **Soft-deleted tags & categories:** Hidden from new-entry/edit tag pickers, but **preserved (styled muted)** when rendering historical log entries and historical charts so deleting an outdated tag never erases past trigger history.

### 2.4 Two-Stage Capture (Low Friction)

* **Quick-Log Flow:**
  * **Urge:** 1-tap instant save directly from the **Porn-free streak** hero card (`is_complete = 0`, `occurred_at = now`, `occurred_tz = local IANA tz`), immediately showing a toast with **Add details** and **Undo** (soft-delete) actions.
  * **Relapse:** 1-tap trigger + lightweight confirmation prompt (to prevent accidental streak resets), saving with `is_complete = 0` and offering immediate **Add details** / **Undo**.
  * A global `+ Log` entry button also supports logging with a custom timestamp (backfilling) or completing details immediately (`is_complete = 1`).
* **Follow-Up Completion & `is_complete` Rules:**
  * Entries logged quickly (`is_complete = 0`) are surfaced via an **in-app badge** and an **Incomplete Logs inbox**.
  * Saving an entry from the detail/edit view, or clicking **Mark complete** in the inbox, transitions `is_complete = 1` with **no mandatory fields** (users can review and dismiss an entry without being forced to add tags or notes).

### 2.5 Analytics & Trigger Visualizations (Client-Side)

All analytics are computed directly in the client from IndexedDB (Dexie) across the user's full recovery history, scoped by a time range selector (`30d` | `90d` | `All time`):

1. **Frequency Trend & Rolling Average (Phase 1):** Daily/weekly urge and porn-relapse counts alongside a 7-day rolling average (scoped to urges + porn relapses), displayed alongside current and longest streaks so a single relapse does not erase long-term progress visibility. Context events (porn-free masturbation, sex, check-ins) are summarized separately.
2. **Urge-to-Relapse Conversion Rate by Tag (Phase 1 / 2):** Dynamically grouped by any user-defined tag category and scoped strictly to `urge` and `isPornRelapse(entry)` events.
   * **Formula:** `conversion_rate = relapses / (urges + relapses)` (bounded `0%–100%`, avoiding division-by-zero when a relapse is logged without a prior urge).
   * Display raw counts alongside the percentage (e.g., `25% · 2 relapses / 6 urges`) and visually dim tags with low sample size (`n < 3`) to avoid misleading 1/1 = 100% spikes.
3. **Day-of-Week × Hour-of-Day Heatmap (Phase 2):** 7×24 grid resolved in each entry's stored `occurred_tz` across urges and porn relapses, surfacing recurring high-risk time windows.
4. **Energy & Horniness Trend:** Daily averages across check-ins and event ratings, keeping `sex` enjoyment plotted separately from baseline `horniness`.

### 2.6 Privacy, Discretion & Data Portability

* Neutral PWA name (**Cadence**) and minimal abstract wave/ring icon.
* No in-app lock screen (relies on OS/device security) and no server-side Web Push infrastructure (in-app incomplete-logs badge only).
* **Full JSON Export & Import (Phase 1):**
  * **Export:** Produces a versioned JSON envelope (`{ "schema_version": 2, "exported_at": <utc_ms>, "data": { "tracker_config": {...}|null, "tag_categories": [...], "tags": [...], "log_entries": [...] } }`) containing **all rows including soft-delete tombstones** (`deleted_at != null`) for lossless backups.
  * **Import:** Validates the payload (accepts both `schema_version: 2` and legacy `schema_version: 1`, migrating `relapse` → `solo` + `watched_porn: true` and `intensity` → `horniness`) and lets the user choose between:
    * **Merge (LWW by UUID / singleton config):** Upserts each record if missing locally or if `incoming.client_updated_at >= local.client_updated_at`.
    * **Replace local DB:** Clears the local synced tables and loads the backup snapshot (resets `meta.lastServerSeq = 0`).
  * All imported/winning rows are enqueued into the local `outbox` so restored data propagates to the server once sync is active.

---

## 3. Technical Stack & Repository Layout

### 3.1 Monorepo Structure

```text
cadence/
├── Cargo.toml                 # Workspace / backend manifest
├── server/                    # Rust + Axum + SQLx + utoipa backend
│   ├── migrations/            # SQLite schema migrations
│   └── src/
│       ├── bin/export_openapi.rs  # Emits openapi.json for TS codegen
│       ├── dto/               # Shared API & sync DTOs (#[derive(ToSchema)])
│       ├── routes/            # /api/* handlers + embedded static SPA fallback
│       └── main.rs
├── web/                       # Solid.js 2.0 + Vite + Tailwind CSS v4 PWA
│   ├── src/
│   │   ├── api/generated.ts   # Generated via openapi-typescript from server OpenAPI
│   │   ├── db/                # Dexie.js schema, outbox helper, Solid liveQuery bridge
│   │   ├── domain/            # Pure functions: streaks, conversion rates, heatmap, export/import
│   │   ├── components/        # Solid UI v2 + thin ECharts canvas wrapper
│   │   └── pages/             # Dashboard, Timeline, Analytics, Inbox, Tags, Settings
│   └── package.json
└── docs/
    └── SPECIFICATION.md
```

### 3.2 Backend

* **Language & Runtime:** Rust + Tokio
* **Web Framework:** Axum + `tower-http` + `rust-embed` (serves the built `web/dist` PWA bundle with SPA fallback in production so deployment is a single binary)
* **Database:** SQLite in WAL mode via **SQLx** (`cargo sqlx prepare` / `SQLX_OFFLINE=true` for Docker/CI builds)
* **Serialization & OpenAPI:** `serde` + `utoipa` — Rust DTOs are the single source of truth from day one, emitting OpenAPI JSON consumed by `openapi-typescript` in `web/` (and Kotlin/Swift/Dart DTO generators later)

### 3.3 Frontend

* **Framework:** Solid.js 2.0 (`solid-js@^2.0`) with a small custom helper bridging Dexie's `liveQuery` Observable to a Solid reactive signal
* **UI Library:** Solid UI v2 + Tailwind CSS (`^4.3`) with dark-first styling, light/system theme toggle, and responsive mobile-bar / desktop-sidebar navigation
* **Local Storage:** Dexie.js (IndexedDB)
* **PWA:** `vite-plugin-pwa` for service worker precaching; call `navigator.storage.persist()` on install to reduce browser storage eviction risk
* **Charts:** **Tree-shaken ECharts (`echarts/core`)** using `CanvasRenderer`, `BarChart`, `LineChart`, and `HeatmapChart`, wrapped in a single thin reactive Solid `<EChart />` canvas component

---

## 4. Data Model

### 4.1 SQLite Schema (Backend)

* **Primary Keys:** Client-generated **UUIDv7** stored as `TEXT` (chronologically sortable, no offline ID remapping).
* **Soft Deletes:** `deleted_at` tombstones on all synced tables to prevent stale offline devices from resurrecting deleted records.
* **Tags Inline:** `tag_ids` stored as a JSON array on `log_entries` instead of a synced join table to keep edits atomic under LWW and avoid join-table tombstone bloat.
* **Per-Device Sessions:** `sessions` includes a non-secret `id` (UUIDv7) alongside `token_hash` (SHA-256 hex) so individual devices can be listed and revoked safely via API without exposing token hashes.

```sql
-- Connection options via SqliteConnectOptions:
-- journal_mode(Wal), foreign_keys(true), synchronous(Normal), busy_timeout(5s)

CREATE TABLE sync_meta (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
INSERT INTO sync_meta (key, value) VALUES ('server_seq', 0);

CREATE TABLE sessions (
    id           TEXT UNIQUE NOT NULL,               -- UUIDv7 (safe public identifier for revocation)
    token_hash   TEXT PRIMARY KEY,                   -- SHA-256 hex of 32-byte opaque bearer token
    device_name  TEXT NOT NULL,                      -- e.g. "Pixel 9", "Work Laptop"
    created_at   INTEGER NOT NULL,                   -- UTC epoch ms
    last_used_at INTEGER NOT NULL                    -- UTC epoch ms
);

CREATE TABLE tracker_config (
    id                TEXT PRIMARY KEY CHECK (id = 'default'),
    started_at        INTEGER NOT NULL,              -- UTC epoch ms (porn-free streak baseline)
    reminder_note     TEXT,                          -- Optional personal reminder ("why I'm staying porn-free")
    client_updated_at INTEGER NOT NULL,
    server_seq        INTEGER NOT NULL
);
CREATE INDEX idx_tracker_config_server_seq ON tracker_config(server_seq);

CREATE TABLE tag_categories (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    name              TEXT NOT NULL,                 -- e.g. "Mood", "Trigger", "Location", "Device"
    sort_order        INTEGER NOT NULL DEFAULT 0,    -- Display order in UI
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,                       -- Soft delete tombstone
    server_seq        INTEGER NOT NULL
);
CREATE INDEX idx_tag_categories_server_seq ON tag_categories(server_seq);

CREATE TABLE tags (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    category_id       TEXT NOT NULL REFERENCES tag_categories(id),
    label             TEXT NOT NULL,
    color             TEXT,
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,
    server_seq        INTEGER NOT NULL
);
CREATE INDEX idx_tags_server_seq ON tags(server_seq);
CREATE INDEX idx_tags_category ON tags(category_id);

CREATE TABLE log_entries (
    id                TEXT PRIMARY KEY,              -- UUIDv7
    entry_type        TEXT NOT NULL CHECK (entry_type IN ('urge', 'solo', 'sex', 'check_in')),
    occurred_at       INTEGER NOT NULL,              -- UTC epoch ms
    occurred_tz       TEXT NOT NULL,                 -- IANA tz, e.g. "Europe/Rome"
    urge_target       TEXT CHECK (urge_target IN ('porn', 'masturbation', 'both')),
    watched_porn      INTEGER CHECK (watched_porn IN (0, 1)), -- 1 resets porn-free streak
    masturbated       INTEGER CHECK (masturbated IN (0, 1)),
    orgasmed          INTEGER CHECK (orgasmed IN (0, 1)),
    duration_minutes  INTEGER CHECK (duration_minutes >= 1),
    energy            INTEGER CHECK (energy BETWEEN 1 AND 5),
    horniness         INTEGER CHECK (horniness BETWEEN 1 AND 5),
    tag_ids           TEXT NOT NULL DEFAULT '[]',    -- JSON array of tag UUIDv7 strings
    thoughts          TEXT,                          -- Optional reflection text
    is_complete       INTEGER NOT NULL DEFAULT 0 CHECK (is_complete IN (0, 1)),
    created_at        INTEGER NOT NULL,
    client_updated_at INTEGER NOT NULL,
    deleted_at        INTEGER,
    server_seq        INTEGER NOT NULL
);
CREATE INDEX idx_entries_server_seq ON log_entries(server_seq);
CREATE INDEX idx_entries_occurred ON log_entries(occurred_at);
CREATE INDEX idx_entries_type_occurred ON log_entries(entry_type, occurred_at);
```

*Note on duplicate tags/categories:* Do not enforce strict `UNIQUE` constraints on `tag_categories(name)` or `tags(category_id, label)` in SQLite, as two offline devices creating the same item independently would break sync pushes. Normalize comparisons by `lowercase(trim(name/label))` in the UI and optionally support merging duplicates later.

### 4.2 Dexie.js Schema (Frontend)

Mirrors the synced tables (`trackerConfig`, `tagCategories`, `tags`, `logEntries`) plus local-only `outbox` and `meta` tables (all local mutations write to the entity table and `outbox` inside a single Dexie readwrite transaction from day one):

```ts
db.version(2).stores({
  habits: null,
  trackerConfig: 'id',
  tagCategories: 'id, sortOrder, deletedAt',
  tags: 'id, categoryId, deletedAt',
  // *tagIds is a multiEntry index for fast tag-trigger analytics
  logEntries: 'id, entryType, occurredAt, isComplete, deletedAt, *tagIds',

  // Local-only tables
  outbox: 'recordKey, entityType, updatedAt', // recordKey = `${entityType}:${id}`
  meta: 'key',                                // lastServerSeq, authToken, deviceId, theme
});
```

---

## 5. API & Offline Sync Protocol

### 5.1 Endpoints (Unversioned)

| Method & Path | Purpose | Notes |
| :--- | :--- | :--- |
| `GET /api/health` | Liveness & DB check | Unauthenticated; for container healthchecks |
| `POST /api/auth/login` | Issue revocable device token | Rate-limited; validates Argon2id password + `device_name`, returns `{ session_id, token }` |
| `POST /api/auth/logout` | Revoke current device token | Deletes caller's `token_hash` from `sessions` |
| `GET /api/auth/sessions` | List signed-in devices | Returns `[{ id, device_name, created_at, last_used_at, is_current }]` |
| `DELETE /api/auth/sessions/{id}` | Revoke another device session | Deletes target session by public UUIDv7 `id` |
| `POST /api/sync/push` | Idempotent batch upsert | Applies LWW per record, returns accepted/conflicts |
| `GET /api/sync/pull` | Delta fetch since cursor | Query params: `?since=0&limit=500` (unified `server_seq` window) |
| `GET /api/export` | Full JSON backup dump | Unencrypted versioned snapshot of all tables including tombstones |

### 5.2 Protocol Versioning (`X-Sync-Protocol`) & Schema Evolution

* **Mandatory Header:** All `/api/sync/*` requests must include `X-Sync-Protocol: 2` (integer).
* **Mismatch Handling:** Axum middleware checks `X-Sync-Protocol` against the server's supported protocol version and returns `426 Upgrade Required` on mismatch, prompting the client to reload/update before syncing.
* **Additive Changes First:** Annotate new Rust DTO fields with `#[serde(default)]` and keep them optional so older clients can flush queued outbox mutations without tripping a protocol bump.

### 5.3 Push & Pull Semantics

* **Push Payload:** Grouped by entity (`{ "tracker_config": {...}|null, "tag_categories": [...], "tags": [...], "log_entries": [...] }`).
* **Server Push Processing (`BEGIN IMMEDIATE` transaction):**
  1. Apply mutations in dependency order: `tracker_config` → `tag_categories` → `tags` → `log_entries` (satisfies foreign key constraints).
  2. For each record, compare `incoming.client_updated_at` against stored `client_updated_at`:
     * **New row or `incoming >= stored`:** Increment `sync_meta.server_seq`, upsert row with the new `server_seq`, add `id` (or `"tracker_config:default"`) to `accepted`.
     * **`incoming < stored`:** Skip overwrite and return the winning server row in `conflicts`.
  3. Return `{ "server_seq": <int>, "accepted": [...], "conflicts": [...] }`.
* **Server Pull Pagination (Unified `server_seq` Window):**
  * Query the next `limit + 1` distinct `server_seq` values greater than `since` across all synced tables (`UNION ALL` on `server_seq > :since ORDER BY server_seq ASC LIMIT :limit + 1`).
  * If more than `limit` rows exist, `has_more = true` and `next_cursor` is the `limit`-th `server_seq`; otherwise `has_more = false` and `next_cursor` is the max returned `server_seq` (or `since` if empty).
  * Fetch all rows in each synced table with `server_seq > :since AND server_seq <= :next_cursor`, returning `{ "tracker_config": {...}|null, "tag_categories": [...], "tags": [...], "log_entries": [...], "next_cursor": <int>, "has_more": <bool> }`. This guarantees zero skipped rows across tables.
* **Client Sync Loop (Push before Pull):**
  * Triggered on app focus, `online` event, and debounced local writes (2–3s).
  * Keying `outbox` by `${entityType}:${id}` automatically coalesces rapid offline edits.
  * Snapshot outbox → `POST /api/sync/push` → delete from outbox only rows whose `updatedAt` still matches the snapshot.
  * **Conflict UX:** Apply winning server rows returned in `conflicts` directly into Dexie (pure LWW). If a `log_entry` conflict overwrote non-empty local `thoughts` text that differs from the server's version, display a subtle toast with a one-click **Copy overwritten note** button (no extra conflict tables).
  * Loop `GET /api/sync/pull?since={lastServerSeq}&limit=500` until `has_more` is `false`, upserting into Dexie and updating `meta.lastServerSeq = next_cursor` atomically per page.

---

## 6. Auth & Self-Hosted Operations

### 6.1 Per-Device Revocable Session Tokens & Rate Limiting

* Store a single `APP_PASSWORD_HASH` (Argon2id) in environment variables.
* Apply basic IP/bucket rate limiting on `POST /api/auth/login` to prevent brute-force attempts against the single password.
* On login with password + `device_name`, generate a cryptographically random 32-byte opaque bearer token, store its SHA-256 hash and a public UUIDv7 `id` in `sessions`, and return the raw token once.
* Clients send `Authorization: Bearer <token>` on all protected routes.
* Revoking a lost device deletes its row via `DELETE /api/auth/sessions/{id}` without affecting other devices.
* **Offline Tolerance:** Expired, revoked, or missing auth tokens pause sync gracefully without locking the user out of their local database.

### 6.2 Backups & TLS

* **Backups:** Schedule SQLite's `VACUUM INTO '/backups/snapshot.db'` via a Tokio interval or cron for consistent single-file snapshots (never raw-copy a live WAL-mode database).
* **Trusted HTTPS:** Run the single Rust binary behind a reverse proxy with standard trusted TLS certificates (e.g., Let's Encrypt via DNS-01) so PWAs and future native mobile apps connect without self-signed certificate issues.

---

## 7. Phased Roadmap

### Phase 1 — Shippable Local-First MVP + Sync-Ready Contracts (Completed)

* **Monorepo & Contracts:** Scaffold `server/` (Rust/Axum/SQLx migrations, `utoipa` DTOs for all Phase 1 & Phase 2 endpoints, OpenAPI exporter, `/api/health`, static SPA embed wiring) and `web/` (Solid.js 2.0, Solid UI v2, Tailwind CSS v4, Dexie.js, `vite-plugin-pwa`, generated TS types via `openapi-typescript`).
* **Single-Focus Streak & Baseline:** Singleton `tracker_config` (baseline start date + optional personal reminder note) with a live-ticking exact-duration **Porn-free streak** hero dashboard.
* **Two-Stage Quick-Log & Inbox:** 1-tap instant Urge logging (with Undo + Add details toast), 1-tap + confirmation Relapse logging, full log/backfill editor, and Incomplete Logs inbox with in-app badge and one-click "Mark complete".
* **Tag Categories & Tags:** Full CRUD + button reordering for multi-select tag categories and tags, opt-in 1-click starter recovery tag loader, and muted preservation of soft-deleted historical tags.
* **Timeline & Core Analytics (ECharts):** Filterable chronological timeline + Analytics view featuring Frequency Trend & 7-day Rolling Average and Urge-to-Relapse Conversion Rate by Tag (`relapses / (urges + relapses)`, dimming `n < 3`).
* **Local Persistence & Portability:** Dexie.js v2 storage with transactional `outbox` recording already wired, plus versioned JSON Export (with tombstones) and Import (Merge LWW or Replace local DB).
* **PWA & Aesthetic:** Discreet **Cadence** outer branding with explicit porn-recovery copy inside the UI, dark-first minimalist theme with light/system toggle, responsive mobile + desktop layouts, service worker precaching.

### Phase 2 — Multi-Device Sync & Heatmap (Completed)

* Per-device session auth (`login`, `logout`, `sessions` list & revoke) + Argon2id `hash-password` helper + login rate limiting + `X-Sync-Protocol` middleware.
* Full delta sync (`push`/`pull` with unified `server_seq` pagination) & background client sync loop with LWW conflict toast for overwritten `thoughts`.
* Server-side default seeding of `Mood`, `Trigger`, `Location`, `Device` on first DB init + `GET /api/export`.
* Day-of-week × hour-of-day 7×24 ECharts heatmap (resolved via `occurred_tz`).
* Automated SQLite `VACUUM INTO` backup task & Dockerfile/deployment guide.
