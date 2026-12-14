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

test('backup can upload an archive and checksum to a configured external rclone destination', () => {
  assert.ok(backup.includes('BACKUP_REMOTE'));
  assert.ok(backup.includes('rclone copyto "$ARCHIVE"'));
  assert.ok(backup.includes('rclone copyto "$ARCHIVE.sha256"'));
  assert.ok(backup.includes('this backup exists only on the VPS'));
});

test('Telegram invitation welcome message reflects the invited staff role', () => {
  assert.ok(telegramBots.includes("redeemed.role === 'organizer' ? 'организатора' : redeemed.role === 'staff' ? 'сотрудника заведения' : 'партнёра'"));
});

test('background delivery and collage jobs use shared database leases', () => {
  assert.ok(telegramBots.includes("acquireDatabaseJobLock(db, 'approved-wish-delivery')"));
  assert.ok(telegramBots.includes("acquireDatabaseJobLock(db, 'collage-generation')"));
  assert.ok(telegramBots.includes('collage-send:${cityId}:${collageId}'));
});


test('Telegram Mini App links use the root production hostname instead of the app subdomain', () => {
  assert.ok(telegramBots.includes("url.hostname === 'app.chokuda.su' || url.hostname === 'www.chokuda.su'"));
  assert.ok(telegramBots.includes("url.hostname = 'chokuda.su'"));
  assert.ok(!telegramBots.includes("url.hostname = 'app.chokuda.su'"));
});


test('Telegram WebView boot diagnostics expose stalled startup stage and failed resources', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(app.includes('CHK-BOOT-006'));
  assert.ok(app.includes('__CHOKUDA_BOOT_STAGE__'));
  assert.ok(app.includes('__CHOKUDA_BOOT_ERROR__'));
  assert.ok(app.includes('requesting-session-attempt-'));
  assert.ok(html.includes('window.__CHOKUDA_BOOT_ERROR__ = diagnostic'));
});


test('Telegram bridge script cannot block the main application module', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /telegram-web-app\.js\?64["'] async/);
  assert.doesNotMatch(html, /telegram-web-app\.js\?64["'] defer/);
});


const mainEntry = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');

test('resuming a Telegram WebView does not force a full document reload', () => {
  assert.doesNotMatch(mainEntry, /window\\.location\\.reload\\s*\\(/);
  assert.doesNotMatch(mainEntry, /visibilitychange/);
  assert.doesNotMatch(mainEntry, /event\\.persisted/);
});
