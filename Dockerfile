# Stage 1: Build Solid.js 2.0 PWA frontend
FROM node:26-bookworm-slim AS web-builder
WORKDIR /app/web
RUN npm install -g pnpm
COPY web/package.json web/pnpm-lock.yaml* ./
RUN if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else npm install; fi
COPY web/ ./
RUN if [ -f pnpm-lock.yaml ]; then pnpm build; else npm run build; fi

# Stage 2: Build single Rust binary with embedded web/dist
FROM rust:1-bookworm AS server-builder
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY server/ ./server/
COPY --from=web-builder /app/web/dist ./web/dist
RUN cargo build --release --bin cadence-server --bin hash-password

# Stage 3: Minimal runtime image
FROM debian:bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/SpykeBTW/cadence" \
      org.opencontainers.image.description="Quiet, offline-first, single-user self-hosted recovery and urge tracker"
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data /backups

COPY --from=server-builder /app/target/release/cadence-server /usr/local/bin/cadence-server
COPY --from=server-builder /app/target/release/hash-password /usr/local/bin/hash-password

ENV CADENCE_BIND=0.0.0.0:8080 \
    CADENCE_DB_URL=sqlite:///data/cadence.db?mode=rwc \
    CADENCE_BACKUP_DIR=/backups \
    CADENCE_BACKUP_INTERVAL_HOURS=24 \
    CADENCE_BACKUP_RETENTION=7

EXPOSE 8080
VOLUME ["/data", "/backups"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

CMD ["cadence-server"]
