CREATE TABLE IF NOT EXISTS cities (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, bot_username TEXT, mini_app_url TEXT
  );

CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY, telegram_id TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, principal_type TEXT NOT NULL CHECK(principal_type IN ('user','partner')),
    principal_id BIGINT NOT NULL, city_id TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

CREATE TABLE IF NOT EXISTS partners (
    id BIGSERIAL PRIMARY KEY, city_id TEXT NOT NULL REFERENCES cities(id),
    name TEXT NOT NULL, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    telegram_id TEXT, is_superadmin BIGINT NOT NULL DEFAULT 0,
    role TEXT NOT NULL DEFAULT 'partner' CHECK(role IN ('partner','organizer')),
    active BIGINT NOT NULL DEFAULT 1, short_code TEXT, status TEXT NOT NULL DEFAULT 'active'
  );

CREATE TABLE IF NOT EXISTS offers (
    id BIGSERIAL PRIMARY KEY, city_id TEXT NOT NULL REFERENCES cities(id),
    door BIGINT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
    terms TEXT NOT NULL DEFAULT '', image_url TEXT, partner_id BIGINT REFERENCES partners(id),
    opens_at TEXT NOT NULL, expires_at TEXT, max_claims BIGINT,
    box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard','contrast')),
    animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow')),
    redemption_format TEXT NOT NULL DEFAULT 'qr' CHECK(redemption_format IN ('qr','text')),
    active BIGINT NOT NULL DEFAULT 1, UNIQUE(city_id, door)
  );

CREATE TABLE IF NOT EXISTS coupons (
    id BIGSERIAL PRIMARY KEY, public_id TEXT UNIQUE NOT NULL,
    secret_hash TEXT UNIQUE NOT NULL, redemption_code TEXT UNIQUE, offer_id BIGINT NOT NULL REFERENCES offers(id),
    user_id BIGINT NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'active'
      CHECK(status IN ('active','redeemed','expired')),
    claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, redeemed_at TEXT,
    redeemed_by BIGINT REFERENCES partners(id), redeemed_method TEXT CHECK(redeemed_method IN ('qr','text'))
  );

CREATE TABLE IF NOT EXISTS partner_invitations (
    id BIGSERIAL PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
    city_id TEXT NOT NULL REFERENCES cities(id), created_by BIGINT NOT NULL REFERENCES partners(id),
    partner_id BIGINT REFERENCES partners(id), invited_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'partner' CHECK(role IN ('partner','organizer')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','used','revoked','expired')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, used_at TEXT
  );

CREATE TABLE IF NOT EXISTS advent_tasks (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    door BIGINT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('gift','wish','photo')),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    active BIGINT NOT NULL DEFAULT 1,
    opens_at TEXT NOT NULL,
    closes_at TEXT,
    max_photos BIGINT NOT NULL DEFAULT 1,
    UNIQUE(city_id, door)
  );

CREATE TABLE IF NOT EXISTS wish_preferences (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    enabled BIGINT NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

CREATE TABLE IF NOT EXISTS wishes (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    task_id BIGINT REFERENCES advent_tasks(id),
    author_user_id BIGINT NOT NULL REFERENCES users(id),
    message TEXT NOT NULL,
    recipient_user_id BIGINT REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','delivered','cancelled')),
    moderation_note TEXT,
    delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending','sent','failed','skipped')),
    delivery_attempts BIGINT NOT NULL DEFAULT 0,
    last_delivery_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    moderated_at TEXT,
    delivered_at TEXT
  );

CREATE TABLE IF NOT EXISTS editorial_wishes (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    message TEXT NOT NULL,
    active BIGINT NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

CREATE TABLE IF NOT EXISTS wish_assignments (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    wish_id BIGINT NOT NULL UNIQUE REFERENCES wishes(id) ON DELETE CASCADE,
    recipient_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assignment_key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, recipient_user_id)
  );

CREATE TABLE IF NOT EXISTS wish_delivery_log (
    id BIGSERIAL PRIMARY KEY,
    wish_id BIGINT REFERENCES wishes(id) ON DELETE CASCADE,
    editorial_wish_id BIGINT REFERENCES editorial_wishes(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    recipient_user_id BIGINT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK(status IN ('sent','failed','skipped')),
    attempt BIGINT NOT NULL DEFAULT 1,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(wish_id, editorial_wish_id, recipient_user_id, attempt),
    CHECK(wish_id IS NOT NULL OR editorial_wish_id IS NOT NULL)
  );

CREATE TABLE IF NOT EXISTS wish_delivery_runs (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    run_key TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT,
    UNIQUE(city_id, run_key)
  );

CREATE TABLE IF NOT EXISTS telegram_updates (
    city_id TEXT NOT NULL REFERENCES cities(id),
    update_id BIGINT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(city_id, update_id)
  );

CREATE TABLE IF NOT EXISTS photo_submissions (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    task_id BIGINT NOT NULL REFERENCES advent_tasks(id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    telegram_file_id TEXT NOT NULL,
    telegram_file_unique_id TEXT,
    storage_path TEXT,
    mime_type TEXT,
    file_size BIGINT,
    width BIGINT NOT NULL,
    height BIGINT NOT NULL,
    caption TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, user_id, task_id, telegram_file_unique_id)
  );

CREATE TABLE IF NOT EXISTS collages (
    id BIGSERIAL PRIMARY KEY,
    city_id TEXT NOT NULL REFERENCES cities(id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    storage_path TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('pending','ready','failed')),
    error TEXT,
    sent_at TEXT,
    is_preview BIGINT NOT NULL DEFAULT 0 CHECK(is_preview IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(city_id, user_id, source_hash)
  );

CREATE TABLE IF NOT EXISTS collage_delivery_log (
  id BIGSERIAL PRIMARY KEY, collage_id BIGINT NOT NULL REFERENCES collages(id) ON DELETE CASCADE,
  city_id TEXT NOT NULL REFERENCES cities(id), user_id BIGINT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK(status IN ('sent','failed')), error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notifications (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    city_id TEXT NOT NULL REFERENCES cities(id),
    event_key TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    target TEXT NOT NULL,
    read_at TEXT,
    telegram_status TEXT NOT NULL DEFAULT 'pending' CHECK(telegram_status IN ('pending','sent','failed','skipped')),
    telegram_attempts BIGINT NOT NULL DEFAULT 0,
    telegram_last_attempt_at TEXT,
    telegram_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, city_id, event_key)
  );

-- Keep the latest SQLite schema shape, including columns added by historical migrations.
ALTER TABLE partners ADD COLUMN IF NOT EXISTS short_code TEXT;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE offers ADD COLUMN IF NOT EXISTS promo_code TEXT;
ALTER TABLE wish_delivery_log ADD COLUMN IF NOT EXISTS editorial_wish_id BIGINT REFERENCES editorial_wishes(id) ON DELETE CASCADE;
ALTER TABLE wish_delivery_log ADD COLUMN IF NOT EXISTS city_id TEXT REFERENCES cities(id);
ALTER TABLE wish_delivery_log ADD COLUMN IF NOT EXISTS attempt BIGINT NOT NULL DEFAULT 1;
ALTER TABLE photo_submissions ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE photo_submissions ADD COLUMN IF NOT EXISTS mime_type TEXT;
ALTER TABLE collages ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ready';
ALTER TABLE collages ADD COLUMN IF NOT EXISTS error TEXT;
ALTER TABLE collages ADD COLUMN IF NOT EXISTS sent_at TEXT;
ALTER TABLE collages ADD COLUMN IF NOT EXISTS is_preview BIGINT NOT NULL DEFAULT 0 CHECK (is_preview IN (0,1));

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
CREATE UNIQUE INDEX IF NOT EXISTS partners_city_telegram_id ON partners(city_id, telegram_id) WHERE telegram_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS partners_city_short_code ON partners(city_id, short_code) WHERE short_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_invitations_city_status ON partner_invitations(city_id, status);
CREATE INDEX IF NOT EXISTS partner_invitations_expires_at ON partner_invitations(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS coupons_redemption_code ON coupons(redemption_code) WHERE redemption_code IS NOT NULL;

INSERT INTO cities(id, name) VALUES ('rostov', 'Ростов-на-Дону'), ('krasnodar', 'Краснодар') ON CONFLICT (id) DO NOTHING;
