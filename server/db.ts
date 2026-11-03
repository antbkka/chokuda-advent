import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const filename = resolve(process.env.DATABASE_PATH ?? './data/advent.sqlite');
mkdirSync(dirname(filename), { recursive: true });

export const db = new DatabaseSync(filename);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS cities (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, bot_username TEXT, mini_app_url TEXT
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, principal_type TEXT NOT NULL CHECK(principal_type IN ('user','partner')),
    principal_id INTEGER NOT NULL, city_id TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id),
    name TEXT NOT NULL, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    telegram_id TEXT, is_superadmin INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL DEFAULT 'partner' CHECK(role IN ('partner','organizer')),
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id),
    door INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
    terms TEXT NOT NULL DEFAULT '', image_url TEXT, partner_id INTEGER REFERENCES partners(id),
    opens_at TEXT NOT NULL, expires_at TEXT, max_claims INTEGER,
    box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard')),
    animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow')),
    active INTEGER NOT NULL DEFAULT 1, UNIQUE(city_id, door)
  );
  CREATE TABLE IF NOT EXISTS coupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE NOT NULL,
    secret_hash TEXT UNIQUE NOT NULL, offer_id INTEGER NOT NULL REFERENCES offers(id),
    user_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'active'
      CHECK(status IN ('active','redeemed','expired')),
    claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, redeemed_at TEXT,
    redeemed_by INTEGER REFERENCES partners(id)
  );
`);

const partnerColumns = db.prepare('PRAGMA table_info(partners)').all() as { name: string }[];
if (!partnerColumns.some((column) => column.name === 'telegram_id')) db.exec('ALTER TABLE partners ADD COLUMN telegram_id TEXT');
if (!partnerColumns.some((column) => column.name === 'is_superadmin')) db.exec('ALTER TABLE partners ADD COLUMN is_superadmin INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS partners_city_telegram_id ON partners(city_id, telegram_id) WHERE telegram_id IS NOT NULL');

const sessionColumns = db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
if (!sessionColumns.some((column) => column.name === 'city_id')) db.exec('ALTER TABLE sessions ADD COLUMN city_id TEXT');
const offerColumns = db.prepare('PRAGMA table_info(offers)').all() as { name: string }[];
if (!offerColumns.some((column) => column.name === 'promo_code')) db.exec('ALTER TABLE offers ADD COLUMN promo_code TEXT');
if (!offerColumns.some((column) => column.name === 'box_type')) db.exec("ALTER TABLE offers ADD COLUMN box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard'))");
if (!offerColumns.some((column) => column.name === 'animation_type')) db.exec("ALTER TABLE offers ADD COLUMN animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow'))");

const cityCount = db.prepare('SELECT COUNT(*) AS count FROM cities').get() as { count: number };
if (cityCount.count === 0) {
  const insertCity = db.prepare('INSERT INTO cities(id, name) VALUES (?, ?)');
  insertCity.run('rostov', 'Ростов-на-Дону');
  insertCity.run('krasnodar', 'Краснодар');
}

export function hashSessionToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(principalType: 'user' | 'partner', principalId: number, cityId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions(token_hash, principal_type, principal_id, city_id, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(hashSessionToken(token), principalType, principalId, cityId, expiresAt);
  return { token, expiresAt };
}

