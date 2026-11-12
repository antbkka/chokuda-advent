import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const backup = readFileSync(new URL('../scripts/backup.sh', import.meta.url), 'utf8');

test('backup quiesces and restarts both API replicas sharing the SQLite volume', () => {
  const stop = backup.indexOf('docker compose stop chokuda chokuda-api2');
  const snapshot = backup.indexOf('docker run --rm');
  assert.ok(stop >= 0 && snapshot > stop, 'both API replicas must stop before the volume snapshot');
  assert.ok(backup.includes('docker compose -f "$PROJECT_DIR/docker-compose.yml" start chokuda chokuda-api2'));
  assert.ok(backup.includes('docker compose start chokuda chokuda-api2'));
});
