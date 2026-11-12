#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="/opt/chokuda"
OUT="$ROOT/data/storage-report.json"
TMP="$OUT.tmp"

bytes() {
  du -sb "$1" 2>/dev/null | awk '{print $1}' || echo 0
}

disk_total=$(df -B1 --output=size "$ROOT" | tail -1 | tr -d ' ')
disk_used=$(df -B1 --output=used "$ROOT" | tail -1 | tr -d ' ')
disk_free=$(df -B1 --output=avail "$ROOT" | tail -1 | tr -d ' ')

docker_df=$(docker system df --format '{{.Type}}|{{.Size}}' | awk -F'|' '
  $1=="Images" {images=$2}
  $1=="Containers" {containers=$2}
  $1=="Local Volumes" {volumes=$2}
  $1=="Build Cache" {cache=$2}
  END {
    printf "{\"images\":\"%s\",\"containers\":\"%s\",\"volumes\":\"%s\",\"buildCache\":\"%s\"}", images, containers, volumes, cache
  }')

docker_logs=$(docker inspect --format '{{.LogPath}}' chokuda chokuda-api2 chokuda-nginx 2>/dev/null |
  while IFS= read -r path; do
    if [[ -n "$path" && -f "$path" ]]; then
      stat -c '%s' "$path" || true
    fi
  done || true)
docker_logs=$(printf '%s\\n' "$docker_logs" | awk '{s+=$1} END {print s+0}')

backups=$(bytes "$ROOT/backups")
app_data=$(docker exec chokuda node -e '
const fs = require("node:fs");
const path = require("node:path");

function size(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      try {
        const stat = fs.lstatSync(full);
        if (stat.isFile()) total += stat.size;
        else if (stat.isDirectory()) total += size(full);
      } catch {}
    }
  } catch {}
  return total;
}

let database = 0;
try { database = fs.statSync("/app/data/advent.sqlite").size; } catch {}

process.stdout.write(JSON.stringify({
  photos: size("/app/data/photos"),
  uploads: size("/app/data/uploads"),
  exports: size("/app/data/exports"),
  database
}));
')

mkdir -p "$ROOT/data"
cat > "$TMP" <<JSON
{
  "generatedAt": "$(date -Is)",
  "disk": {"total": $disk_total, "used": $disk_used, "free": $disk_free},
  "backups": $backups,
  "appData": $app_data,
  "dockerLogs": $docker_logs,
  "docker": $docker_df
}
JSON

chmod 0644 "$TMP"
mv "$TMP" "$OUT"
echo "Storage report written: $OUT"
