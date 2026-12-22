# Cadence

A quiet, offline-first, single-user self-hosted porn addiction recovery and urge tracker built with **Rust (Axum + SQLx + utoipa)** and **Solid.js 2.0 (Tailwind CSS v4 + Dexie.js + tree-shaken ECharts)**.

See [`docs/SPECIFICATION.md`](docs/SPECIFICATION.md) for the complete architecture, data model, and phased roadmap.

## Repository Layout

- `server/` — Single-binary Rust backend with SQLite WAL migrations, Argon2id per-device session auth, login rate limiting, `X-Sync-Protocol` middleware, LWW delta sync (`push`/`pull`), `/api/export`, automated `VACUUM INTO` backups, `utoipa` OpenAPI generation, and `rust-embed` static SPA serving.
- `web/` — Offline-first Solid.js 2.0 PWA with Dexie.js persistence, transactional `outbox`, background delta sync loop, device session management UI, event-sourced streak math, ECharts frequency/conversion/heatmap analytics, optional starter recovery tags, and versioned JSON export/import.
- `Dockerfile` / `docker-compose.yml` — Multi-stage single-binary container image with persistent `/data` and `/backups` volumes.
- `docs/SPECIFICATION.md` — Finalized technical specification.

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `APP_PASSWORD_HASH` | *(unset)* | Required for sync login. Argon2id PHC hash generated via `hash-password`. |
| `CADENCE_BIND` | `127.0.0.1:8080` | Bind address (`0.0.0.0:8080` in Docker). |
| `CADENCE_DB_URL` | `sqlite://cadence.db?mode=rwc` | SQLite connection string. |
| `CADENCE_BACKUP_DIR` | *(unset)* | If set, enables periodic consistent snapshots via SQLite `VACUUM INTO`. |
| `CADENCE_BACKUP_INTERVAL_HOURS` | `24` | Hours between automatic backup snapshots. |
| `CADENCE_BACKUP_RETENTION` | `7` | Number of `cadence-*.db` backup files to retain (`0` disables pruning). |

## Quick Start (Development)

### 1. Export OpenAPI & Regenerate Frontend Types

```bash
cargo run --bin export-openapi -- web/openapi.json
cd web && npm run gen:api
```

### 2. Generate Your Server Password Hash

```bash
cargo run --bin hash-password -- "your-strong-password"
```

### 3. Run Backend & Frontend

```bash
# Terminal 1 — Rust backend (http://127.0.0.1:8080)
APP_PASSWORD_HASH='$argon2id$...' cargo run --bin cadence-server

# Terminal 2 — Vite + Solid 2.0 dev server (http://127.0.0.1:5173, proxies /api/*)
cd web && npm run dev
```

### 4. Single-Binary Production Build

```bash
cd web && npm run build
cd .. && cargo build --release --bin cadence-server --bin hash-password
APP_PASSWORD_HASH='$argon2id$...' \
  CADENCE_BIND=0.0.0.0:8080 \
  CADENCE_DB_URL=sqlite://cadence.db?mode=rwc \
  CADENCE_BACKUP_DIR=./backups \
  ./target/release/cadence-server
```

## Self-Hosted Docker Deployment

Prebuilt multi-arch (`linux/amd64`, `linux/arm64`) images are published to `ghcr.io/spykebtw/cadence:latest` via GitHub Actions.

1. Pull the image and generate an Argon2id password hash:

   ```bash
   docker compose pull
   docker compose run --rm cadence hash-password "your-strong-password"
   ```

   *(To build locally from source instead, comment out `image:` and uncomment `build: .` in `docker-compose.yml`, then run `docker compose build`.)*

2. Export or place the hash in `.env` (escape `$` as `$$` inside `.env` / Compose if needed):

   ```env
   APP_PASSWORD_HASH='$$argon2id$$...'
   CADENCE_BACKUP_INTERVAL_HOURS=24
   CADENCE_BACKUP_RETENTION=7
   ```

3. Start Cadence:

   ```bash
   docker compose up -d
   ```

4. Place the container behind a trusted HTTPS reverse proxy (e.g., Caddy or Nginx with Let's Encrypt) forwarding to `127.0.0.1:8080` so PWA installation and multi-device sync work over TLS. Never raw-copy the live WAL-mode SQLite file; use the snapshots written to `./backups/`.

## Tests

```bash
cargo test
cd web && npx vitest run
```
