#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_DIR="${PROJECT_DIR:-/opt/chokuda}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
VOLUME_NAME="${VOLUME_NAME:-chokuda_data}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$BACKUP_DIR/chokuda-$TIMESTAMP.tar.gz"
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
    docker compose -f "$PROJECT_DIR/docker-compose.yml" -f "$PROJECT_DIR/docker-compose.yml" start chokuda >/dev/null
  fi
}
trap restart_app EXIT

cd "$PROJECT_DIR"
docker volume inspect "$VOLUME_NAME" >/dev/null

# A clean stop makes SQLite WAL and uploaded files a consistent point-in-time snapshot.
docker compose stop chokuda
WAS_STOPPED=1

docker run --rm \
  -v "$VOLUME_NAME:/source:ro" \
  -v "$BACKUP_DIR:/backup" \
  alpine:3.20 \
  sh -ec "tar -czf '/backup/$(basename "$ARCHIVE")' -C /source ."

sha256sum "$ARCHIVE" > "$ARCHIVE.sha256"
chmod 600 "$ARCHIVE" "$ARCHIVE.sha256"

docker compose start chokuda
WAS_STOPPED=0

# Verify archive integrity before declaring success.
tar -tzf "$ARCHIVE" >/dev/null
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'chokuda-*.tar.gz' -mtime +"$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'chokuda-*.tar.gz.sha256' -mtime +"$RETENTION_DAYS" -delete

echo "Backup created and verified: $ARCHIVE"
