import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';

const root = mkdtempSync(resolve(tmpdir(), 'chokuda-collage-'));
const databasePath = resolve(root, 'test.sqlite');
const photoRoot = resolve(root, 'photos');
process.env.DATABASE_PATH = databasePath;
process.env.PHOTO_STORAGE_PATH = photoRoot;
process.env.PUBLIC_APP_URL = 'https://test.example/app';
process.env.DISABLE_COLLAGE_SCHEDULER = '1';

const { db, ensureUser } = await import('../server/db.js');
const { generateAndDeliverCollages, generateCollagePreviewForUser, generateCollagesForCity, isCollageOpen, registerDeliveryBot } = await import('../server/bots.js');
const { extractCollagePages } = await import('../server/collage-render.js');

function task(cityId: string, door: number) {
  return db.prepare("INSERT INTO advent_tasks(city_id, door, type, title, description, opens_at, max_photos) VALUES (?, ?, 'photo', ?, '', '2025-12-01T00:00:00Z', 3)").run(cityId, door, `Фото ${door}`).lastInsertRowid as number;
}

function photo(cityId: string, userId: number, taskId: number, name: string) {
  const key = `${cityId}/${userId}/${name}.png`;
  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAACYktHRAAB3YoTpAAAAAd0SU1FB+oLCBAxLCHMQ5sAAAAKSURBVAjXY2gAAACCAIHdQ2r0AAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTExLTA4VDE2OjQ5OjQ0KzAwOjAwvthUKQAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMS0wOFQxNjo0OTo0NCswMDowMM+F7JUAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTEtMDhUMTY6NDk6NDQrMDA6MDCYkM1KAAAAAElFTkSuQmCC', 'base64');
  mkdirSync(resolve(photoRoot, cityId, String(userId)), { recursive: true });
  writeFileSync(resolve(photoRoot, key), tinyPng);
  return db.prepare("INSERT INTO photo_submissions(city_id, task_id, user_id, telegram_file_id, storage_path, mime_type, file_size, width, height, status) VALUES (?, ?, ?, ?, ?, 'image/png', ?, 100, 100, 'accepted')").run(cityId, taskId, userId, `test:${name}`, key, tinyPng.length).lastInsertRowid as number;
}

const sent: { city: string; chatId: string; extra?: Record<string, unknown> }[] = [];
function bot(city: string, fail = false) {
  return {
    telegram: {
      sendMessage: async () => ({ message_id: 1 }),
      sendPhoto: async (chatId: string, _photo: { source: Buffer; filename?: string } | { url: string }, extra?: Record<string, unknown>) => {
        if (fail) throw new Error('MOCK_TELEGRAM_FAILURE');
        sent.push({ city, chatId, extra });
        return { message_id: sent.length };
      },
      sendDocument: async (chatId: string, _document: { source: Buffer; filename?: string }, extra?: Record<string, unknown>) => {
        if (fail) throw new Error('MOCK_TELEGRAM_FAILURE');
        sent.push({ city, chatId, extra });
        return { message_id: sent.length };
      },
    },
  };

}

function count(sql: string, ...params: (string | number | null)[]) {
  return Number((db.prepare(sql).get(...params) as { count: number }).count);
}

const rostov = ensureUser('rostov:1001', 'Rostov');
const krasnodar = ensureUser('krasnodar:2001', 'Krasnodar');
const rostovTask = task('rostov', 31);
const krasnodarTask = task('krasnodar', 31);
photo('rostov', rostov.id, rostovTask, 'one');
photo('krasnodar', krasnodar.id, krasnodarTask, 'two');

db.prepare('INSERT OR REPLACE INTO collage_release_settings(city_id, release_at) VALUES (?, ?)').run('rostov', '2025-12-31T09:00:00.000Z');
db.prepare('INSERT OR REPLACE INTO collage_release_settings(city_id, release_at) VALUES (?, ?)').run('krasnodar', '2025-12-31T09:00:00.000Z');

registerDeliveryBot('rostov', bot('rostov'));
registerDeliveryBot('krasnodar', bot('krasnodar'));

test('collage generation is city/user scoped, idempotent and routes to the matching bot', async () => {
  const result = await generateAndDeliverCollages(new Date('2025-12-31T12:00:00Z'));
  assert.equal(result.generated, 2);
  assert.equal(result.sent, 2);
  assert.equal(count('SELECT COUNT(*) AS count FROM collages'), 2);
  const pdfCollage = db.prepare('SELECT storage_path FROM collages ORDER BY id LIMIT 1').get() as { storage_path: string };
  assert.ok(pdfCollage.storage_path.endsWith('.pdf'));
  assert.equal(readFileSync(resolve(photoRoot, pdfCollage.storage_path)).subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(sent.map((item) => item.city).sort(), ['krasnodar', 'rostov']);
  assert.match(JSON.stringify(sent[0].extra), /Посмотреть свой декабрь/);
  const again = await generateAndDeliverCollages(new Date('2025-12-31T12:00:00Z'));
  assert.equal(again.generated, 0);
  assert.equal(again.sent, 0);
  assert.equal(count("SELECT COUNT(*) AS count FROM collage_delivery_log WHERE status = 'sent'"), 2);
  assert.equal(count("SELECT COUNT(*) AS count FROM photo_submissions WHERE status = 'accepted' AND storage_path IS NULL"), 2, 'original uploads are detached after successful PDF generation');
});

test('manual city generation defers rendering until the scheduled release', async () => {
  const user = ensureUser('rostov:1003', 'Manual generation');
  const photoTask = task('rostov', 32);
  photo('rostov', user.id, photoTask, 'manual');

  const prepared = await generateCollagesForCity('rostov', new Date('2025-12-30T12:00:00Z'));
  assert.equal(prepared.generated, 0);
  assert.equal(prepared.total, 1);
  assert.equal(prepared.sent, 0);
  assert.equal(prepared.deliveryDeferred, true);
  assert.equal(count('SELECT COUNT(*) AS count FROM collages WHERE city_id = \'rostov\' AND user_id = ?', user.id), 0);
  assert.equal(count("SELECT COUNT(*) AS count FROM collage_delivery_log WHERE user_id = ? AND status = 'sent'", user.id), 0);

  const released = await generateCollagesForCity('rostov', new Date('2025-12-31T12:00:00Z'));
  assert.equal(released.generated, 1);
  assert.equal(released.sent, 1);
  assert.equal(released.deliveryDeferred, false);
  assert.equal(count("SELECT COUNT(*) AS count FROM collage_delivery_log WHERE user_id = ? AND status = 'sent'", user.id), 1);
});


test('isolated preview generates a PDF without sending or deleting source photos', () => {
  const user = ensureUser('rostov:1004', 'Preview only');
  const photoTask = task('rostov', 33);
  const submissionId = photo('rostov', user.id, photoTask, 'preview-only');
  const sentBefore = sent.length;
  const source = db.prepare('SELECT storage_path FROM photo_submissions WHERE id = ?').get(submissionId) as { storage_path: string };
  const result = generateCollagePreviewForUser('rostov', user.id);
  const collage = db.prepare('SELECT storage_path, status, is_preview FROM collages WHERE id = ?').get(result.collageId) as { storage_path: string; status: string; is_preview: number };
  assert.equal(collage.status, 'ready');
  assert.equal(collage.is_preview, 1, 'preview collages are marked as non-deliverable');
  assert.equal(readFileSync(resolve(photoRoot, collage.storage_path)).subarray(0, 5).toString(), '%PDF-');
  assert.ok(existsSync(resolve(photoRoot, source.storage_path)), 'original photo remains on disk');
  assert.equal((db.prepare('SELECT storage_path FROM photo_submissions WHERE id = ?').get(submissionId) as { storage_path: string }).storage_path, source.storage_path);
  assert.equal(sent.length, sentBefore, 'preview generation never sends Telegram messages');
  // The admin/participant preview shows PDF pages as images: every page must be a complete JPEG.
  const pages = extractCollagePages(readFileSync(resolve(photoRoot, collage.storage_path)));
  assert.equal(pages.length, 1);
  assert.deepEqual([...pages[0].subarray(0, 2)], [0xff, 0xd8]);
  assert.deepEqual([...pages[0].subarray(-2)], [0xff, 0xd9]);
});

test('automatic collage delivery stays disabled when no date is selected', () => {
  db.prepare('DELETE FROM collage_release_settings WHERE city_id = ?').run('rostov');
  assert.equal(isCollageOpen('rostov', new Date('2027-01-10T12:00:00Z')), false);
  db.prepare('INSERT INTO collage_release_settings(city_id, release_at) VALUES (?, ?)').run('rostov', '2025-12-31T09:00:00.000Z');
});

test('city-specific collage release dates are read from persistent settings', () => {
  db.prepare('UPDATE collage_release_settings SET release_at = ? WHERE city_id = ?').run('2027-01-06T12:00:00.000Z', 'rostov');
  assert.equal(isCollageOpen('rostov', new Date('2027-01-06T11:59:00Z')), false);
  assert.equal(isCollageOpen('rostov', new Date('2027-01-06T12:00:00Z')), true);
  db.prepare('UPDATE collage_release_settings SET release_at = ? WHERE city_id = ?').run('2025-12-31T09:00:00.000Z', 'rostov');
});

test('date gate blocks before launch and opens after launch', () => {
  assert.equal(isCollageOpen('rostov', new Date('2025-12-30T20:59:00Z')), false);
  assert.equal(isCollageOpen('rostov', new Date('2025-12-31T09:00:00Z')), true);
});

test('telegram failure preserves collage and retry limit prevents endless delivery', async () => {
  const user = ensureUser('rostov:1002', 'Retry');
  photo('rostov', user.id, rostovTask, 'retry');
  registerDeliveryBot('rostov', bot('rostov', true));
  const result = await generateAndDeliverCollages(new Date('2025-12-31T12:00:00Z'));
  assert.equal(result.failed, 1);
  const collage = db.prepare('SELECT id FROM collages WHERE user_id = ?').get(user.id) as { id: number };
  assert.ok(collage);
  assert.equal((db.prepare('SELECT status FROM collages WHERE id = ?').get(collage.id) as { status: string }).status, 'ready');
  registerDeliveryBot('rostov', bot('rostov'));
  const retried = await generateAndDeliverCollages(new Date('2025-12-31T12:00:00Z'));
  assert.equal(retried.sent, 1, 'scheduler retries a saved PDF even after original photos have been deleted');
});

test('empty accepted album does not create a collage', async () => {
  const user = ensureUser('krasnodar:2002', 'Empty');
  const before = count('SELECT COUNT(*) AS count FROM collages');
  await generateAndDeliverCollages(new Date('2025-12-31T12:00:00Z'));
  const after = count('SELECT COUNT(*) AS count FROM collages');
  assert.equal(after, before);
});

test.after(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});
