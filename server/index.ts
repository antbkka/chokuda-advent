import 'dotenv/config';
import express from 'express';
import type { SQLInputValue } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import QRCode from 'qrcode';
import { createSession, db, hashSessionToken } from './db.js';
import { validateTelegramInitData } from './telegram-auth.js';
import { parseSuperAdminTelegramIds } from './admin-config.js';
import { DEFAULT_ANIMATION, DEFAULT_BOX_TYPE, isBoxType, isOpeningAnimation } from './advent-style.js';
import './bots.js';

const app = express();
app.use(express.json({ limit: '3mb' }));
const port = Number(process.env.API_PORT ?? 3001);
const cookieName = 'advent_session';
const adminIdConfig = parseSuperAdminTelegramIds(process.env.SUPER_ADMIN_TELEGRAM_IDS);
if (adminIdConfig.invalidCount) console.warn(`SUPER_ADMIN_TELEGRAM_IDS contains ${adminIdConfig.invalidCount} invalid item(s); no ID values were logged.`);
if (adminIdConfig.duplicateCount) console.warn(`SUPER_ADMIN_TELEGRAM_IDS contains ${adminIdConfig.duplicateCount} duplicate item(s).`);
if (adminIdConfig.excessCount) console.warn(`Only four unique superadmin Telegram IDs are supported; ${adminIdConfig.excessCount} extra item(s) were ignored.`);
if (!process.env.BOT_TOKEN_ROSTOV) console.warn('Telegram authentication is unavailable for Rostov: BOT_TOKEN_ROSTOV is not configured.');
if (!process.env.BOT_TOKEN_KRASNODAR) console.warn('Telegram authentication is unavailable for Krasnodar: BOT_TOKEN_KRASNODAR is not configured.');

type City = { id: string; name: string };
type Partner = { id: number; city_id: string; name: string; username: string; role: string; telegram_id?: string | null; is_superadmin?: number; active?: number };
type Offer = { id: number; city_id: string; door: number; title: string; description: string; terms: string; image_url: string | null; partner_id: number | null; opens_at: string; expires_at: string | null; max_claims: number | null; active: number; box_type?: string; animation_type?: string };
type Session = { principal_type: 'user' | 'partner'; principal_id: number; city_id: string; expires_at: string };

app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'tg-mini-app-advent-api' }));
app.get('/api/public/city/:cityId', (req, res) => {
  const city = db.prepare('SELECT id, name, bot_username FROM cities WHERE id = ?').get(req.params.cityId) as { id: string; name: string; bot_username: string | null } | undefined;
  if (!city) return res.status(404).json({ error: 'Город не найден.' });
  res.json({ id: city.id, name: city.name, botUsername: city.bot_username, contactUrl: city.bot_username ? `https://t.me/${city.bot_username}` : null });
});

app.post('/api/partner/uploads', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Только организатор может загружать изображения.' });
  const { dataUrl } = req.body as { dataUrl?: string };
  const match = typeof dataUrl === 'string' ? /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) : null;
  if (!match) return res.status(400).json({ error: 'Поддерживаются изображения PNG, JPEG и WebP.' });
  const data = Buffer.from(match[2], 'base64');
  if (!data.length || data.length > 2 * 1024 * 1024) return res.status(413).json({ error: 'Размер изображения должен быть не больше 2 МБ.' });
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const name = `${partner.city_id}-${randomBytes(12).toString('hex')}.${ext}`;
  const directory = resolve(process.env.UPLOADS_PATH ?? './data/uploads');
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, name), data, { flag: 'wx' });
  res.status(201).json({ url: `/uploads/${name}` });
});

function cookieToken(req: express.Request, cityId: string) {
  const prefix = `${cookieName}_${cityId}=`;
  const item = (req.header('cookie') ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return item?.slice(prefix.length);
}

function findSession(req: express.Request) {
  const cityId = req.header('x-advent-city');
  if (!cityId || !cityExists(cityId)) return undefined;
  const token = cookieToken(req, cityId);
  if (!token) return undefined;
  return db.prepare('SELECT principal_type, principal_id, city_id, expires_at FROM sessions WHERE token_hash = ? AND city_id = ? AND expires_at > ?')
    .get(hashSessionToken(token), cityId, new Date().toISOString()) as Session | undefined;
}

function setSessionCookie(res: express.Response, token: string, cityId: string) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${cookieName}_${cityId}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}${secure}`);
}

function clearSessionCookie(res: express.Response, cityId: string) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${cookieName}_${cityId}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function cityExists(cityId: string): City | undefined {
  return db.prepare('SELECT id, name FROM cities WHERE id = ?').get(cityId) as City | undefined;
}

function configuredSuperAdmins() {
  return adminIdConfig.ids;
}

// Revoke top-level privileges and their sessions when a Telegram ID is removed from .env.
if (adminIdConfig.invalidCount === 0 && adminIdConfig.excessCount === 0) {
  for (const stale of db.prepare('SELECT id FROM partners WHERE is_superadmin = 1 AND telegram_id IS NOT NULL').all() as { id: number }[]) {
    const item = db.prepare('SELECT telegram_id FROM partners WHERE id = ?').get(stale.id) as { telegram_id: string } | undefined;
    if (item && !configuredSuperAdmins().has(item.telegram_id)) {
      db.prepare('UPDATE partners SET active = 0, role = \'partner\', is_superadmin = 0 WHERE id = ?').run(stale.id);
      db.prepare("DELETE FROM sessions WHERE principal_type = 'partner' AND principal_id = ?").run(stale.id);
    }
  }
}

// Make every configured superadmin visible in each city's team list before their first Mini App login.
const provisionSuperAdmin = db.prepare(`INSERT INTO partners(city_id, name, username, password_hash, telegram_id, is_superadmin, role, active)
  VALUES (?, 'Главный администратор', ?, 'telegram-only', ?, 1, 'organizer', 1)`);
for (const city of db.prepare('SELECT id FROM cities').all() as { id: string }[]) {
  for (const telegramId of configuredSuperAdmins()) {
    const existing = db.prepare('SELECT id FROM partners WHERE city_id = ? AND telegram_id = ?').get(city.id, telegramId) as { id: number } | undefined;
    if (existing) db.prepare("UPDATE partners SET role = 'organizer', is_superadmin = 1, active = 1 WHERE id = ?").run(existing.id);
    else provisionSuperAdmin.run(city.id, `tg_${city.id}_${telegramId}`, telegramId);
  }
}

function resolveTelegramPartner(req: express.Request, res: express.Response, cityId: string) {
  const telegramUser = validateTelegramInitData(req);
  if (!telegramUser) return undefined;
  const telegramId = String(telegramUser.id);
  const isSuperadmin = configuredSuperAdmins().has(telegramId);
  let partner = db.prepare('SELECT id, city_id, name, username, role, telegram_id, is_superadmin, active FROM partners WHERE city_id = ? AND telegram_id = ?')
    .get(cityId, telegramId) as Partner | undefined;
  if (isSuperadmin) {
    if (partner) db.prepare("UPDATE partners SET role = 'organizer', is_superadmin = 1, active = 1, name = ? WHERE id = ?").run(`${telegramUser.first_name || 'Главный администратор'}`, partner.id);
    else {
      const username = `tg_${cityId}_${telegramId}`;
      const created = db.prepare("INSERT INTO partners(city_id,name,username,password_hash,telegram_id,is_superadmin,role) VALUES(?,?,?,'telegram-only',?,1,'organizer') RETURNING id")
        .get(cityId, telegramUser.first_name || 'Главный администратор', username, telegramId) as { id: number };
      partner = { id: created.id, city_id: cityId, name: telegramUser.first_name || 'Главный администратор', username, role: 'organizer', telegram_id: telegramId, is_superadmin: 1, active: 1 };
    }
    if (partner) { partner.is_superadmin = 1; partner.role = 'organizer'; partner.active = 1; }
  }
  if (!partner || !partner.active) return undefined;
  const currentSession = findSession(req);
  if (currentSession?.principal_type !== 'partner' || currentSession.principal_id !== partner.id || currentSession.city_id !== cityId) {
    const session = createSession('partner', partner.id, cityId);
    setSessionCookie(res, session.token, cityId);
  }
  return partner;
}

function resolveTelegramUser(req: express.Request, res: express.Response, cityId: string) {
  const telegramUser = validateTelegramInitData(req);
  if (!telegramUser || !cityExists(cityId)) return undefined;
  const telegramId = `${cityId}:${telegramUser.id}`;
  const user = db.prepare('INSERT INTO users(telegram_id, first_name) VALUES (?, ?) ON CONFLICT(telegram_id) DO UPDATE SET first_name = excluded.first_name RETURNING id, first_name')
    .get(telegramId, telegramUser.first_name) as { id: number; first_name: string };
  const current = findSession(req);
  if (current?.principal_type !== 'user' || current.principal_id !== user.id || current.city_id !== cityId) {
    const session = createSession('user', user.id, cityId);
    setSessionCookie(res, session.token, cityId);
  }
  return user;
}

function requireUser(req: express.Request, res: express.Response, next: express.NextFunction) {
  const initData = req.header('x-telegram-init-data');
  const cityId = req.header('x-advent-city');
  if (initData) {
    if (!cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Не удалось определить город.' });
    const user = resolveTelegramUser(req, res, cityId);
    if (!user) return res.status(401).json({ error: 'Не удалось проверить данные Telegram. Откройте Mini App из бота.' });
    res.locals.user = { id: user.id };
    return next();
  }
  const session = findSession(req);
  if (session?.principal_type === 'user' && session.city_id === req.header('x-advent-city')) {
    const user = db.prepare('SELECT id, telegram_id FROM users WHERE id = ?').get(session.principal_id) as { id: number; telegram_id: string } | undefined;
    if (user) { res.locals.user = user; return next(); }
  }
  return res.status(401).json({ error: 'Откройте приложение из Telegram.' });
}

function requirePartner(req: express.Request, res: express.Response, next: express.NextFunction) {
  const cityId = req.header('x-advent-city');
  const initData = req.header('x-telegram-init-data');
  if (initData) {
    if (!cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Не удалось определить город.' });
    const telegramPartner = resolveTelegramPartner(req, res, cityId);
    if (!telegramPartner) return res.status(403).json({ error: 'У этого Telegram-аккаунта нет доступа к кабинету.' });
    res.locals.partner = telegramPartner;
    return next();
  }
  let session = findSession(req);
  if (session?.principal_type !== 'partner' && cityId && cityExists(cityId)) {
    const telegramPartner = resolveTelegramPartner(req, res, cityId);
    if (telegramPartner) { res.locals.partner = telegramPartner; return next(); }
  }
  if (session?.principal_type !== 'partner' || session.city_id !== cityId) return res.status(401).json({ error: 'Откройте кабинет из Telegram или войдите в кабинет этого города.' });
  const partner = db.prepare('SELECT id, city_id, name, username, role, telegram_id, is_superadmin FROM partners WHERE id = ? AND active = 1').get(session.principal_id) as Partner | undefined;
  if (!partner) return res.status(401).json({ error: 'Доступ отключён.' });
  res.locals.partner = partner;
  next();
}

function requireOrganizer(_req: express.Request, res: express.Response, next: express.NextFunction) {
  const partner = res.locals.partner as Partner | undefined;
  if (partner?.role !== 'organizer') return res.status(403).json({ error: 'Недостаточно прав для управления календарём.' });
  return next();
}

app.get('/api/auth/session', (req, res) => {
  const cityId = req.header('x-advent-city');
  if (cityId && cityExists(cityId)) {
    const initData = req.header('x-telegram-init-data');
    if (initData) {
      const telegramUser = validateTelegramInitData(req);
      if (!telegramUser) return res.status(401).json({ error: 'Не удалось проверить данные Telegram. Откройте Mini App из бота.' });
      const telegramPartner = resolveTelegramPartner(req, res, cityId);
      if (telegramPartner) return res.json({ authenticated: true, kind: 'partner', cityId, access: { calendar: true, partner: true, organizer: telegramPartner.role === 'organizer', superadmin: Boolean(telegramPartner.is_superadmin) }, partner: { id: telegramPartner.id, cityId, name: telegramPartner.name, role: telegramPartner.role, isSuperadmin: Boolean(telegramPartner.is_superadmin) } });
      const user = resolveTelegramUser(req, res, cityId)!;
      return res.json({ authenticated: true, kind: 'user', cityId, access: { calendar: true, partner: false, organizer: false, superadmin: false }, user: { id: user.id, name: user.first_name } });
    }
  }
  const session = findSession(req);
  if (!session) return res.json({ authenticated: false });
  if (session.principal_type === 'user') {
    const user = db.prepare('SELECT id, first_name FROM users WHERE id = ?').get(session.principal_id) as { id: number; first_name: string } | undefined;
    if (user) return res.json({ authenticated: true, kind: 'user', cityId: session.city_id, access: { calendar: true, partner: false, organizer: false, superadmin: false }, user: { id: user.id, name: user.first_name } });
  } else {
    const partner = db.prepare('SELECT id, city_id, name, role, is_superadmin FROM partners WHERE id = ? AND active = 1').get(session.principal_id) as { id: number; city_id: string; name: string; role: string; is_superadmin: number } | undefined;
    if (partner && partner.city_id === session.city_id) return res.json({ authenticated: true, kind: 'partner', cityId: session.city_id, access: { calendar: true, partner: true, organizer: partner.role === 'organizer', superadmin: Boolean(partner.is_superadmin) }, partner: { id: partner.id, cityId: partner.city_id, name: partner.name, role: partner.role, isSuperadmin: Boolean(partner.is_superadmin) } });
  }
  return res.json({ authenticated: false });
});

app.post('/api/auth/logout', (req, res) => {
  const cityId = req.header('x-advent-city');
  const token = cityId ? cookieToken(req, cityId) : undefined;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
  if (cityId && cityExists(cityId)) clearSessionCookie(res, cityId);
  res.json({ authenticated: false });
});

app.get('/api/calendar/:cityId', requireUser, (req, res) => {
  const city = cityExists(req.params.cityId);
  if (!city) return res.status(404).json({ error: 'Город не найден.' });
  if (city.id !== req.header('x-advent-city')) return res.status(403).json({ error: 'Откройте календарь своего города.' });
  const userId = res.locals.user.id as number;
  const offers = db.prepare(`SELECT o.id, o.door, o.title, o.description, o.terms, o.image_url, o.box_type, o.animation_type,
      o.opens_at, o.expires_at, c.public_id, c.status AS coupon_status
    FROM offers o LEFT JOIN coupons c ON c.offer_id = o.id AND c.user_id = ?
    WHERE o.city_id = ? AND (o.active = 1 OR c.id IS NOT NULL) ORDER BY o.door`).all(userId, city.id) as (Offer & { public_id?: string; coupon_status?: string })[];
  res.json({ city, doors: Math.min(24, Number(process.env.CALENDAR_DOORS ?? 24)), offers: offers.filter((offer) => offer.door <= 24).map((offer) => ({
    ...offer,
    expired: Boolean(offer.expires_at && Date.now() > Date.parse(offer.expires_at)),
    available: Date.now() >= Date.parse(offer.opens_at) && (!offer.expires_at || Date.now() <= Date.parse(offer.expires_at)),
    coupon: offer.public_id ? { id: offer.public_id, status: offer.coupon_status } : null,
  })) });
});

app.post('/api/offers/:offerId/claim', requireUser, async (req, res) => {
  const userId = res.locals.user.id as number;
  const offer = db.prepare('SELECT * FROM offers WHERE id = ? AND active = 1').get(Number(req.params.offerId)) as Offer | undefined;
  if (!offer || offer.city_id !== req.header('x-advent-city')) return res.status(404).json({ error: 'Предложение не найдено.' });
  if (Date.now() < Date.parse(offer.opens_at)) return res.status(403).json({ error: 'Это окошко ещё закрыто.' });
  if (offer.expires_at && Date.now() > Date.parse(offer.expires_at)) return res.status(410).json({ error: 'Срок действия предложения закончился.' });

  const publicId = randomBytes(10).toString('hex');
  try {
    db.exec('BEGIN IMMEDIATE');
    const existing = db.prepare('SELECT public_id FROM coupons WHERE offer_id = ? AND user_id = ?').get(offer.id, userId) as { public_id: string } | undefined;
    let id = existing?.public_id;
    if (!id && offer.max_claims !== null) {
      const count = (db.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ?').get(offer.id) as { count: number }).count;
      if (count >= offer.max_claims) throw new Error('LIMIT_REACHED');
    }
    if (!id) {
      db.prepare('INSERT INTO coupons(public_id, secret_hash, offer_id, user_id) VALUES (?, ?, ?, ?)')
        .run(publicId, createHash('sha256').update(publicId).digest('hex'), offer.id, userId);
      id = publicId;
    }
    db.exec('COMMIT');
    const qr = await QRCode.toDataURL(id);
    res.status(201).json({ id, qr });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no open transaction */ }
    if (error instanceof Error && error.message === 'LIMIT_REACHED') return res.status(409).json({ error: 'Предложение уже закончилось.' });
    throw error;
  }
});

app.get('/api/coupons/:publicId/qr', requireUser, async (req, res) => {
  const row = db.prepare(`SELECT c.public_id, c.status FROM coupons c JOIN users u ON u.id = c.user_id JOIN offers o ON o.id = c.offer_id
    WHERE c.public_id = ? AND u.id = ? AND o.city_id = ?`)
    .get(req.params.publicId, res.locals.user.id, req.header('x-advent-city') ?? '') as { public_id: string; status: string } | undefined;
  if (!row) return res.status(404).json({ error: 'Купон не найден.' });
  const qr = await QRCode.toDataURL(row.public_id);
  res.json({ qr, status: row.status });
});

app.post('/api/partner/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) return res.status(401).json({ error: 'Введите логин и пароль.' });
  const cityId = req.header('x-advent-city');
  if (!cityId || req.body?.cityId !== cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Откройте кабинет своего города.' });
  const partner = db.prepare('SELECT * FROM partners WHERE username = ? AND active = 1').get(username) as (Partner & { password_hash: string }) | undefined;
  if (!partner || partner.city_id !== cityId) return res.status(401).json({ error: 'Неверный логин или пароль для этого города.' });
  const [salt, storedHex] = partner.password_hash.split(':');
  const actual = scryptSync(password, salt, 64); const expected = Buffer.from(storedHex, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.status(401).json({ error: 'Неверный логин или пароль.' });
  const session = createSession('partner', partner.id, cityId);
  setSessionCookie(res, session.token, cityId);
  res.json({ partner: { id: partner.id, cityId: partner.city_id, name: partner.name, role: partner.role } });
});

app.post('/api/partner/coupons/inspect', requirePartner, (req, res) => {
  const code = String(req.body?.code ?? '').trim();
  const partner = res.locals.partner as Partner;
  const row = db.prepare(`SELECT c.public_id, c.status, o.title, o.terms, o.expires_at, p.name AS partner_name
    FROM coupons c JOIN offers o ON o.id = c.offer_id LEFT JOIN partners p ON p.id = o.partner_id
    WHERE c.public_id = ? AND o.city_id = ? AND (o.partner_id = ? OR ? = 'organizer')`)
    .get(code, partner.city_id, partner.id, partner.role) as { public_id: string; status: string; title: string; terms: string; expires_at: string | null; partner_name: string | null } | undefined;
  if (!row) return res.status(404).json({ valid: false, error: 'Код не найден для вашей организации.' });
  const expired = row.expires_at && Date.now() > Date.parse(row.expires_at);
  res.json({ valid: row.status === 'active' && !expired, status: expired ? 'expired' : row.status, offer: { title: row.title, terms: row.terms, partner: row.partner_name } });
});

app.post('/api/partner/coupons/redeem', requirePartner, (req, res) => {
  const code = String(req.body?.code ?? '').trim();
  const partner = res.locals.partner as Partner;
  // A conditional write makes the redemption atomic: only one simultaneous request can win.
  const result = db.prepare(`UPDATE coupons SET status = 'redeemed', redeemed_at = CURRENT_TIMESTAMP, redeemed_by = ?
    WHERE public_id = ? AND status = 'active' AND offer_id IN
      (SELECT id FROM offers WHERE city_id = ? AND (partner_id = ? OR ? = 'organizer')
        AND (expires_at IS NULL OR julianday(expires_at) >= julianday('now')))`)
    .run(partner.id, code, partner.city_id, partner.id, partner.role);
  if (result.changes !== 1) return res.status(409).json({ redeemed: false, error: 'Код уже использован или недействителен.' });
  res.json({ redeemed: true });
});

app.get('/api/partner/offers', requirePartner, (req, res) => {
  const partner = res.locals.partner as Partner;
  const offers = db.prepare(`SELECT o.id, o.door, o.title, o.description, o.terms, o.image_url, o.box_type, o.animation_type,
    o.opens_at, o.expires_at, o.max_claims, o.partner_id, o.promo_code, o.active,
    COUNT(c.id) AS issued, SUM(CASE WHEN c.status = 'redeemed' THEN 1 ELSE 0 END) AS redeemed
    FROM offers o LEFT JOIN coupons c ON c.offer_id = o.id WHERE o.city_id = ?
    AND (? = 'organizer' OR o.partner_id = ?) GROUP BY o.id ORDER BY o.door`)
    .all(partner.city_id, partner.role, partner.id);
  res.json(offers);
});

app.get('/api/partner/analytics', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  if (organizer.role !== 'organizer') return res.status(403).json({ error: 'Статистика доступна организатору.' });
  const activity = db.prepare(`SELECT c.id, u.first_name AS name, o.door, o.title, c.claimed_at, c.status
    FROM coupons c JOIN users u ON u.id = c.user_id JOIN offers o ON o.id = c.offer_id
    WHERE o.city_id = ? ORDER BY c.claimed_at DESC LIMIT 10`).all(organizer.city_id);
  const daily = db.prepare(`SELECT date(c.claimed_at) AS date, COUNT(*) AS count FROM coupons c JOIN offers o ON o.id = c.offer_id
    WHERE o.city_id = ? AND date(c.claimed_at) >= date('now', '-6 days') GROUP BY date(c.claimed_at) ORDER BY date(c.claimed_at)`).all(organizer.city_id);
  res.json({ activity, daily });
});

app.post('/api/partner/offers/reorder', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  if (organizer.role !== 'organizer') return res.status(403).json({ error: 'Только организатор может менять порядок дней.' });
  const items = req.body?.items as { id: number; door: number }[] | undefined;
  if (!Array.isArray(items) || items.length > 24 || items.some((item) => !Number.isInteger(item.id) || !Number.isInteger(item.door) || item.door < 1 || item.door > 24) || new Set(items.map((item) => item.door)).size !== items.length || new Set(items.map((item) => item.id)).size !== items.length)
    return res.status(400).json({ error: 'Порядок дней задан некорректно.' });
  const currentIds = db.prepare('SELECT id FROM offers WHERE city_id = ?').all(organizer.city_id) as { id: number }[];
  if (currentIds.length !== items.length || currentIds.some((row) => !items.some((item) => item.id === row.id))) return res.status(400).json({ error: 'Передан неполный список предложений.' });
  try {
    db.exec('BEGIN IMMEDIATE');
    const move = db.prepare('UPDATE offers SET door = ? WHERE id = ? AND city_id = ?');
    items.forEach((item, index) => move.run(-1 - index, item.id, organizer.city_id));
    items.forEach((item) => move.run(item.door, item.id, organizer.city_id));
    db.exec('COMMIT');
    res.json({ reordered: true });
  } catch (error) { try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ } throw error; }
});

app.get('/api/partner/partners', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Нет доступа к списку партнёров.' });
  res.json(db.prepare("SELECT id, name FROM partners WHERE city_id = ? AND active = 1 AND role = 'partner' ORDER BY name").all(partner.city_id));
});

app.get('/api/partner/staff', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const where = admin.is_superadmin ? '' : " AND role = 'partner' AND is_superadmin = 0";
  const staff = db.prepare(`SELECT id, name, telegram_id, role, is_superadmin FROM partners WHERE city_id = ? AND active = 1${where} ORDER BY is_superadmin DESC, role, name`).all(admin.city_id) as { id: number; name: string; telegram_id: string | null; role: string; is_superadmin: number }[];
  res.json(staff.map((item) => ({ ...item, isSuperadmin: Boolean(item.is_superadmin) })));
});

app.post('/api/partner/staff', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const { name, telegramId, role = 'partner' } = req.body as { name?: string; telegramId?: string; role?: string };
  const normalizedId = String(telegramId ?? '').trim();
  if (!name?.trim() || !/^\d{5,15}$/.test(normalizedId)) return res.status(400).json({ error: 'Укажите имя и Telegram ID (5–15 цифр). Узнать ID можно командой /id у городского бота.' });
  if (!['partner', 'organizer'].includes(role)) return res.status(400).json({ error: 'Выберите роль партнёра или младшего администратора.' });
  if (role === 'organizer' && !admin.is_superadmin) return res.status(403).json({ error: 'Назначать младших администраторов может только главный администратор.' });
  const existing = db.prepare('SELECT id, active FROM partners WHERE city_id = ? AND telegram_id = ?').get(admin.city_id, normalizedId) as { id: number; active: number } | undefined;
  if (existing?.active) return res.status(409).json({ error: 'Этот Telegram ID уже добавлен в городе.' });
  const username = `tg_${admin.city_id}_${normalizedId}`;
  if (existing) {
    db.prepare('UPDATE partners SET name = ?, role = ?, active = 1, is_superadmin = 0 WHERE id = ?').run(name.trim(), role, existing.id);
    return res.status(200).json({ id: existing.id, name: name.trim(), telegramId: normalizedId, role });
  }
  const result = db.prepare("INSERT INTO partners(city_id,name,username,password_hash,telegram_id,role) VALUES(?,?,?,'telegram-only',?,?) RETURNING id")
    .get(admin.city_id, name.trim(), username, normalizedId, role) as { id: number };
  res.status(201).json({ id: result.id, name: name.trim(), telegramId: normalizedId, role });
});

app.delete('/api/partner/staff/:staffId', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const staff = db.prepare('SELECT id, city_id, role, is_superadmin FROM partners WHERE id = ? AND city_id = ? AND active = 1').get(Number(req.params.staffId), admin.city_id) as { id: number; city_id: string; role: string; is_superadmin: number } | undefined;
  if (!staff) return res.status(404).json({ error: 'Сотрудник не найден.' });
  if (staff.is_superadmin) return res.status(403).json({ error: 'Главные администраторы настраиваются только в конфигурации сервера.' });
  if (staff.role === 'organizer' && !admin.is_superadmin) return res.status(403).json({ error: 'Удалять младших администраторов может только главный администратор.' });
  db.prepare('UPDATE partners SET active = 0 WHERE id = ?').run(staff.id);
  db.prepare('UPDATE offers SET active = 0 WHERE partner_id = ? AND city_id = ?').run(staff.id, admin.city_id);
  db.prepare("DELETE FROM sessions WHERE principal_type = 'partner' AND principal_id = ? AND city_id = ?").run(staff.id, admin.city_id);
  res.json({ removed: true });
});

app.post('/api/partner/partners', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  if (organizer.role !== 'organizer') return res.status(403).json({ error: 'Добавлять сотрудников может только организатор.' });
  const { name, username, password } = req.body as { name?: string; username?: string; password?: string };
  if (!name?.trim() || !/^[a-zA-Z0-9_-]{3,40}$/.test(username ?? '') || (password?.length ?? 0) < 8)
    return res.status(400).json({ error: 'Укажите имя, логин из 3–40 букв или цифр и пароль длиной не менее 8 символов.' });
  const partnerName = name.trim(); const accountUsername = username as string; const accountPassword = password as string;
  const salt = randomBytes(16).toString('hex');
  const passwordHash = `${salt}:${scryptSync(accountPassword, salt, 64).toString('hex')}`;
  try {
    const result = db.prepare("INSERT INTO partners(city_id, name, username, password_hash, role) VALUES (?, ?, ?, ?, 'partner')")
      .run(organizer.city_id, partnerName, accountUsername, passwordHash);
    res.status(201).json({ id: result.lastInsertRowid, name: partnerName, username: accountUsername });
  } catch {
    res.status(409).json({ error: 'Такой логин уже используется.' });
  }
});

app.post('/api/partner/offers', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Управлять календарём может только организатор.' });
  const { door, title, description, terms = '', opensAt, expiresAt = null, imageUrl = null, partnerId = null, maxClaims = null, promoCode = null, active = true, boxType = DEFAULT_BOX_TYPE, animationType = DEFAULT_ANIMATION } = req.body as {
    door?: number; title?: string; description?: string; terms?: string; opensAt?: string;
    expiresAt?: string | null; imageUrl?: string | null; partnerId?: number | null; maxClaims?: number | null; promoCode?: string | null; active?: boolean; boxType?: string; animationType?: string;
  };
  if (!Number.isInteger(door) || Number(door) < 1 || Number(door) > Math.min(24, Number(process.env.CALENDAR_DOORS ?? 24)) || !title?.trim() || !description?.trim() || !opensAt || Number.isNaN(Date.parse(opensAt)))
    return res.status(400).json({ error: 'Укажите номер окошка, название, описание и корректную дату открытия.' });
  if (!partnerId || !db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND role = 'partner'").get(partnerId, partner.city_id))
    return res.status(400).json({ error: 'Партнёр должен относиться к этому городу.' });
  if (maxClaims !== null && (!Number.isInteger(maxClaims) || maxClaims < 1)) return res.status(400).json({ error: 'Лимит должен быть целым числом больше нуля.' });
  if (!isBoxType(boxType) || !isOpeningAnimation(animationType)) return res.status(400).json({ error: 'Выберите доступный дизайн коробки и тип анимации.' });
  try {
    const result = db.prepare(`INSERT INTO offers(city_id, door, title, description, terms, image_url, partner_id, opens_at, expires_at, max_claims, promo_code, active, box_type, animation_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(partner.city_id, Number(door), title.trim(), description.trim(), terms, imageUrl, Number(partnerId), opensAt, expiresAt, maxClaims, promoCode?.trim() || null, active ? 1 : 0, boxType, animationType);
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (cause) {
    return res.status(409).json({ error: 'Для этого окошка уже заведено предложение.' });
  }
});

app.patch('/api/partner/offers/:offerId', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Управлять календарём может только организатор.' });
  const offer = db.prepare('SELECT id FROM offers WHERE id = ? AND city_id = ?').get(Number(req.params.offerId), partner.city_id);
  if (!offer) return res.status(404).json({ error: 'Предложение не найдено.' });
  if ('partnerId' in req.body && req.body.partnerId !== null && !db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND role = 'partner'").get(Number(req.body.partnerId), partner.city_id))
    return res.status(400).json({ error: 'Партнёр должен относиться к этому городу.' });
  if ('opensAt' in req.body && Number.isNaN(Date.parse(req.body.opensAt))) return res.status(400).json({ error: 'Проверьте дату открытия.' });
  if ('door' in req.body && (!Number.isInteger(req.body.door) || req.body.door < 1 || req.body.door > 24)) return res.status(400).json({ error: 'Номер дня должен быть от 1 до 24.' });
  if ('door' in req.body && db.prepare('SELECT id FROM offers WHERE city_id = ? AND door = ? AND id <> ?').get(partner.city_id, req.body.door, offer.id)) return res.status(409).json({ error: 'Этот день уже занят. Перетащите дни в нужном порядке.' });
  if ('boxType' in req.body && !isBoxType(req.body.boxType)) return res.status(400).json({ error: 'Выберите доступный дизайн коробки.' });
  if ('animationType' in req.body && !isOpeningAnimation(req.body.animationType)) return res.status(400).json({ error: 'Выберите доступный тип анимации.' });
  if ('expiresAt' in req.body && req.body.expiresAt !== null && Number.isNaN(Date.parse(req.body.expiresAt))) return res.status(400).json({ error: 'Проверьте срок действия.' });
  if ('maxClaims' in req.body && req.body.maxClaims !== null && (!Number.isInteger(req.body.maxClaims) || req.body.maxClaims < 1)) return res.status(400).json({ error: 'Лимит должен быть целым числом больше нуля.' });
  const fields: Record<string, string> = { title: 'title', description: 'description', terms: 'terms', door: 'door', opensAt: 'opens_at', expiresAt: 'expires_at', imageUrl: 'image_url', partnerId: 'partner_id', maxClaims: 'max_claims', promoCode: 'promo_code', boxType: 'box_type', animationType: 'animation_type' };
  const updates: string[] = []; const values: SQLInputValue[] = [];
  for (const [key, column] of Object.entries(fields)) if (key in req.body) { updates.push(`${column} = ?`); values.push((req.body[key] ?? null) as SQLInputValue); }
  if ('active' in req.body) { updates.push('active = ?'); values.push(req.body.active ? 1 : 0); }
  if (!updates.length) return res.status(400).json({ error: 'Нет изменений.' });
  values.push(Number(req.params.offerId));
  db.prepare(`UPDATE offers SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  res.json({ updated: true });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
const webDist = resolve(process.env.WEB_DIST_PATH ?? './dist');
app.use('/uploads', express.static(resolve(process.env.UPLOADS_PATH ?? './data/uploads'), { fallthrough: false, maxAge: '7d', immutable: true }));
app.use(express.static(webDist));
app.get('*', (_req, res) => res.sendFile(resolve(webDist, 'index.html')));

const host = process.env.API_HOST ?? '127.0.0.1';
export const server = app.listen(port, host, () => console.info(`Advent API listening on http://${host}:${port}`));
