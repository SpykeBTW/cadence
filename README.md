# Cadence

A quiet, offline-first, single-user self-hosted porn addiction recovery and urge tracker built with **Rust (Axum + SQLx + utoipa)** and **Solid.js 2.0 (Tailwind CSS v4 + Dexie.js + tree-shaken ECharts)**.

See [`docs/SPECIFICATION.md`](docs/SPECIFICATION.md) for the complete architecture, data model, and phased roadmap.

## Repository Layout

- `server/` — Single-binary Rust backend with SQLite WAL migrations, `utoipa` OpenAPI schema generation, `/api/health`, Phase 2 sync/auth contract routes, and `rust-embed` static SPA serving.
- `web/` — Offline-first Solid.js 2.0 PWA with Dexie.js persistence, transactional `outbox`, event-sourced streak math, ECharts trigger analytics, optional starter recovery tags, and versioned JSON export/import.
- `docs/SPECIFICATION.md` — Finalized technical specification.

## Quick Start

### 1. Export OpenAPI & Regenerate Frontend Types

```bash
cargo run --bin export-openapi -- web/openapi.json
cd web && pnpm run gen:api
```

### 2. Development

```bash
# Terminal 1 — Rust backend (http://127.0.0.1:8080)
cargo run --bin cadence-server

# Terminal 2 — Vite + Solid 2.0 dev server (http://127.0.0.1:5173, proxies /api/*)
cd web && pnpm dev
```

### 3. Single-Binary Production Build

```bash
cd web && pnpm build
cd .. && cargo build --release --bin cadence-server
CADENCE_BIND=0.0.0.0:8080 CADENCE_DB_URL=sqlite://cadence.db?mode=rwc ./target/release/cadence-server
```

### 4. Tests

```bash
cargo test
cd web && pnpm test
```
