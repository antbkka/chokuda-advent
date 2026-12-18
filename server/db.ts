import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const filename = resolve(process.env.DATABASE_PATH ?? './data/advent.sqlite');
mkdirSync(dirname(filename), { recursive: true });

export const db = new DatabaseSync(filename);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

console.log('[SQLite] Settings:', {
  journalMode: db.prepare('PRAGMA journal_mode').get(),
  busyTimeout: db.prepare('PRAGMA busy_timeout').get(),
  foreignKeys: db.prepare('PRAGMA foreign_keys').get(),
});

if (process.env.RUN_DB_MIGRATIONS !== '0') {
  console.log('[SQLite] Running database migrations');

db.exec(`
  CREATE TABLE IF NOT EXISTS cities (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, bot_username TEXT, mini_app_url TEXT
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS city_analytics_events (
    city_id TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK(event_type IN ('bot_start', 'miniapp_open')),
    telegram_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(city_id, event_type, telegram_id)
  );
  CREATE TABLE IF NOT EXISTS background_job_locks (
    job_key TEXT PRIMARY KEY,
    owner_token TEXT NOT NULL,
    lease_until TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
    active INTEGER NOT NULL DEFAULT 1, short_code TEXT, status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id),
    door INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
    terms TEXT NOT NULL DEFAULT '', image_url TEXT, partner_id INTEGER REFERENCES partners(id),
    opens_at TEXT NOT NULL, expires_at TEXT, max_claims INTEGER,
    box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard','contrast')),
    animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow')),
    redemption_format TEXT NOT NULL DEFAULT 'qr' CHECK(redemption_format IN ('qr','text')),
    redemption_mode TEXT NOT NULL DEFAULT 'individual' CHECK(redemption_mode IN ('individual','shared')),
    active INTEGER NOT NULL DEFAULT 1, UNIQUE(city_id, door)
  );
  CREATE TABLE IF NOT EXISTS coupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE NOT NULL,
    secret_hash TEXT UNIQUE NOT NULL, redemption_code TEXT UNIQUE, offer_id INTEGER NOT NULL REFERENCES offers(id),
    user_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'active'
      CHECK(status IN ('active','redeemed','expired')),
    claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, redeemed_at TEXT,
    redeemed_by INTEGER REFERENCES partners(id), redeemed_method TEXT CHECK(redeemed_method IN ('qr','text'))
  );
  CREATE TABLE IF NOT EXISTS partner_invitations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, token_hash TEXT UNIQUE NOT NULL,
    city_id TEXT NOT NULL REFERENCES cities(id), created_by INTEGER NOT NULL REFERENCES partners(id),
    partner_id INTEGER REFERENCES partners(id), invited_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'partner' CHECK(role IN ('partner','organizer')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','used','revoked','expired')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, used_at TEXT,
    organization_id INTEGER REFERENCES partners(id)
  );
  CREATE TABLE IF NOT EXISTS partner_staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    staff_partner_id INTEGER NOT NULL UNIQUE REFERENCES partners(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS coupon_redemption_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    coupon_id INTEGER NOT NULL REFERENCES coupons(id),
    organization_id INTEGER NOT NULL REFERENCES partners(id),
    staff_partner_id INTEGER NOT NULL REFERENCES partners(id),
    redeemed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    method TEXT
  );
`);

// Feature tables for city-scoped holiday mail and private photo albums.
db.exec(`
  CREATE TABLE IF NOT EXISTS advent_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    door INTEGER NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('gift','wish','photo')),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    opens_at TEXT NOT NULL,
    closes_at TEXT,
    max_photos INTEGER NOT NULL DEFAULT 1,
    UNIQUE(city_id, door)
  );
  CREATE TABLE IF NOT EXISTS wish_preferences (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS wishes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    task_id INTEGER REFERENCES advent_tasks(id),
    author_user_id INTEGER NOT NULL REFERENCES users(id),
    message TEXT NOT NULL,
    recipient_user_id INTEGER REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','delivered','cancelled')),
    moderation_note TEXT,
    delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending','sent','failed','skipped')),
    delivery_attempts INTEGER NOT NULL DEFAULT 0,
    last_delivery_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    moderated_at TEXT,
    delivered_at TEXT
  );
  CREATE TABLE IF NOT EXISTS wish_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    wish_id INTEGER NOT NULL UNIQUE REFERENCES wishes(id) ON DELETE CASCADE,
    recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assignment_key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, recipient_user_id)
  );
  CREATE TABLE IF NOT EXISTS wish_delivery_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wish_id INTEGER REFERENCES wishes(id) ON DELETE CASCADE,
    editorial_wish_id INTEGER REFERENCES editorial_wishes(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    recipient_user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK(status IN ('sent','failed','skipped')),
    attempt INTEGER NOT NULL DEFAULT 1,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(wish_id, editorial_wish_id, recipient_user_id, attempt),
    CHECK(wish_id IS NOT NULL OR editorial_wish_id IS NOT NULL)
  );
  CREATE TABLE IF NOT EXISTS editorial_wishes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    message TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS wish_delivery_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    run_key TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT,
    UNIQUE(city_id, run_key)
  );
  CREATE TABLE IF NOT EXISTS telegram_updates (
    city_id TEXT NOT NULL REFERENCES cities(id),
    update_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(city_id, update_id)
  );
  CREATE TABLE IF NOT EXISTS photo_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    task_id INTEGER NOT NULL REFERENCES advent_tasks(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    telegram_file_id TEXT NOT NULL,
    telegram_file_unique_id TEXT,
    storage_path TEXT,
    mime_type TEXT,
    file_size INTEGER,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    caption TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, user_id, task_id, telegram_file_unique_id)
  );
  CREATE TABLE IF NOT EXISTS collages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_id TEXT NOT NULL REFERENCES cities(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    storage_path TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('pending','ready','failed')),
    error TEXT,
    sent_at TEXT,
    is_preview INTEGER NOT NULL DEFAULT 0 CHECK(is_preview IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, user_id, source_hash)
  );
  CREATE TABLE IF NOT EXISTS collage_delivery_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collage_id INTEGER NOT NULL REFERENCES collages(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK(status IN ('sent','failed')),
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    event_key TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    target TEXT NOT NULL,
    read_at TEXT,
    telegram_status TEXT NOT NULL DEFAULT 'pending' CHECK(telegram_status IN ('pending','sent','failed','skipped')),
    telegram_attempts INTEGER NOT NULL DEFAULT 0,
    telegram_last_attempt_at TEXT,
    telegram_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, city_id, event_key)
  );
  CREATE INDEX IF NOT EXISTS notifications_user_unread ON notifications(user_id, city_id, read_at, created_at);
  CREATE INDEX IF NOT EXISTS notifications_telegram_queue ON notifications(telegram_status, telegram_last_attempt_at, created_at);
  CREATE INDEX IF NOT EXISTS wishes_city_status ON wishes(city_id, status, delivery_status);
  CREATE INDEX IF NOT EXISTS wish_assignments_city_recipient ON wish_assignments(city_id, recipient_user_id);
  CREATE INDEX IF NOT EXISTS collage_delivery_city ON collage_delivery_log(city_id, created_at);
  CREATE INDEX IF NOT EXISTS photos_city_user ON photo_submissions(city_id, user_id, created_at);
  CREATE INDEX IF NOT EXISTS photos_task_user_status ON photo_submissions(city_id, task_id, user_id, status);
  CREATE INDEX IF NOT EXISTS collages_city_user_created ON collages(city_id, user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS wishes_author_city_created ON wishes(city_id, author_user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS coupons_offer_user_status ON coupons(offer_id, user_id, status);
  CREATE INDEX IF NOT EXISTS wish_delivery_log_city ON wish_delivery_log(city_id, created_at);
`);

// Older databases enforced one wish per recipient forever. Rebuild the table so a
// recipient may receive another wish on a later assignment day while preserving history.
const wishAssignmentSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'wish_assignments'").get() as { sql: string } | undefined;
if (wishAssignmentSchema?.sql.includes('UNIQUE(city_id, recipient_user_id)')) {
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE wish_assignments_migration (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_id TEXT NOT NULL REFERENCES cities(id),
      wish_id INTEGER NOT NULL UNIQUE REFERENCES wishes(id) ON DELETE CASCADE,
      recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assignment_key TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(city_id, recipient_user_id, assignment_key)
    );
    INSERT INTO wish_assignments_migration(id, city_id, wish_id, recipient_user_id, assignment_key, created_at)
      SELECT id, city_id, wish_id, recipient_user_id, assignment_key, created_at FROM wish_assignments;
    DROP TABLE wish_assignments;
    ALTER TABLE wish_assignments_migration RENAME TO wish_assignments;
    COMMIT;`);
  db.exec('CREATE INDEX IF NOT EXISTS wish_assignments_city_recipient ON wish_assignments(city_id, recipient_user_id)');
}

const partnerColumns = db.prepare('PRAGMA table_info(partners)').all() as { name: string }[];
if (!partnerColumns.some((column) => column.name === 'telegram_id')) db.exec('ALTER TABLE partners ADD COLUMN telegram_id TEXT');
if (!partnerColumns.some((column) => column.name === 'is_superadmin')) db.exec('ALTER TABLE partners ADD COLUMN is_superadmin INTEGER NOT NULL DEFAULT 0');
if (!partnerColumns.some((column) => column.name === 'short_code')) db.exec('ALTER TABLE partners ADD COLUMN short_code TEXT');
if (!partnerColumns.some((column) => column.name === 'status')) db.exec("ALTER TABLE partners ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
if (!partnerColumns.some((column) => column.name === 'description')) db.exec("ALTER TABLE partners ADD COLUMN description TEXT NOT NULL DEFAULT ''");
if (!partnerColumns.some((column) => column.name === 'logo_url')) db.exec('ALTER TABLE partners ADD COLUMN logo_url TEXT');
if (!partnerColumns.some((column) => column.name === 'address')) db.exec("ALTER TABLE partners ADD COLUMN address TEXT NOT NULL DEFAULT ''");
if (!partnerColumns.some((column) => column.name === 'phone')) db.exec('ALTER TABLE partners ADD COLUMN phone TEXT');
if (!partnerColumns.some((column) => column.name === 'website_url')) db.exec('ALTER TABLE partners ADD COLUMN website_url TEXT');
if (!partnerColumns.some((column) => column.name === 'social_url')) db.exec('ALTER TABLE partners ADD COLUMN social_url TEXT');
if (!partnerColumns.some((column) => column.name === 'booking_url')) db.exec('ALTER TABLE partners ADD COLUMN booking_url TEXT');

db.exec('CREATE UNIQUE INDEX IF NOT EXISTS partners_city_telegram_id ON partners(city_id, telegram_id) WHERE telegram_id IS NOT NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS partners_city_short_code ON partners(city_id, short_code) WHERE short_code IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS partner_invitations_city_status ON partner_invitations(city_id, status)');
db.exec('CREATE INDEX IF NOT EXISTS partner_invitations_expires_at ON partner_invitations(expires_at)');
const invitationColumns = db.prepare('PRAGMA table_info(partner_invitations)').all() as { name: string }[];
if (!invitationColumns.some((column) => column.name === 'invited_name')) db.exec("ALTER TABLE partner_invitations ADD COLUMN invited_name TEXT NOT NULL DEFAULT ''");
if (!invitationColumns.some((column) => column.name === 'role')) db.exec("ALTER TABLE partner_invitations ADD COLUMN role TEXT NOT NULL DEFAULT 'partner'");
if (!invitationColumns.some((column) => column.name === 'organization_id')) db.exec('ALTER TABLE partner_invitations ADD COLUMN organization_id INTEGER REFERENCES partners(id)');
db.exec('CREATE INDEX IF NOT EXISTS partner_staff_organization ON partner_staff(organization_id, created_at)');
db.exec('CREATE INDEX IF NOT EXISTS coupon_redemption_audit_org ON coupon_redemption_audit(organization_id, redeemed_at DESC)');

const sessionColumns = db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
if (!sessionColumns.some((column) => column.name === 'city_id')) db.exec('ALTER TABLE sessions ADD COLUMN city_id TEXT');
const offerColumns = db.prepare('PRAGMA table_info(offers)').all() as { name: string }[];
if (!offerColumns.some((column) => column.name === 'promo_code')) db.exec('ALTER TABLE offers ADD COLUMN promo_code TEXT');
if (!offerColumns.some((column) => column.name === 'redemption_mode')) db.exec("ALTER TABLE offers ADD COLUMN redemption_mode TEXT NOT NULL DEFAULT 'individual' CHECK(redemption_mode IN ('individual','shared'))");
if (!offerColumns.some((column) => column.name === 'action_url')) db.exec('ALTER TABLE offers ADD COLUMN action_url TEXT');
if (!offerColumns.some((column) => column.name === 'action_label')) db.exec("ALTER TABLE offers ADD COLUMN action_label TEXT NOT NULL DEFAULT 'Перейти к партнёру'");
if (!offerColumns.some((column) => column.name === 'redemption_format')) db.exec("ALTER TABLE offers ADD COLUMN redemption_format TEXT NOT NULL DEFAULT 'qr'");
const couponColumns = db.prepare('PRAGMA table_info(coupons)').all() as { name: string }[];
if (!couponColumns.some((column) => column.name === 'redemption_code')) db.exec('ALTER TABLE coupons ADD COLUMN redemption_code TEXT');
if (!couponColumns.some((column) => column.name === 'redeemed_method')) db.exec('ALTER TABLE coupons ADD COLUMN redeemed_method TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS coupons_redemption_code ON coupons(redemption_code) WHERE redemption_code IS NOT NULL');
if (!offerColumns.some((column) => column.name === 'box_type')) db.exec("ALTER TABLE offers ADD COLUMN box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard','contrast'))");
if (!offerColumns.some((column) => column.name === 'animation_type')) db.exec("ALTER TABLE offers ADD COLUMN animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow'))");

// Expand the style CHECK constraint on databases created before the contrast-lid design.
const offerSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'offers'").get() as { sql: string } | undefined;
if (offerSchema?.sql.includes('box_type') && !offerSchema.sql.includes("'contrast'")) {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE offers_chokuda_migration (
        id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id),
        door INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
        terms TEXT NOT NULL DEFAULT '', image_url TEXT, partner_id INTEGER REFERENCES partners(id),
        opens_at TEXT NOT NULL, expires_at TEXT, max_claims INTEGER, promo_code TEXT,
        action_url TEXT, action_label TEXT NOT NULL DEFAULT 'Перейти к партнёру',
        box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard','contrast')),
        animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow')),
        redemption_format TEXT NOT NULL DEFAULT 'qr' CHECK(redemption_format IN ('qr','text')),
        redemption_mode TEXT NOT NULL DEFAULT 'individual' CHECK(redemption_mode IN ('individual','shared')),
        active INTEGER NOT NULL DEFAULT 1, UNIQUE(city_id, door)
      );
      INSERT INTO offers_chokuda_migration(id,city_id,door,title,description,terms,image_url,partner_id,opens_at,expires_at,max_claims,promo_code,action_url,action_label,box_type,animation_type,redemption_format,redemption_mode,active)
        SELECT id,city_id,door,title,description,terms,image_url,partner_id,opens_at,expires_at,max_claims,promo_code,action_url,action_label,box_type,animation_type,COALESCE(redemption_format, 'qr'),COALESCE(redemption_mode, 'individual'),active FROM offers;
      DROP TABLE offers;
      ALTER TABLE offers_chokuda_migration RENAME TO offers;
      COMMIT;`);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* The transaction may already be closed. */ }
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

const refreshedOfferColumns = db.prepare('PRAGMA table_info(offers)').all() as { name: string }[];
if (!refreshedOfferColumns.some((column) => column.name === 'notify_on_open')) {
  db.exec('ALTER TABLE offers ADD COLUMN notify_on_open INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE offers SET notify_on_open = 1 WHERE active = 1 AND datetime(opens_at) > datetime('now')");
}

const deliveryLogColumns = db.prepare('PRAGMA table_info(wish_delivery_log)').all() as { name: string }[];
if (!deliveryLogColumns.some((column) => column.name === 'editorial_wish_id')) db.exec('ALTER TABLE wish_delivery_log ADD COLUMN editorial_wish_id INTEGER REFERENCES editorial_wishes(id) ON DELETE CASCADE');
if (!deliveryLogColumns.some((column) => column.name === 'city_id')) {
  db.exec('ALTER TABLE wish_delivery_log ADD COLUMN city_id TEXT REFERENCES cities(id)');
  db.exec('UPDATE wish_delivery_log SET city_id = (SELECT city_id FROM wishes WHERE wishes.id = wish_delivery_log.wish_id) WHERE city_id IS NULL');
}
if (!deliveryLogColumns.some((column) => column.name === 'attempt')) db.exec('ALTER TABLE wish_delivery_log ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1');

const photoSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'photo_submissions'").get() as { sql: string } | undefined;
if (photoSchema && (!photoSchema.sql.includes("'pending'") || /DEFAULT\s+'accepted'/i.test(photoSchema.sql))) {
  db.exec(`BEGIN IMMEDIATE;
    ALTER TABLE photo_submissions RENAME TO photo_submissions_legacy;
    CREATE TABLE photo_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_id TEXT NOT NULL REFERENCES cities(id), task_id INTEGER NOT NULL REFERENCES advent_tasks(id),
      user_id INTEGER NOT NULL REFERENCES users(id), telegram_file_id TEXT NOT NULL, telegram_file_unique_id TEXT,
      storage_path TEXT, mime_type TEXT, file_size INTEGER, width INTEGER NOT NULL, height INTEGER NOT NULL,
      caption TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(city_id, user_id, task_id, telegram_file_unique_id)
    );
    INSERT INTO photo_submissions(id,city_id,task_id,user_id,telegram_file_id,telegram_file_unique_id,storage_path,mime_type,file_size,width,height,caption,status,created_at)
      SELECT id,city_id,task_id,user_id,telegram_file_id,telegram_file_unique_id,storage_path,mime_type,file_size,width,height,caption,status,created_at FROM photo_submissions_legacy;
    DROP TABLE photo_submissions_legacy;
    COMMIT;`);
}
const photoColumns = db.prepare('PRAGMA table_info(photo_submissions)').all() as { name: string }[];
if (!photoColumns.some((column) => column.name === 'storage_path')) db.exec('ALTER TABLE photo_submissions ADD COLUMN storage_path TEXT');
if (!photoColumns.some((column) => column.name === 'mime_type')) db.exec('ALTER TABLE photo_submissions ADD COLUMN mime_type TEXT');
db.exec('CREATE INDEX IF NOT EXISTS photos_city_user ON photo_submissions(city_id, user_id, created_at)');
// Photos no longer require manual review; release any submissions left in the old pending queue.
db.prepare("UPDATE photo_submissions SET status = 'accepted' WHERE status = 'pending'").run();
const collageColumns = db.prepare('PRAGMA table_info(collages)').all() as { name: string }[];
if (!collageColumns.some((column) => column.name === 'status')) db.exec("ALTER TABLE collages ADD COLUMN status TEXT NOT NULL DEFAULT 'ready'");
if (!collageColumns.some((column) => column.name === 'error')) db.exec('ALTER TABLE collages ADD COLUMN error TEXT');
if (!collageColumns.some((column) => column.name === 'sent_at')) db.exec('ALTER TABLE collages ADD COLUMN sent_at TEXT');
if (!collageColumns.some((column) => column.name === 'is_preview')) db.exec('ALTER TABLE collages ADD COLUMN is_preview INTEGER NOT NULL DEFAULT 0 CHECK(is_preview IN (0,1))');

db.exec(`CREATE TABLE IF NOT EXISTS collage_delivery_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, collage_id INTEGER NOT NULL REFERENCES collages(id) ON DELETE CASCADE,
  city_id TEXT NOT NULL REFERENCES cities(id), user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK(status IN ('sent','failed')), error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
); CREATE INDEX IF NOT EXISTS collage_delivery_city ON collage_delivery_log(city_id, created_at);`);

db.exec(`CREATE TABLE IF NOT EXISTS collage_release_settings (
  city_id TEXT PRIMARY KEY REFERENCES cities(id) ON DELETE CASCADE,
  release_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS city_calendar_settings (
  city_id TEXT PRIMARY KEY REFERENCES cities(id) ON DELETE CASCADE,
  door_count INTEGER NOT NULL DEFAULT 25 CHECK(door_count BETWEEN 1 AND 31),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);`);

const taskColumns = db.prepare('PRAGMA table_info(advent_tasks)').all() as { name: string }[];
if (!taskColumns.some((column) => column.name === 'max_photos')) db.exec('ALTER TABLE advent_tasks ADD COLUMN max_photos INTEGER NOT NULL DEFAULT 1');

const cityCount = db.prepare('SELECT COUNT(*) AS count FROM cities').get() as { count: number };
if (cityCount.count === 0) {
  const insertCity = db.prepare('INSERT INTO cities(id, name) VALUES (?, ?)');
  insertCity.run('rostov', 'Ростов-на-Дону');
  insertCity.run('krasnodar', 'Краснодар');
}
db.prepare(`INSERT OR IGNORE INTO city_calendar_settings(city_id, door_count)
  SELECT id, CASE WHEN id = 'krasnodar' THEN 31 ELSE 25 END FROM cities`).run();


} else {
  console.log('[SQLite] Database migrations skipped (RUN_DB_MIGRATIONS=0)');
}

export function hashSessionToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function ensureUser(telegramId: string, firstName: string) {
  const changed = db.prepare(`INSERT INTO users(telegram_id, first_name) VALUES (?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET first_name = excluded.first_name
      WHERE users.first_name <> excluded.first_name
    RETURNING id, telegram_id, first_name`).get(telegramId, firstName) as { id: number; telegram_id: string; first_name: string } | undefined;
  if (changed) return changed;
  return db.prepare('SELECT id, telegram_id, first_name FROM users WHERE telegram_id = ?')
    .get(telegramId) as { id: number; telegram_id: string; first_name: string };
}

export function createSession(principalType: 'user' | 'partner', principalId: number, cityId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions(token_hash, principal_type, principal_id, city_id, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(hashSessionToken(token), principalType, principalId, cityId, expiresAt);
  return { token, expiresAt };
}

