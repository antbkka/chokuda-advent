import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { signedInitData } from './helpers/telegram.js';

const botToken = '60000:test-ro-token';
const krasnodarBotToken = '60000:test-krasnodar-token';
const adminId = 60001;
const partnerId = 60002;
const guestId = 60003;
const claimFailureUserId = 60008;
const shutdownTestBotId = 60009;
const krasUserId = 60004;
const krasPartnerId = 60005;
const rostovOrganizerId = 60006;
const krasOrganizerId = 60007;
const tempDir = mkdtempSync(join(tmpdir(), 'chokuda-api-test-'));
const databasePath = join(tempDir, 'legacy.sqlite');
let baseUrl = '';
let apiServer: import('node:http').Server;
let database: DatabaseSync;
let shutdownCompleted = false;
let redeemPartnerInvitation: (input: { cityId: string; token: string; telegramId: string; firstName: string }) => { ok: boolean; reason?: string; partnerId?: number; role?: string };

before(async () => {
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE cities (id TEXT PRIMARY KEY, name TEXT NOT NULL, bot_username TEXT, mini_app_url TEXT);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT UNIQUE NOT NULL, first_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, principal_type TEXT NOT NULL, principal_id INTEGER NOT NULL, city_id TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE partners (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), name TEXT NOT NULL, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, telegram_id TEXT, is_superadmin INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'partner', active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE offers (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), door INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '', image_url TEXT, partner_id INTEGER REFERENCES partners(id), opens_at TEXT NOT NULL, expires_at TEXT, max_claims INTEGER, active INTEGER NOT NULL DEFAULT 1, notify_on_open INTEGER NOT NULL DEFAULT 0, promo_code TEXT, box_type TEXT NOT NULL DEFAULT 'classic' CHECK(box_type IN ('classic','red','green','gold','cardboard')), animation_type TEXT NOT NULL DEFAULT 'gift_lid' CHECK(animation_type IN ('gift_lid','cardboard_fold','lid_lift','festive_glow')), UNIQUE(city_id,door));
    CREATE TABLE coupons (id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE NOT NULL, secret_hash TEXT UNIQUE NOT NULL, offer_id INTEGER NOT NULL REFERENCES offers(id), user_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'active', claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, redeemed_at TEXT, redeemed_by INTEGER REFERENCES partners(id));
    INSERT INTO cities(id,name) VALUES('rostov','Rostov'),('krasnodar','Krasnodar');
    INSERT INTO offers(city_id,door,title,description,opens_at) VALUES('rostov',1,'Legacy offer','Migrated successfully','2020-12-01T00:00:00.000Z');
    INSERT INTO users(telegram_id,first_name) VALUES('legacy-user','Legacy guest');
    INSERT INTO coupons(public_id,secret_hash,offer_id,user_id) VALUES('legacy-coupon','legacy-secret-hash',1,1);
    CREATE TABLE advent_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), door INTEGER NOT NULL, type TEXT NOT NULL CHECK(type IN ('gift','wish','photo')), title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, opens_at TEXT NOT NULL, closes_at TEXT, max_photos INTEGER NOT NULL DEFAULT 1, UNIQUE(city_id,door));
    INSERT INTO advent_tasks(id,city_id,door,type,title,opens_at) VALUES(1,'rostov',2,'photo','Legacy photo task','2020-12-01T00:00:00.000Z');
    CREATE TABLE photo_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, city_id TEXT NOT NULL REFERENCES cities(id), task_id INTEGER NOT NULL REFERENCES advent_tasks(id), user_id INTEGER NOT NULL REFERENCES users(id), telegram_file_id TEXT NOT NULL, telegram_file_unique_id TEXT, storage_path TEXT, mime_type TEXT, file_size INTEGER, width INTEGER NOT NULL, height INTEGER NOT NULL, caption TEXT, status TEXT NOT NULL DEFAULT 'accepted' CHECK(status IN ('accepted','rejected','cancelled')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(city_id,user_id,task_id,telegram_file_unique_id));
    INSERT INTO photo_submissions(id,city_id,task_id,user_id,telegram_file_id,width,height,status) VALUES(1,'rostov',1,1,'legacy-photo-file',640,480,'accepted');
  `);
  legacy.close();

  process.env.NODE_ENV = 'test';
  process.env.DATABASE_PATH = databasePath;
  process.env.PHOTO_STORAGE_PATH = join(tempDir, 'photos');
  process.env.API_PORT = '0';
  process.env.BOT_TOKEN_ROSTOV = botToken;
  process.env.BOT_TOKEN_KRASNODAR = '60000:test-krasnodar-token';
  process.env.SUPER_ADMIN_TELEGRAM_IDS_ROSTOV = `${adminId}, ${rostovOrganizerId}`;
  process.env.SUPER_ADMIN_TELEGRAM_IDS_KRASNODAR = String(krasOrganizerId);
  process.env.DISABLE_TELEGRAM_BOTS = '1';
  process.env.TEST_FORCE_QR_ERROR = '';
  process.env.TEST_FORCE_CLAIM_ERROR = '';
  const appModule = await import('../server/index.js');
  apiServer = appModule.server;
  if (!apiServer.listening) await once(apiServer, 'listening');
  const address = apiServer.address();
  if (!address || typeof address === 'string') throw new Error('Test API did not bind to a TCP port');
  baseUrl = `http://127.0.0.1:${address.port}`;
  const dbModule = await import('../server/db.js');
  database = dbModule.db;
  const invitationModule = await import('../server/invitations.js');
  redeemPartnerInvitation = invitationModule.redeemPartnerInvitation;
});

after(async () => {
  if (apiServer?.listening) await new Promise<void>((resolve, reject) => apiServer.close((error) => error ? reject(error) : resolve()));
  if (!shutdownCompleted) database?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function headers(userId: number, extra: Record<string, string> = {}) {
  return { 'X-Advent-City': 'rostov', 'X-Telegram-Init-Data': signedInitData(userId, botToken), ...extra };
}

function cityHeaders(cityId: 'rostov' | 'krasnodar', userId: number, extra: Record<string, string> = {}) {
  return { 'X-Advent-City': cityId, 'X-Telegram-Init-Data': signedInitData(userId, cityId === 'rostov' ? botToken : krasnodarBotToken), ...extra };
}

async function request(path: string, userId: number, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, { ...init, headers: { ...headers(userId), ...(init.headers as Record<string, string> | undefined) } });
}

async function cityRequest(cityId: 'rostov' | 'krasnodar', path: string, userId: number, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, { ...init, headers: { ...cityHeaders(cityId, userId), ...(init.headers as Record<string, string> | undefined) } });
}

async function migrationAndStyleScenario() {
  const columns = database.prepare('PRAGMA table_info(offers)').all() as { name: string }[];
  assert.ok(columns.some((column) => column.name === 'box_type'));
  assert.ok(columns.some((column) => column.name === 'animation_type'));
  assert.ok(columns.some((column) => column.name === 'promo_code'));
  assert.ok(columns.some((column) => column.name === 'redemption_format'));
  const legacyOffer = database.prepare('SELECT box_type, animation_type, redemption_format FROM offers WHERE door = 1').get() as { box_type: string; animation_type: string; redemption_format: string };
  assert.deepEqual({ ...legacyOffer }, { box_type: 'classic', animation_type: 'gift_lid', redemption_format: 'qr' });
  assert.equal((database.prepare("SELECT COUNT(*) AS count FROM coupons WHERE public_id = 'legacy-coupon'").get() as { count: number }).count, 1);
  assert.equal((database.prepare('SELECT status FROM photo_submissions WHERE id = 1').get() as { status: string }).status, 'accepted', 'legacy accepted photos remain accepted');
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);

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
  assert.deepEqual(new Set(initialAdmins.map((member) => member.telegram_id)), new Set([String(adminId), String(rostovOrganizerId)]));
  database.prepare('INSERT OR REPLACE INTO collage_release_settings(city_id, release_at) VALUES (?, ?)').run('rostov', '2027-01-06T12:00:00+03:00');
  const generateCollages = await request('/api/partner/holiday/collages/generate', adminId, { method: 'POST' });
  assert.equal(generateCollages.status, 200, 'organizer collage generation route must exist');
  const generateResult = await generateCollages.json() as { cityId: string; deliveryDeferred: boolean; message: string };
  assert.equal(generateResult.cityId, 'rostov');
  assert.equal(generateResult.deliveryDeferred, true, 'collages wait until the explicitly configured release date');
  assert.match(generateResult.message, /Автоматическая отправка запланирована на/);

  // Admin preview is available before the explicitly configured release date, while participant routes remain gated.
  database.prepare('INSERT OR IGNORE INTO users(telegram_id, first_name) VALUES(?, ?)').run(`rostov:${guestId}`, 'Preview guest');
  const previewUser = database.prepare('SELECT id FROM users WHERE telegram_id = ?').get(`rostov:${guestId}`) as { id: number };
  const previewRelativePath = `rostov/${previewUser.id}/collages/admin-preview.pdf`;
  const previewAbsolutePath = join(tempDir, 'photos', previewRelativePath);
  mkdirSync(join(tempDir, 'photos', 'rostov', String(previewUser.id), 'collages'), { recursive: true });
  writeFileSync(previewAbsolutePath, '%PDF-1.4\n% test preview');
  const previewInsert = database.prepare("INSERT INTO collages(city_id,user_id,storage_path,source_hash,status) VALUES('rostov',?,?,?,'ready') RETURNING id").get(previewUser.id, previewRelativePath, 'admin-preview-test') as { id: number };
  const adminPreview = await request(`/api/partner/holiday/collages/${previewInsert.id}/file`, adminId);
  assert.equal(adminPreview.status, 200, 'organizers can preview a ready collage before the public release date');
  assert.match(adminPreview.headers.get('content-type') ?? '', /application\/pdf/);
  const participantPreview = await request(`/api/partner/holiday/collages/${previewInsert.id}/file`, guestId);
  assert.equal(participantPreview.status, 403, 'ordinary participants cannot use the admin preview endpoint');
  const earlyCollageSend = await request('/api/partner/holiday/collages/1/send', adminId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }) });
  assert.equal(earlyCollageSend.status, 409, 'admins must not be able to bypass the Dec 31 collage release gate');

  database.prepare("UPDATE cities SET bot_username = 'chokuda_rostov_test_bot' WHERE id = 'rostov'").run();
  const invitationResponse = await request('/api/partner/invitations', adminId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Preview partner', role: 'partner' }) });
  assert.equal(invitationResponse.status, 201);
  const invitation = await invitationResponse.json() as { invitationUrl: string; expiresAt: string; role: string };
  assert.match(invitation.invitationUrl, /^https:\/\/t\.me\/chokuda_rostov_test_bot\?start=invite_[A-Za-z0-9_-]+$/);
  assert.equal(invitation.role, 'partner');
  assert.ok(Date.parse(invitation.expiresAt) > Date.now());
  const invitationToken = new URL(invitation.invitationUrl).searchParams.get('start')!.slice('invite_'.length);
  const redemption = redeemPartnerInvitation({ cityId: 'rostov', token: invitationToken, telegramId: String(partnerId), firstName: 'Vasya' });
  assert.equal(redemption.ok, true);
  assert.equal(redemption.role, 'partner');
  assert.equal(redeemPartnerInvitation({ cityId: 'rostov', token: invitationToken, telegramId: '60012', firstName: 'Second' }).ok, false, 'invitation must be one-time');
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

  const contrastLid = await request(`/api/partner/offers/${offerId}`, adminId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ boxType: 'contrast' }) });
  assert.equal(contrastLid.status, 200);
  offerRows = await request('/api/partner/offers', adminId);
  offers = await offerRows.json() as { id: number; box_type: string; animation_type: string }[];
  assert.deepEqual([offers.find((item) => item.id === offerId)!.box_type, offers.find((item) => item.id === offerId)!.animation_type], ['contrast', 'festive_glow']);

  const calendarResponse = await request('/api/calendar/rostov', guestId);
  const calendar = await calendarResponse.json() as { offers: { id: number; box_type: string; animation_type: string }[] };
  assert.deepEqual([calendar.offers.find((item) => item.id === offerId)!.box_type, calendar.offers.find((item) => item.id === offerId)!.animation_type], ['contrast', 'festive_glow']);

  const textOffer = await request('/api/partner/offers', adminId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ door: 3, title: 'Text code', description: 'Manual redemption', partnerId: partners[0].id, opensAt: '2020-12-03T00:00:00.000Z', redemptionFormat: 'text' }) });
  assert.equal(textOffer.status, 201);
  const textOfferId = Number((await textOffer.json() as { id: number }).id);
  const textOfferRow = database.prepare('SELECT redemption_format FROM offers WHERE id = ?').get(textOfferId) as { redemption_format: string };
  assert.equal(textOfferRow.redemption_format, 'text');

  const futureOffer = await request('/api/partner/offers', adminId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ door: 4, title: 'Секретное название подарка', description: 'Секретное описание', partnerId: partners[0].id, opensAt: '2099-12-04T00:00:00.000Z' }) });
  assert.equal(futureOffer.status, 201);
  const futureOfferId = Number((await futureOffer.json() as { id: number }).id);
  assert.equal((database.prepare('SELECT notify_on_open FROM offers WHERE id = ?').get(futureOfferId) as { notify_on_open: number }).notify_on_open, 1);
  const futureCalendarResponse = await request('/api/calendar/rostov', guestId);
  const futureCalendar = await futureCalendarResponse.json() as { offers: { id: number; title: string; description: string; partner_name: string | null }[] };
  const hiddenOffer = futureCalendar.offers.find((item) => item.id === futureOfferId)!;
  assert.equal(hiddenOffer.title, '');
  assert.equal(hiddenOffer.description, '');
  assert.equal(hiddenOffer.partner_name, null);
  const reschedule = await request(`/api/partner/offers/${futureOfferId}`, adminId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opensAt: '2020-12-04T00:00:00.000Z' }) });
  assert.equal(reschedule.status, 200);
  assert.equal((database.prepare('SELECT notify_on_open FROM offers WHERE id = ?').get(futureOfferId) as { notify_on_open: number }).notify_on_open, 0);
}


async function restaurantStaffScenario() {
  const org = database.prepare("SELECT partner_id FROM offers WHERE redemption_format = 'text' LIMIT 1").get() as { partner_id: number };
  const organizationId = org.partner_id;
  const makeInvite = async (name: string) => request('/api/partner/invitations', adminId, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, role: 'staff', organizationId }),
  });
  const first = await makeInvite('Старший официант 1');
  assert.equal(first.status, 201);
  const firstInvite = await first.json() as { invitationUrl: string; role: string };
  assert.equal(firstInvite.role, 'staff');
  const firstToken = new URL(firstInvite.invitationUrl).searchParams.get('start')!.slice('invite_'.length);
  const firstRedemption = redeemPartnerInvitation({ cityId: 'rostov', token: firstToken, telegramId: '61001', firstName: 'Официант 1' });
  assert.equal(firstRedemption.ok, true);
  assert.equal(firstRedemption.role, 'staff');
  const staffAuth = await request('/api/auth/session', 61001);
  const authData = await staffAuth.json() as { partner: { role: string; organizationId: number }; access: { redeem: boolean; organizer: boolean } };
  assert.equal(authData.partner.role, 'staff');
  assert.equal(authData.partner.organizationId, organizationId);
  assert.equal(authData.access.redeem, true);
  assert.equal(authData.access.organizer, false);
  assert.equal((await request('/api/partner/offers', 61001)).status, 403);
  assert.equal((await request('/api/partner/analytics', 61001)).status, 403);
  const rosterResponse = await request(`/api/partner/organizations/${organizationId}/staff`, adminId);
  assert.equal(rosterResponse.status, 200);
  const roster = await rosterResponse.json() as { staff: { id: number; name: string }[] };
  assert.equal(roster.staff.length, 1);
  const second = await makeInvite('Старший официант 2');
  assert.equal(second.status, 201);
  const third = await makeInvite('Третий сотрудник');
  assert.equal(third.status, 201);
  const fourth = await makeInvite('Четвёртый сотрудник');
  assert.equal(fourth.status, 201);
  const revoke = await request(`/api/partner/organizations/${organizationId}/staff/${roster.staff[0].id}`, adminId, { method: 'DELETE' });
  assert.equal(revoke.status, 200);
  const revokedAuth = await request('/api/auth/session', 61001);
  assert.notEqual((await revokedAuth.json() as { kind?: string }).kind, 'partner');
}

async function authorizationScenario() {
  const partnerSession = await request('/api/auth/session', partnerId);
  const partnerAccount = await partnerSession.json() as { partner: { role: string } };
  assert.equal(partnerAccount.partner.role, 'partner');
  for (const [path, method, body] of [
    ['/api/partner/offers', 'POST', { door: 3 }],
    ['/api/partner/offers/1', 'PATCH', { title: 'Unauthorized' }],
    ['/api/partner/offers/reorder', 'POST', { items: [] }],
    ['/api/partner/invitations', 'POST', { name: 'Escalation attempt', role: 'organizer' }],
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
    ['/api/partner/invitations', 'POST', { name: 'Unprivileged', role: 'partner' }],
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
  const textOffer = database.prepare("SELECT id FROM offers WHERE redemption_format = 'text'").get() as { id: number };
  const missingShortCodeClaim = await request(`/api/offers/${textOffer.id}/claim`, guestId, { method: 'POST' });
  assert.equal(missingShortCodeClaim.status, 409);
  assert.equal(database.isTransaction, false);
  database.exec('BEGIN IMMEDIATE');
  database.exec('ROLLBACK');
  const textPartner = database.prepare('SELECT partner_id FROM offers WHERE id = ?').get(textOffer.id) as { partner_id: number };
  const shortCodeSave = await request(`/api/partner/partners/${textPartner.partner_id}/short-code`, adminId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shortCode: 'TEST' }) });
  assert.equal(shortCodeSave.status, 200, 'organizer can assign a partner short code');
  const invalidShortCode = await request(`/api/partner/partners/${textPartner.partner_id}/short-code`, adminId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shortCode: 'bad name' }) });
  assert.equal(invalidShortCode.status, 400, 'short codes reject spaces and unsupported characters');
  const textClaim = await request(`/api/offers/${textOffer.id}/claim`, guestId, { method: 'POST' });
  const textCoupon = await textClaim.json() as { id: string; redemptionCode: string | null; qr: string | null };
  assert.equal(textClaim.status, 201);
  assert.equal(textCoupon.qr, null);
  assert.match(textCoupon.redemptionCode ?? '', /^RND-TEST-[A-HJ-NP-Z2-9]{5}$/);
  const textInspect = await request('/api/partner/coupons/inspect', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: textCoupon.redemptionCode?.toLowerCase() }) });
  assert.equal((await textInspect.json() as { valid: boolean }).valid, true);
  const textRedeem = await request('/api/partner/coupons/redeem', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: textCoupon.redemptionCode?.toLowerCase() }) });
  assert.equal(textRedeem.status, 200);
  assert.deepEqual({ ...(database.prepare('SELECT redeemed_by, redeemed_method FROM coupons WHERE redemption_code = ?').get(textCoupon.redemptionCode) as { redeemed_by: number | null; redeemed_method: string }) }, { redeemed_by: textPartner.partner_id, redeemed_method: 'text' });

  const offer = database.prepare('SELECT id, partner_id FROM offers WHERE door = 2').get() as { id: number; partner_id: number };
  const first = await request(`/api/offers/${offer.id}/claim`, guestId, { method: 'POST' });
  const firstCoupon = await first.json() as { id: string; qr: string; redemptionCode: string; redemptionFormat: string };
  assert.equal(first.status, 201);
  database.prepare('UPDATE coupons SET public_id = ? WHERE public_id = ?').run('abcdef1234567890', firstCoupon.id);
  const second = await request(`/api/offers/${offer.id}/claim`, guestId, { method: 'POST' });
  const secondCoupon = await second.json() as { id: string; qr: string };
  assert.equal(secondCoupon.id, 'abcdef1234567890');

  const partnerSession = await request('/api/auth/session', partnerId);
  assert.equal((await partnerSession.json() as { partner: { role: string } }).partner.role, 'partner');
  const inspectLower = await request('/api/partner/coupons/inspect', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'abcdef1234567890' }) });
  assert.equal((await inspectLower.json() as { valid: boolean }).valid, true);
  const inspectUpper = await request('/api/partner/coupons/inspect', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'ABCDEF1234567890' }) });
  assert.equal((await inspectUpper.json() as { valid: boolean }).valid, true);
  const redeem = await request('/api/partner/coupons/redeem', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: firstCoupon.redemptionCode }) });
  assert.equal(redeem.status, 200);
  assert.equal((database.prepare('SELECT redeemed_by, redeemed_method FROM coupons WHERE redemption_code = ?').get(firstCoupon.redemptionCode) as { redeemed_by: number | null; redeemed_method: string }) .redeemed_by, textPartner.partner_id, 'redemption records the responsible partner account');
  assert.equal((database.prepare('SELECT redeemed_method FROM coupons WHERE redemption_code = ?').get(firstCoupon.redemptionCode) as { redeemed_method: string }).redeemed_method, 'qr');
  const repeatRedeem = await request('/api/partner/coupons/redeem', partnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: firstCoupon.redemptionCode }) });
  assert.equal(repeatRedeem.status, 409);
  const redemptionLog = await request('/api/partner/redemptions', partnerId);
  assert.equal(redemptionLog.status, 200);
  const logRows = await redemptionLog.json() as Record<string, unknown>[];
  const logged = logRows.find((row) => row.code === firstCoupon.redemptionCode);
  assert.ok(logged && logged.redeemed_at && logged.offer_title, 'redemption log records offer, date and time');
  assert.deepEqual(Object.keys(logged).sort(), ['code', 'method', 'offer_title', 'partner_name', 'redeemed_at'].sort(), 'redemption statistics omit user and employee identifiers');

  const claimOffer = database.prepare('SELECT id FROM offers WHERE door = 2').get() as { id: number };
  database.prepare('INSERT INTO users(telegram_id, first_name) VALUES (?, ?)').run(`rostov:${claimFailureUserId}`, 'Claim failure user');
  const couponCountBeforeClaimFailure = (database.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ? AND user_id = (SELECT id FROM users WHERE telegram_id = ?)').get(claimOffer.id, `rostov:${claimFailureUserId}`) as { count: number }).count;
  process.env.TEST_FORCE_CLAIM_ERROR = '1';
  const claimFailure = await request(`/api/offers/${claimOffer.id}/claim`, claimFailureUserId, { method: 'POST' });
  assert.equal(claimFailure.status, 500);
  const claimFailureBody = await claimFailure.json() as { error: string };
  assert.deepEqual(claimFailureBody, { error: 'Внутренняя ошибка сервера.' });
  assert.doesNotMatch(JSON.stringify(claimFailureBody), /stack|SQL|node_modules|[A-Z]:\\/i);
  assert.equal(database.isTransaction, false);
  database.exec('BEGIN IMMEDIATE');
  database.exec('ROLLBACK');
  const couponCountAfterClaimFailure = (database.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ? AND user_id = (SELECT id FROM users WHERE telegram_id = ?)').get(claimOffer.id, `rostov:${claimFailureUserId}`) as { count: number }).count;
  assert.equal(couponCountAfterClaimFailure, couponCountBeforeClaimFailure);
  database.prepare('UPDATE partners SET name = name WHERE id = (SELECT partner_id FROM offers WHERE id = ?)').run(claimOffer.id);
  process.env.TEST_FORCE_CLAIM_ERROR = '';
  const afterClaimFailure = await request('/api/health', claimFailureUserId);
  assert.equal(afterClaimFailure.status, 200);

  database.prepare('INSERT INTO users(telegram_id, first_name) VALUES (?, ?)').run(`rostov:${claimFailureUserId + 1}`, 'QR claim failure user');
  const qrClaimOffer = database.prepare('SELECT id FROM offers WHERE door = 2').get() as { id: number };
  const qrClaimCouponCountBefore = (database.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ? AND user_id = (SELECT id FROM users WHERE telegram_id = ?)').get(qrClaimOffer.id, `rostov:${claimFailureUserId + 1}`) as { count: number }).count;
  process.env.TEST_FORCE_QR_ERROR = '1';
  const qrClaimFailure = await request(`/api/offers/${qrClaimOffer.id}/claim`, claimFailureUserId + 1, { method: 'POST' });
  assert.equal(qrClaimFailure.status, 500);
  const qrClaimFailureBody = await qrClaimFailure.json() as { error: string };
  assert.deepEqual(qrClaimFailureBody, { error: 'Внутренняя ошибка сервера.' });
  assert.equal(database.isTransaction, false);
  database.exec('BEGIN IMMEDIATE');
  database.exec('ROLLBACK');
  const qrClaimCouponCountAfter = (database.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ? AND user_id = (SELECT id FROM users WHERE telegram_id = ?)').get(qrClaimOffer.id, `rostov:${claimFailureUserId + 1}`) as { count: number }).count;
  assert.equal(qrClaimCouponCountAfter, qrClaimCouponCountBefore);
  database.prepare('UPDATE partners SET name = name WHERE id = (SELECT partner_id FROM offers WHERE id = ?)').run(qrClaimOffer.id);
  process.env.TEST_FORCE_QR_ERROR = '';
  const successfulQrClaim = await request(`/api/offers/${qrClaimOffer.id}/claim`, claimFailureUserId + 1, { method: 'POST' });
  assert.equal(successfulQrClaim.status, 201);
  const successfulQrCoupon = await successfulQrClaim.json() as { id: string; qr: string };
  assert.match(successfulQrCoupon.qr, /^data:image\/png;base64,/);
  const duplicateQrClaim = await request(`/api/offers/${qrClaimOffer.id}/claim`, claimFailureUserId + 1, { method: 'POST' });
  assert.equal(duplicateQrClaim.status, 201);
  assert.equal((await duplicateQrClaim.json() as { id: string }).id, successfulQrCoupon.id);

  process.env.TEST_FORCE_QR_ERROR = '1';
  const qrFailure = await request(`/api/coupons/abcdef1234567890/qr`, guestId);
  assert.equal(qrFailure.status, 500);
  const qrFailureBody = await qrFailure.json() as { error: string };
  assert.equal(qrFailureBody.error, 'Внутренняя ошибка сервера.');
  assert.doesNotMatch(JSON.stringify(qrFailureBody), /stack|SQL|node_modules|[A-Z]:\\/i);
  process.env.TEST_FORCE_QR_ERROR = '';
  const afterQrFailure = await request('/api/health', guestId);
  assert.equal(afterQrFailure.status, 200);
}

async function holidayModerationScenario() {
  const wishTask = database.prepare("INSERT INTO advent_tasks(city_id, door, type, title, description, active, opens_at) VALUES ('rostov', 23, 'wish', 'Пожелание от сердца', 'Оставь доброе пожелание', 1, '2020-12-01T00:00:00.000Z') RETURNING id").get() as { id: number };
  const wishBody = { taskId: wishTask.id, message: 'Пусть новый год принесёт много хороших событий!' };
  const wishResponse = await request('/api/holiday/wishes', guestId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wishBody) });
  assert.equal(wishResponse.status, 201);
  const createdWish = await wishResponse.json() as { id: number; status: string };
  assert.equal(createdWish.status, 'pending');
  assert.equal((database.prepare('SELECT status FROM wishes WHERE id = ?').get(createdWish.id) as { status: string }).status, 'pending');
  const duplicateWish = await request('/api/holiday/wishes', guestId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wishBody) });
  assert.equal(duplicateWish.status, 409);
  const wishModeration = await request('/api/partner/holiday/wishes', adminId);
  assert.equal(wishModeration.status, 200);
  assert.ok((await wishModeration.json() as { id: number; status: string }[]).some((item) => item.id === createdWish.id && item.status === 'pending'));
  const adminNotifications = await request('/api/notifications', adminId);
  assert.equal(adminNotifications.status, 200);
  assert.ok((await adminNotifications.json() as { notifications: { target: string }[] }).notifications.some((item) => item.target === 'admin-mail'));

  const photoTask = database.prepare("INSERT INTO advent_tasks(city_id, door, type, title, description, active, opens_at, max_photos) VALUES ('rostov', 24, 'photo', 'Первый кадр', 'Сделай фото', 1, '2020-12-01T00:00:00.000Z', 2) RETURNING id").get() as { id: number };
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8y8AAAAASUVORK5CYII=';
  const photoResponse = await request('/api/holiday/photos', guestId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: photoTask.id, dataUrl: tinyPng, width: 1, height: 1 }) });
  assert.equal(photoResponse.status, 201);
  const createdPhoto = await photoResponse.json() as { id: number; status: string };
  assert.equal(createdPhoto.status, 'accepted');
  assert.equal((database.prepare('SELECT status FROM photo_submissions WHERE id = ?').get(createdPhoto.id) as { status: string }).status, 'accepted');
  const secondPhotoAttempt = await request('/api/holiday/photos', guestId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: photoTask.id, dataUrl: tinyPng, width: 1, height: 1 }) });
  assert.equal(secondPhotoAttempt.status, 201, 'the configured limit of two photos must allow a second submission');
  const thirdPhotoAttempt = await request('/api/holiday/photos', guestId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: photoTask.id, dataUrl: tinyPng, width: 1, height: 1 }) });
  assert.equal(thirdPhotoAttempt.status, 409, 'a participant cannot exceed the configured limit of two photos');
  const userAlbum = await request('/api/holiday/me', guestId);
  assert.equal((await userAlbum.json() as { photoTaskSubmissions: { task_id: number; status: string }[] }).photoTaskSubmissions[0]?.status, 'accepted', 'photo submission is accepted immediately');
  const hiddenPhotoFile = await request(`/api/holiday/photos/${createdPhoto.id}/file`, guestId);
  assert.equal(hiddenPhotoFile.status, 404, 'participant photos remain hidden until the final collage');
  const adminPhotos = await request('/api/partner/holiday/photos', adminId);
  assert.equal(adminPhotos.status, 200);
  assert.ok((await adminPhotos.json() as { id: number; status: string }[]).some((item) => item.id === createdPhoto.id && item.status === 'accepted'));
  const adminPhotoFile = await request(`/api/partner/holiday/photos/${createdPhoto.id}/file`, adminId);
  assert.equal(adminPhotoFile.status, 200, 'organizers can inspect an automatically accepted photo');
  const photoModerationEndpoint = await request(`/api/partner/holiday/photos/${createdPhoto.id}`, adminId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) });
  assert.equal(photoModerationEndpoint.status, 404, 'photo moderation endpoint is removed');
  assert.equal((await request(`/api/holiday/photos/${createdPhoto.id}/file`, guestId)).status, 404, 'even accepted participant photos stay hidden until the final collage');
  const approvedAlbum = await request('/api/holiday/me', guestId);
  assert.equal((await approvedAlbum.json() as { photoTaskSubmissions: { task_id: number; status: string }[] }).photoTaskSubmissions[0]?.status, 'accepted');
  assert.equal((await request(`/api/holiday/photos/${createdPhoto.id}/file`, guestId)).status, 404, 'uploaded originals stay private until collage day');
  const photoModerationAlert = await request('/api/notifications', adminId);
  assert.ok(!(await photoModerationAlert.json() as { notifications: { target: string }[] }).notifications.some((item) => item.target === 'admin-photos'), 'photo upload does not create a moderation notification');
}

async function errorHandlingScenario() {
  const malformedJson = await fetch(`${baseUrl}/api/partner/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Advent-City': 'rostov' }, body: '{' });
  assert.equal(malformedJson.status, 400);
  assert.deepEqual(await malformedJson.json(), { error: 'Некорректный JSON в теле запроса.' });
  const oversizedJson = await fetch(`${baseUrl}/api/partner/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Advent-City': 'rostov' }, body: JSON.stringify({ payload: 'x'.repeat(14 * 1024 * 1024 + 1) }) });

  assert.equal(oversizedJson.status, 413);
  assert.deepEqual(await oversizedJson.json(), { error: 'Размер запроса слишком большой.' });
  const afterParserFailure = await fetch(`${baseUrl}/api/health`);
  assert.equal(afterParserFailure.status, 200);
}

async function crossCityIsolationScenario() {
  database.prepare('INSERT INTO users(telegram_id, first_name) VALUES (?, ?)').run(`krasnodar:${krasUserId}`, 'Krasnodar user');
  database.prepare("INSERT INTO partners(city_id, name, username, password_hash, telegram_id, role) VALUES ('krasnodar', ?, ?, 'telegram-only', ?, 'partner')").run('Krasnodar partner', 'kras-partner', String(krasPartnerId));
  const rostovStaffResponse = await cityRequest('rostov', '/api/partner/staff', rostovOrganizerId);
  assert.equal(rostovStaffResponse.status, 200);
  const rostovVisibleStaff = await rostovStaffResponse.json() as { telegram_id: string; role: string; isSuperadmin: boolean }[];
  assert.deepEqual(new Set(rostovVisibleStaff.map((member) => member.telegram_id)), new Set([String(adminId), String(partnerId), String(rostovOrganizerId)]), 'Rostov administrator sees all Rostov staff and never Krasnodar staff');
  assert.ok(rostovVisibleStaff.some((member) => member.telegram_id === String(partnerId) && member.role === 'partner' && !member.isSuperadmin), 'Rostov partner remains visible as regular staff');
  assert.ok(rostovVisibleStaff.filter((member) => [String(adminId), String(rostovOrganizerId)].includes(member.telegram_id)).every((member) => member.role === 'organizer' && member.isSuperadmin), 'Rostov superadmins retain organizer access');

  database.prepare("INSERT INTO partners(city_id, name, username, password_hash, telegram_id, is_superadmin, role) VALUES ('rostov', 'Limited organizer', 'limited-organizer', 'telegram-only', '60010', 0, 'organizer')").run();
  const forbiddenAdminInvite = await cityRequest('rostov', '/api/partner/invitations', 60010, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Forbidden admin invite', role: 'organizer' }) });
  assert.equal(forbiddenAdminInvite.status, 403, 'regular city organizers cannot invite administrators');
  const allowedAdminInvite = await cityRequest('rostov', '/api/partner/invitations', rostovOrganizerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Invited administrator', role: 'organizer' }) });
  assert.equal(allowedAdminInvite.status, 201, 'superadmins can create administrator invitations');
  assert.equal((await allowedAdminInvite.json() as { role: string }).role, 'organizer');
  const krasPartner = database.prepare('SELECT id FROM partners WHERE telegram_id = ? AND city_id = ?').get(String(krasPartnerId), 'krasnodar') as { id: number };
  const krasOffer = database.prepare("INSERT INTO offers(city_id, door, title, description, opens_at, partner_id) VALUES ('krasnodar', 1, 'Krasnodar offer', 'Krasnodar only', '2020-12-01T00:00:00.000Z', ?) RETURNING id").get(krasPartner.id) as { id: number };
  database.prepare('UPDATE partners SET short_code = ? WHERE id = ?').run('LARISA-BAR', krasPartner.id);
  const krasClaim = await cityRequest('krasnodar', `/api/offers/${krasOffer.id}/claim`, krasUserId, { method: 'POST' });
  assert.equal(krasClaim.status, 201);
  const krasClaimBody = await krasClaim.json() as { redemptionCode: string; qr: string };
  assert.match(krasClaimBody.redemptionCode, /^KRD-LARISA-BAR-[A-HJ-NP-Z2-9]{5}$/);
  assert.match(krasClaimBody.qr, /^data:image\/png;base64,/);
  database.prepare("INSERT INTO coupons(public_id, secret_hash, offer_id, user_id) VALUES ('kras-coupon', 'kras-secret', ?, (SELECT id FROM users WHERE telegram_id = ?))").run(krasOffer.id, `krasnodar:${krasUserId}`);
  const rostovOffer = database.prepare("SELECT id FROM offers WHERE city_id = 'rostov' AND door = 2").get() as { id: number };
  const krasCoupon = 'kras-coupon';

  const rostovUserSession = await cityRequest('rostov', '/api/auth/session', guestId);
  const krasnodarUserSession = await cityRequest('krasnodar', '/api/auth/session', krasUserId);
  assert.equal(rostovUserSession.status, 200);
  assert.equal((await rostovUserSession.clone().json() as { authenticated: boolean }).authenticated, true);
  assert.equal(krasnodarUserSession.status, 200);
  assert.equal((await krasnodarUserSession.clone().json() as { authenticated: boolean }).authenticated, true);
  const rostovUserCookie = rostovUserSession.headers.get('set-cookie')?.split(';')[0];
  const krasnodarUserCookie = krasnodarUserSession.headers.get('set-cookie')?.split(';')[0];
  assert.ok(rostovUserCookie);
  assert.ok(krasnodarUserCookie);
  assert.equal((await cityRequest('rostov', '/api/calendar/krasnodar', guestId)).status, 403);
  assert.equal((await cityRequest('krasnodar', '/api/calendar/krasnodar', krasUserId)).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/auth/session`, { headers: { ...cityHeaders('rostov', guestId), 'X-Advent-City': 'krasnodar' } })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/auth/session`, { headers: { ...cityHeaders('krasnodar', krasUserId), 'X-Advent-City': 'rostov' } })).status, 401);
  const rostovCookieInKrasnodar = await fetch(`${baseUrl}/api/auth/session`, { headers: { 'X-Advent-City': 'krasnodar', Cookie: rostovUserCookie! } });
  assert.equal(rostovCookieInKrasnodar.status, 200);
  assert.equal((await rostovCookieInKrasnodar.json() as { authenticated: boolean }).authenticated, false);
  const krasnodarCookieInRostov = await fetch(`${baseUrl}/api/auth/session`, { headers: { 'X-Advent-City': 'rostov', Cookie: krasnodarUserCookie! } });
  assert.equal(krasnodarCookieInRostov.status, 200);
  assert.equal((await krasnodarCookieInRostov.json() as { authenticated: boolean }).authenticated, false);
  assert.equal((await fetch(`${baseUrl}/api/calendar/krasnodar`, { headers: { 'X-Advent-City': 'krasnodar', Cookie: rostovUserCookie! } })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/calendar/rostov`, { headers: { 'X-Advent-City': 'rostov', Cookie: krasnodarUserCookie! } })).status, 401);
  assert.equal((await cityRequest('krasnodar', `/api/offers/${rostovOffer.id}/claim`, krasUserId, { method: 'POST' })).status, 404);
  assert.equal((await cityRequest('rostov', `/api/offers/${krasOffer.id}/claim`, guestId, { method: 'POST' })).status, 404);
  assert.equal((await cityRequest('rostov', `/api/coupons/${krasCoupon}/qr`, guestId)).status, 404);
  assert.equal((await cityRequest('krasnodar', `/api/coupons/legacy-coupon/qr`, krasUserId)).status, 404);
  assert.equal((await cityRequest('rostov', '/api/partner/offers', partnerId)).status, 200);
  assert.equal((await cityRequest('krasnodar', '/api/partner/offers', partnerId)).status, 403);
  assert.equal((await cityRequest('rostov', '/api/partner/coupons/inspect', rostovOrganizerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: krasCoupon }) })).status, 404);
  assert.equal((await cityRequest('krasnodar', '/api/partner/coupons/inspect', krasPartnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'legacy-coupon' }) })).status, 404);
  const krasCouponBefore = database.prepare('SELECT status, redeemed_by FROM coupons WHERE public_id = ?').get(krasCoupon) as { status: string; redeemed_by: number | null };
  const rostovRedeem = await cityRequest('rostov', '/api/partner/coupons/redeem', rostovOrganizerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: krasCoupon }) });
  assert.equal(rostovRedeem.status, 409);
  const krasCouponAfterRostov = database.prepare('SELECT status, redeemed_by FROM coupons WHERE public_id = ?').get(krasCoupon) as { status: string; redeemed_by: number | null };
  assert.deepEqual(krasCouponAfterRostov, krasCouponBefore);
  const krasLegacyCouponBefore = database.prepare("SELECT status, redeemed_by FROM coupons WHERE public_id = 'legacy-coupon'").get() as { status: string; redeemed_by: number | null };
  const krasRedeem = await cityRequest('krasnodar', '/api/partner/coupons/redeem', krasPartnerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'legacy-coupon' }) });
  assert.equal(krasRedeem.status, 409);
  const krasLegacyCouponAfter = database.prepare("SELECT status, redeemed_by FROM coupons WHERE public_id = 'legacy-coupon'").get() as { status: string; redeemed_by: number | null };
  assert.deepEqual(krasLegacyCouponAfter, krasLegacyCouponBefore);
  const krasOfferBefore = database.prepare('SELECT title FROM offers WHERE id = ?').get(krasOffer.id) as { title: string };
  assert.equal((await cityRequest('rostov', `/api/partner/offers/${krasOffer.id}`, rostovOrganizerId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Should not change' }) })).status, 404);
  const krasOfferAfter = database.prepare('SELECT title FROM offers WHERE id = ?').get(krasOffer.id) as { title: string };
  assert.deepEqual(krasOfferAfter, krasOfferBefore);
  const rostovStaffBefore = database.prepare('SELECT active FROM partners WHERE id = ?').get((database.prepare("SELECT id FROM partners WHERE telegram_id = ? AND city_id = 'rostov'").get(String(rostovOrganizerId)) as { id: number }).id) as { active: number };
  assert.equal((await cityRequest('rostov', `/api/partner/staff/${krasPartner.id}`, rostovOrganizerId, { method: 'DELETE' })).status, 404);
  const krasPartnerAfterRostovDelete = database.prepare('SELECT active FROM partners WHERE id = ?').get(krasPartner.id) as { active: number };
  assert.equal(krasPartnerAfterRostovDelete.active, 1);
  const rostovOfferBeforeKras = database.prepare('SELECT title FROM offers WHERE id = ?').get(rostovOffer.id) as { title: string };
  assert.equal((await cityRequest('krasnodar', `/api/partner/offers/${rostovOffer.id}`, krasOrganizerId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Should not change from Krasnodar' }) })).status, 404);
  const rostovOfferAfterKras = database.prepare('SELECT title FROM offers WHERE id = ?').get(rostovOffer.id) as { title: string };
  assert.deepEqual(rostovOfferAfterKras, rostovOfferBeforeKras);
  const krasOrganizerBeforeDelete = database.prepare('SELECT active FROM partners WHERE id = ?').get(krasPartner.id) as { active: number };
  assert.equal((await cityRequest('krasnodar', `/api/partner/staff/${database.prepare("SELECT id FROM partners WHERE telegram_id = ? AND city_id = 'rostov'").get(String(partnerId))?.id ?? 0}`, krasOrganizerId, { method: 'DELETE' })).status, 404);
  assert.deepEqual(database.prepare('SELECT active FROM partners WHERE id = ?').get(krasPartner.id), krasOrganizerBeforeDelete);
  const rostovPartnerSession = await cityRequest('rostov', '/api/auth/session', partnerId);
  const krasnodarPartnerSession = await cityRequest('krasnodar', '/api/auth/session', krasPartnerId);
  const rostovPartnerCookie = rostovPartnerSession.headers.get('set-cookie')?.split(';')[0];
  const krasnodarPartnerCookie = krasnodarPartnerSession.headers.get('set-cookie')?.split(';')[0];
  assert.ok(rostovPartnerCookie);
  assert.ok(krasnodarPartnerCookie);
  assert.equal((await (await cityRequest('rostov', '/api/auth/session', partnerId)).json() as { authenticated: boolean }).authenticated, true);
  assert.equal((await (await cityRequest('krasnodar', '/api/auth/session', krasPartnerId)).json() as { authenticated: boolean }).authenticated, true);
  assert.equal((await fetch(`${baseUrl}/api/partner/offers`, { headers: { 'X-Advent-City': 'krasnodar', Cookie: rostovPartnerCookie! } })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/partner/offers`, { headers: { 'X-Advent-City': 'rostov', Cookie: krasnodarPartnerCookie! } })).status, 401);
}

async function partnerStatusScenario() {
  const partner = database.prepare("SELECT id FROM partners WHERE telegram_id = ? AND city_id = 'rostov'").get(String(partnerId)) as { id: number };
  const sessionResponse = await request('/api/auth/session', partnerId);
  const cookie = sessionResponse.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);

  database.prepare("UPDATE partners SET status = 'pending' WHERE id = ?").run(partner.id);
  const pendingTelegram = await request('/api/partner/offers', partnerId);
  assert.equal(pendingTelegram.status, 403);
  const pendingCookie = await fetch(`${baseUrl}/api/partner/offers`, { headers: { 'X-Advent-City': 'rostov', Cookie: cookie! } });
  assert.equal(pendingCookie.status, 401);
  const pendingSession = await fetch(`${baseUrl}/api/auth/session`, { headers: { 'X-Advent-City': 'rostov', Cookie: cookie! } });
  assert.equal((await pendingSession.json() as { authenticated: boolean }).authenticated, false);

  database.prepare("UPDATE partners SET status = 'revoked' WHERE id = ?").run(partner.id);
  const revokedTelegram = await request('/api/partner/offers', partnerId);
  assert.equal(revokedTelegram.status, 403);

  database.prepare("UPDATE partners SET status = 'active' WHERE id = ?").run(partner.id);
  const activeTelegram = await request('/api/partner/offers', partnerId);
  assert.equal(activeTelegram.status, 200);
  const activeCookie = await fetch(`${baseUrl}/api/partner/offers`, { headers: { 'X-Advent-City': 'rostov', Cookie: cookie! } });
  assert.equal(activeCookie.status, 200);
}

async function shutdownScenario() {
  const { shutdown } = await import('../server/index.js');
  const { telegramBots, stopTelegramBots } = await import('../server/bots.js');
  const first = { calls: 0, stop() { this.calls += 1; } };
  const second = { calls: 0, stop() { this.calls += 1; } };
  telegramBots.push(first, second);
  await shutdown('test');
  await shutdown('test-repeat');
  assert.equal(first.calls, 1);
  assert.equal(second.calls, 1);
  shutdownCompleted = true;
  assert.doesNotReject(() => stopTelegramBots());
}

test('API migration, admin authorization, offer styles and one-time coupon lifecycle', async () => {
  await migrationAndStyleScenario();
  await authorizationScenario();
  await restaurantStaffScenario();
  await holidayModerationScenario();
  await couponScenario();
  await errorHandlingScenario();
  await crossCityIsolationScenario();
  await partnerStatusScenario();
  await shutdownScenario();
});
