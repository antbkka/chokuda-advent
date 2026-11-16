#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_DIR="${PROJECT_DIR:-/opt/chokuda}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
VOLUME_NAME="${VOLUME_NAME:-chokuda_data}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
if [[ -z "$BACKUP_REMOTE" && -f "$PROJECT_DIR/.env" ]]; then
  BACKUP_REMOTE="$(sed -n 's/^BACKUP_REMOTE=//p' "$PROJECT_DIR/.env" | tail -n 1 | tr -d '"\r')"
fi
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$BACKUP_DIR/chokuda-$TIMESTAMP.tar.gz"
TEMP_ARCHIVE="$ARCHIVE.partial"
WAS_STOPPED=0

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
exec 9>"$BACKUP_DIR/.backup.lock"
if ! flock -n 9; then
  echo "Another CHOKUDA backup is already running." >&2
  exit 1
fi

restart_app() {
  if [[ "$WAS_STOPPED" -eq 1 ]]; then
    docker compose -f "$PROJECT_DIR/docker-compose.yml" start chokuda chokuda-api2 >/dev/null
  fi
}
cleanup() {
  rm -f "$TEMP_ARCHIVE"
  restart_app
}
trap cleanup EXIT

cd "$PROJECT_DIR"
docker volume inspect "$VOLUME_NAME" >/dev/null
# Pull the helper image before stopping the application to keep downtime short.
docker image inspect alpine:3.20 >/dev/null 2>&1 || docker pull alpine:3.20

# A clean stop makes SQLite WAL and uploaded files a consistent point-in-time snapshot.
docker compose stop chokuda chokuda-api2
WAS_STOPPED=1

docker run --rm \
  -v "$VOLUME_NAME:/source:ro" \
  -v "$BACKUP_DIR:/backup" \
  alpine:3.20 \
  sh -ec "tar -czf '/backup/$(basename "$TEMP_ARCHIVE")' -C /source ."

# Verify the temporary archive before publishing it under its final name.
tar -tzf "$TEMP_ARCHIVE" >/dev/null
mv "$TEMP_ARCHIVE" "$ARCHIVE"
sha256sum "$ARCHIVE" > "$ARCHIVE.sha256"
chmod 600 "$ARCHIVE" "$ARCHIVE.sha256"

docker compose start chokuda chokuda-api2
WAS_STOPPED=0
for attempt in $(seq 1 36); do
  if curl --fail --silent http://127.0.0.1:8080/api/health >/dev/null; then
    break
  fi
  if [[ "$attempt" -eq 36 ]]; then
    echo "Backup was created, but CHOKUDA did not become healthy after restart." >&2
    exit 1
  fi
  sleep 5
done

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'chokuda-*.tar.gz' -mtime +"$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'chokuda-*.tar.gz.sha256' -mtime +"$RETENTION_DAYS" -delete

if [[ -n "$BACKUP_REMOTE" ]]; then
  if ! command -v rclone >/dev/null 2>&1; then
    echo "BACKUP_REMOTE is configured, but rclone is not installed." >&2
    exit 1
  fi
  rclone copyto "$ARCHIVE" "$BACKUP_REMOTE/$(basename "$ARCHIVE")"
  rclone copyto "$ARCHIVE.sha256" "$BACKUP_REMOTE/$(basename "$ARCHIVE").sha256"
  echo "Remote backup uploaded: $BACKUP_REMOTE/$(basename "$ARCHIVE")"
else
  echo "WARNING: BACKUP_REMOTE is not configured; this backup exists only on the VPS." >&2
fi

echo "Backup created and verified: $ARCHIVE"
