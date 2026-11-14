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


const telegramBots = readFileSync(new URL('../server/bots.ts', import.meta.url), 'utf8');

test('/server exposes live diagnostics only to the configured Telegram owner', () => {
  assert.ok(telegramBots.includes("bot.command('server'"));
  assert.ok(telegramBots.includes("String(ctx.from.id) !== SERVER_STATUS_RECIPIENT"));
  assert.ok(telegramBots.includes('makeLiveServerStatus()'));
  assert.ok(telegramBots.includes('statfsSync'));
  assert.ok(telegramBots.includes('loadavg'));
});
