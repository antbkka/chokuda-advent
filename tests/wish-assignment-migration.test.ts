import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';

const root = mkdtempSync(resolve(tmpdir(), 'chokuda-wish-migration-'));
const filename = resolve(root, 'legacy.sqlite');
const legacy = new DatabaseSync(filename);
legacy.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE cities (id TEXT PRIMARY KEY, name TEXT NOT NULL, bot_username TEXT, mini_app_url TEXT);
  CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT UNIQUE NOT NULL, first_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE advent_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), door INTEGER NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, opens_at TEXT NOT NULL, closes_at TEXT, max_photos INTEGER NOT NULL DEFAULT 1, UNIQUE(city_id, door));
  CREATE TABLE wishes (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), task_id INTEGER REFERENCES advent_tasks(id), author_user_id INTEGER NOT NULL REFERENCES users(id), message TEXT NOT NULL, recipient_user_id INTEGER REFERENCES users(id), status TEXT NOT NULL DEFAULT 'pending', moderation_note TEXT, delivery_status TEXT NOT NULL DEFAULT 'pending', delivery_attempts INTEGER NOT NULL DEFAULT 0, last_delivery_error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, moderated_at TEXT, delivered_at TEXT);
  CREATE TABLE wish_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    wish_id INTEGER NOT NULL UNIQUE REFERENCES wishes(id) ON DELETE CASCADE,
    recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assignment_key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, recipient_user_id)
  );
  INSERT INTO cities(id, name) VALUES ('rostov', 'Ростов-на-Дону');
  INSERT INTO users(id, telegram_id, first_name) VALUES (1, 'rostov:101', 'Автор'), (2, 'rostov:102', 'Получатель');
  INSERT INTO advent_tasks(id, city_id, door, type, title, opens_at) VALUES (1, 'rostov', 1, 'wish', 'День 1', '2026-11-08T00:00:00Z');
  INSERT INTO wishes(id, city_id, task_id, author_user_id, message) VALUES (1, 'rostov', 1, 1, 'Старое пожелание');
  INSERT INTO wish_assignments(id, city_id, wish_id, recipient_user_id, assignment_key) VALUES (1, 'rostov', 1, 2, '2026-11-07');
`);
legacy.close();
process.env.DATABASE_PATH = filename;
const { db } = await import('../server/db.js');

test('legacy wish assignments are preserved and the same recipient can receive another wish on a later day', () => {
  const existing = db.prepare('SELECT id, city_id, wish_id, recipient_user_id, assignment_key FROM wish_assignments WHERE id = 1').get() as { id: number; city_id: string; wish_id: number; recipient_user_id: number; assignment_key: string } | undefined;
  assert.deepEqual(existing && { ...existing }, { id: 1, city_id: 'rostov', wish_id: 1, recipient_user_id: 2, assignment_key: '2026-11-07' });

  const task = db.prepare("INSERT INTO advent_tasks(city_id, door, type, title, opens_at) VALUES ('rostov', 2, 'wish', 'День 2', '2026-11-08T00:00:00Z') RETURNING id").get() as { id: number };
  const wish = db.prepare("INSERT INTO wishes(city_id, task_id, author_user_id, message) VALUES ('rostov', ?, 1, 'Новое пожелание') RETURNING id").get(task.id) as { id: number };
  assert.doesNotThrow(() => db.prepare('INSERT INTO wish_assignments(city_id, wish_id, recipient_user_id, assignment_key) VALUES (?, ?, ?, ?)').run('rostov', wish.id, 2, '2026-11-08'));
  const count = db.prepare('SELECT COUNT(*) AS count FROM wish_assignments WHERE city_id = ? AND recipient_user_id = ?').get('rostov', 2) as { count: number };
  assert.equal(count.count, 2);

  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='wish_assignments'").get() as { sql: string };
  assert.match(schema.sql, /UNIQUE\s*\(\s*city_id\s*,\s*recipient_user_id\s*,\s*assignment_key\s*\)/i);
});

test.after(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});


test('wish delivery allows recipients from earlier days while preventing duplicate assignment on the same day', () => {
  const source = readFileSync(new URL('../server/bots.ts', import.meta.url), 'utf8');
  assert.match(source, /a\.recipient_user_id = u\.id AND a\.assignment_key = \?/);
  assert.match(source, /author\.author_user_id, cityId, runKey, cityId/);
});
