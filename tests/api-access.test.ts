import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { signedInitData } from './helpers/telegram.js';

const botToken = '60000:test-ro-token';
const adminId = 60001;
const partnerId = 60002;
const guestId = 60003;
const tempDir = mkdtempSync(join(tmpdir(), 'chokuda-api-test-'));
const databasePath = join(tempDir, 'legacy.sqlite');
let baseUrl = '';
let apiServer: import('node:http').Server;
let database: DatabaseSync;

before(async () => {
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE cities (id TEXT PRIMARY KEY, name TEXT NOT NULL, bot_username TEXT, mini_app_url TEXT);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT UNIQUE NOT NULL, first_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, principal_type TEXT NOT NULL, principal_id INTEGER NOT NULL, city_id TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE partners (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), name TEXT NOT NULL, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, telegram_id TEXT, is_superadmin INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'partner', active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE offers (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), door INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '', image_url TEXT, partner_id INTEGER REFERENCES partners(id), opens_at TEXT NOT NULL, expires_at TEXT, max_claims INTEGER, active INTEGER NOT NULL DEFAULT 1, UNIQUE(city_id,door));
    CREATE TABLE coupons (id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE NOT NULL, secret_hash TEXT UNIQUE NOT NULL, offer_id INTEGER NOT NULL REFERENCES offers(id), user_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'active', claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, redeemed_at TEXT, redeemed_by INTEGER REFERENCES partners(id));
    INSERT INTO cities(id,name) VALUES('rostov','Rostov'),('krasnodar','Krasnodar');
    INSERT INTO offers(city_id,door,title,description,opens_at) VALUES('rostov',1,'Legacy offer','Migrated successfully','2020-12-01T00:00:00.000Z');
  `);
  legacy.close();

  process.env.NODE_ENV = 'test';
  process.env.DATABASE_PATH = databasePath;
  process.env.API_PORT = '0';
  process.env.BOT_TOKEN_ROSTOV = botToken;
  process.env.BOT_TOKEN_KRASNODAR = '60000:test-krasnodar-token';
  process.env.SUPER_ADMIN_TELEGRAM_IDS = `${adminId}, ${adminId + 10}`;
  process.env.DISABLE_TELEGRAM_BOTS = '1';
  const appModule = await import('../server/index.js');
  apiServer = appModule.server;
  if (!apiServer.listening) await once(apiServer, 'listening');
  const address = apiServer.address();
  if (!address || typeof address === 'string') throw new Error('Test API did not bind to a TCP port');
  baseUrl = `http://127.0.0.1:${address.port}`;
  const dbModule = await import('../server/db.js');
  database = dbModule.db;
});

after(async () => {
  if (apiServer?.listening) await new Promise<void>((resolve, reject) => apiServer.close((error) => error ? reject(error) : resolve()));
  database?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function headers(userId: number, extra: Record<string, string> = {}) {
  return { 'X-Advent-City': 'rostov', 'X-Telegram-Init-Data': signedInitData(userId, botToken), ...extra };
}

async function request(path: string, userId: number, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, { ...init, headers: { ...headers(userId), ...(init.headers as Record<string, string> | undefined) } });
}

async function migrationAndStyleScenario() {
  const columns = database.prepare('PRAGMA table_info(offers)').all() as { name: string }[];
  assert.ok(columns.some((column) => column.name === 'box_type'));
  assert.ok(columns.some((column) => column.name === 'animation_type'));
  assert.ok(columns.some((column) => column.name === 'promo_code'));
  const legacyOffer = database.prepare('SELECT box_type, animation_type FROM offers WHERE door = 1').get() as { box_type: string; animation_type: string };
  assert.deepEqual({ ...legacyOffer }, { box_type: 'classic', animation_type: 'gift_lid' });

  const auth = await request('/api/auth/session', adminId);
  assert.equal(auth.status, 200);
  const adminSession = await auth.json() as { kind: string; access: { organizer: boolean; superadmin: boolean }; partner: { role: string; isSuperadmin: boolean } };
  assert.equal(adminSession.kind, 'partner');
  assert.equal(adminSession.partner.role, 'organizer');
  assert.equal(adminSession.partner.isSuperadmin, true);
  assert.equal(adminSession.access.organizer, true);
  assert.equal(adminSession.access.superadmin, true);

  const initialStaff = await request('/api/partner/staff', adminId);
  const initialAdmins = await initialStaff.json() as { telegram_id: string; isSuperadmin: boolean }[];
  assert.equal(initialStaff.status, 200);
  assert.equal(initialAdmins.length, 2);
  assert.ok(initialAdmins.every((member) => member.isSuperadmin));
  assert.deepEqual(new Set(initialAdmins.map((member) => member.telegram_id)), new Set([String(adminId), String(adminId + 10)]));

  const addStaff = await request('/api/partner/staff', adminId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Preview partner', telegramId: String(partnerId), role: 'partner' }) });
  assert.equal(addStaff.status, 201);
  const partnersResponse = await request('/api/partner/partners', adminId);
  const partners = await partnersResponse.json() as { id: number; name: string }[];
  assert.equal(partnersResponse.status, 200);
  assert.equal(partners.length, 1);

  const createOffer = await request('/api/partner/offers', adminId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ door: 2, title: 'Custom box', description: 'Cardboard animation', partnerId: partners[0].id, opensAt: '2020-12-02T00:00:00.000Z', boxType: 'red', animationType: 'cardboard_fold', promoCode: 'WINTER' }) });
  assert.equal(createOffer.status, 201);
  const offerId = Number((await createOffer.json() as { id: number }).id);
  let offerRows = await request('/api/partner/offers', adminId);
  let offers = await offerRows.json() as { id: number; box_type: string; animation_type: string }[];
  assert.deepEqual(offers.find((item) => item.id === offerId) && [offers.find((item) => item.id === offerId)!.box_type, offers.find((item) => item.id === offerId)!.animation_type], ['red', 'cardboard_fold']);

  const editOffer = await request(`/api/partner/offers/${offerId}`, adminId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ boxType: 'cardboard', animationType: 'festive_glow' }) });
  assert.equal(editOffer.status, 200);
  offerRows = await request('/api/partner/offers', adminId);
  offers = await offerRows.json() as { id: number; box_type: string; animation_type: string }[];
  assert.deepEqual([offers.find((item) => item.id === offerId)!.box_type, offers.find((item) => item.id === offerId)!.animation_type], ['cardboard', 'festive_glow']);

  const calendarResponse = await request('/api/calendar/rostov', adminId);
  const calendar = await calendarResponse.json() as { offers: { id: number; box_type: string; animation_type: string }[] };
  assert.deepEqual([calendar.offers.find((item) => item.id === offerId)!.box_type, calendar.offers.find((item) => item.id === offerId)!.animation_type], ['cardboard', 'festive_glow']);
}

async function authorizationScenario() {
  const partnerSession = await request('/api/auth/session', partnerId);
  const partnerAccount = await partnerSession.json() as { partner: { role: string } };
  assert.equal(partnerAccount.partner.role, 'partner');
  for (const [path, method, body] of [
    ['/api/partner/offers', 'POST', { door: 3 }],
    ['/api/partner/offers/1', 'PATCH', { title: 'Unauthorized' }],
    ['/api/partner/offers/reorder', 'POST', { items: [] }],
    ['/api/partner/staff', 'POST', { name: 'Escalation attempt', telegramId: '60004', role: 'organizer' }],
    ['/api/partner/partners', 'GET', undefined],
    ['/api/partner/analytics', 'GET', undefined],
    ['/api/partner/uploads', 'POST', { dataUrl: 'bad' }],
  ] as const) {
    const response = await request(path, partnerId, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    assert.equal(response.status, 403, `${method} ${path} must reject a regular partner`);
  }

  const ordinarySession = await request('/api/auth/session', guestId);
  assert.equal(ordinarySession.status, 200);
  const user = await ordinarySession.json() as { kind: string; access: { organizer: boolean } };
  assert.equal(user.kind, 'user');
  assert.equal(user.access.organizer, false);

  for (const [path, method, body] of [
    ['/api/partner/offers', 'POST', { door: 3 }],
    ['/api/partner/staff', 'POST', { name: 'Unprivileged', telegramId: '60004' }],
    ['/api/partner/partners', 'GET', undefined],
    ['/api/partner/analytics', 'GET', undefined],
    ['/api/partner/uploads', 'POST', { dataUrl: 'bad' }],
  ] as const) {
    const response = await request(path, guestId, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    assert.equal(response.status, 403, `${method} ${path} must reject an ordinary user`);
  }

  const forged = await fetch(`${baseUrl}/api/auth/session`, { headers: { 'X-Advent-City': 'rostov', 'X-Telegram-Init-Data': `user=%7B%22id%22%3A${adminId}%7D&auth_date=9999999999&hash=${'0'.repeat(64)}` } });
  assert.equal(forged.status, 401);

  const staleAdmin = await request('/api/auth/session', adminId);
  const staleCookie = staleAdmin.headers.get('set-cookie')?.split(';')[0];
  assert.ok(staleCookie);
  const switchedSession = await fetch(`${baseUrl}/api/auth/session`, { headers: { ...headers(guestId), Cookie: staleCookie } });
  assert.equal((await switchedSession.json() as { kind: string }).kind, 'user');
  const switchedApi = await fetch(`${baseUrl}/api/partner/staff`, { headers: { ...headers(guestId), Cookie: staleCookie } });
  assert.equal(switchedApi.status, 403);
}

async function couponScenario() {
  const offer = database.prepare('SELECT id, partner_id FROM offers WHERE door = 2').get() as { id: number; partner_id: number };
  const first = await request(`/api/offers/${offer.id}/claim`, guestId, { method: 'POST' });
  const firstCoupon = await first.json() as { id: string; qr: string };
  assert.equal(first.status, 201);
  const second = await request(`/api/offers/${offer.id}/claim`, guestId, { method: 'POST' });
  const secondCoupon = await second.json() as { id: string; qr: string };
  assert.equal(secondCoupon.id, firstCoupon.id);

  const partnerSession = await request('/api/auth/session', partnerId);
  assert.equal((await partnerSession.json() as { partner: { role: string } }).partner.role, 'partner');
  const inspect = await request('/api/partner/coupons/inspect', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: firstCoupon.id }) });
  assert.equal((await inspect.json() as { valid: boolean }).valid, true);
  const redeem = await request('/api/partner/coupons/redeem', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: firstCoupon.id }) });
  assert.equal(redeem.status, 200);
  const repeatRedeem = await request('/api/partner/coupons/redeem', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: firstCoupon.id }) });
  assert.equal(repeatRedeem.status, 409);
}

test('API migration, admin authorization, offer styles and one-time coupon lifecycle', async () => {
  await migrationAndStyleScenario();
  await authorizationScenario();
  await couponScenario();
});
