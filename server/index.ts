import 'dotenv/config';
import express from 'express';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import type { SQLInputValue } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, statSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import QRCode from 'qrcode';
import { createSession, db, ensureUser, hashSessionToken } from './db.js';
import { validateTelegramInitData } from './telegram-auth.js';
import { parseSuperAdminTelegramIds } from './admin-config.js';
import { DEFAULT_ANIMATION, DEFAULT_BOX_TYPE, isBoxType, isOpeningAnimation } from './advent-style.js';
import { deliverApprovedWishes, generateCollagePreviewForUser, generateCollagesForCity, isCollageOpen, sendCollage, startCollageScheduler, startNotificationScheduler, startWishDeliveryScheduler, notifyOpenedHolidayTasksNow, stopTelegramBots, stopWishDeliveryScheduler } from './bots.js';
import { unlink } from 'node:fs/promises';
import { createStaffModerationNotification, getUserNotifications, markUserNotificationRead } from './notifications.js';
import { createPartnerInvitation } from './invitations.js';
import { createCollageDownloadToken, verifyCollageDownloadToken, type CollageDownloadPurpose } from './collage-download.js';
import { extractCollagePages } from './collage-render.js';
import { startStorageReportScheduler, stopStorageReportScheduler } from './storage-report.js';


const app = express();

// API responses must never be cached by browsers or Telegram WebViews.
app.set('etag', false);
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

type CalendarTimingStage = 'auth' | 'city' | 'offersSql' | 'tasksSql' | 'transform' | 'json';

type CalendarTimingStat = {
  count: number;
  totalMs: number;
  maxMs: number;
};

const calendarTimingStats: Record<CalendarTimingStage, CalendarTimingStat> = {
  auth: { count: 0, totalMs: 0, maxMs: 0 },
  city: { count: 0, totalMs: 0, maxMs: 0 },
  offersSql: { count: 0, totalMs: 0, maxMs: 0 },
  tasksSql: { count: 0, totalMs: 0, maxMs: 0 },
  transform: { count: 0, totalMs: 0, maxMs: 0 },
  json: { count: 0, totalMs: 0, maxMs: 0 },
};

function recordCalendarTiming(stage: CalendarTimingStage, elapsedMs: number) {
  if (process.env.LOAD_DIAGNOSTICS !== '1') return;

  const stat = calendarTimingStats[stage];
  stat.count++;
  stat.totalMs += elapsedMs;
  stat.maxMs = Math.max(stat.maxMs, elapsedMs);
}

// Временная диагностика производительности. Включается только через LOAD_DIAGNOSTICS=1.
if (process.env.LOAD_DIAGNOSTICS === '1') {
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();

  let activeRequests = 0;
  let completedRequests = 0;
  let totalResponseMs = 0;
  let maxResponseMs = 0;

  let previousCpu = process.cpuUsage();
  let previousTime = performance.now();
  let previousElu = performance.eventLoopUtilization();

  app.use((req, res, next) => {
    activeRequests++;
    const startedAt = performance.now();
    let counted = false;

    const finish = () => {
      if (counted) return;
      counted = true;
      activeRequests = Math.max(0, activeRequests - 1);

      if (res.writableFinished) {
        const duration = performance.now() - startedAt;
        completedRequests++;
        totalResponseMs += duration;
        maxResponseMs = Math.max(maxResponseMs, duration);
      }
    };

    res.once('finish', finish);
    res.once('close', finish);
    next();
  });

  const diagnosticsTimer = setInterval(() => {
    const now = performance.now();
    const intervalMs = now - previousTime;
    const cpu = process.cpuUsage(previousCpu);
    const cpuMs = (cpu.user + cpu.system) / 1000;
    const elu = performance.eventLoopUtilization(previousElu);

    const memory = process.memoryUsage();

    console.info('[LOAD_DIAGNOSTICS]', JSON.stringify({
      intervalMs: Math.round(intervalMs),
      calendarStages: Object.fromEntries(
        Object.entries(calendarTimingStats).map(([stage, stats]) => [
          stage,
          {
            count: stats.count,
            avgMs: stats.count ? Math.round(stats.totalMs / stats.count * 100) / 100 : 0,
            maxMs: Math.round(stats.maxMs * 100) / 100
          }
        ])
      ),
      activeRequests,
      completedRequests,
      responseAvgMs: completedRequests
        ? Math.round(totalResponseMs / completedRequests * 10) / 10
        : 0,
      responseMaxMs: Math.round(maxResponseMs * 10) / 10,
      eventLoopUtilization: Math.round(elu.utilization * 1000) / 1000,
      eventLoopDelayMs: {
        p50: Math.round(delay.percentile(50) / 1e6 * 10) / 10,
        p95: Math.round(delay.percentile(95) / 1e6 * 10) / 10,
        p99: Math.round(delay.percentile(99) / 1e6 * 10) / 10,
        max: Math.round(delay.max / 1e6 * 10) / 10
      },
      processCpuPercentOfOneCore: Math.round(cpuMs / intervalMs * 1000) / 10,
      rssMiB: Math.round(memory.rss / 1048576 * 10) / 10,
      heapUsedMiB: Math.round(memory.heapUsed / 1048576 * 10) / 10
    }));

    previousCpu = process.cpuUsage();
    previousTime = now;
    previousElu = performance.eventLoopUtilization();
    completedRequests = 0;
    totalResponseMs = 0;
    maxResponseMs = 0;
    for (const stats of Object.values(calendarTimingStats)) {
      stats.count = 0;
      stats.totalMs = 0;
      stats.maxMs = 0;
    }
    delay.reset();
  }, 10000);

  diagnosticsTimer.unref();
}

type AsyncHandler = (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>;
const asyncHandler = (handler: AsyncHandler): express.RequestHandler => (req, res, next) => {
  void handler(req, res, next).catch(next);
};

app.use(express.json({ limit: '14mb' }));
const port = Number(process.env.API_PORT ?? 3001);
const cookieName = 'advent_session';
const superAdminIdsByCity = {
  rostov: parseSuperAdminTelegramIds(process.env.SUPER_ADMIN_TELEGRAM_IDS_ROSTOV),
  krasnodar: parseSuperAdminTelegramIds(process.env.SUPER_ADMIN_TELEGRAM_IDS_KRASNODAR),
};
for (const [cityId, config] of Object.entries(superAdminIdsByCity)) {
  const envName = cityId === 'rostov' ? 'SUPER_ADMIN_TELEGRAM_IDS_ROSTOV' : 'SUPER_ADMIN_TELEGRAM_IDS_KRASNODAR';
  if (config.invalidCount) console.warn(`${envName} contains ${config.invalidCount} invalid item(s); no ID values were logged.`);
  if (config.duplicateCount) console.warn(`${envName} contains ${config.duplicateCount} duplicate item(s).`);
  if (config.excessCount) console.warn(`${envName}: only four unique superadmin Telegram IDs are supported; ${config.excessCount} extra item(s) were ignored.`);
}
if (!process.env.BOT_TOKEN_ROSTOV) console.warn('Telegram authentication is unavailable for Rostov: BOT_TOKEN_ROSTOV is not configured.');
if (!process.env.BOT_TOKEN_KRASNODAR) console.warn('Telegram authentication is unavailable for Krasnodar: BOT_TOKEN_KRASNODAR is not configured.');

type City = { id: string; name: string };

function calendarDoorLimit(cityId: string) {
  const setting = db.prepare('SELECT door_count FROM city_calendar_settings WHERE city_id = ?').get(cityId) as { door_count: number } | undefined;
  return Math.max(1, Math.min(31, Number(setting?.door_count ?? (cityId === 'krasnodar' ? 31 : 25))));
}
type Partner = { id: number; city_id: string; name: string; username: string; role: string; organization_id?: number | null; telegram_id?: string | null; is_superadmin?: number; active?: number; short_code?: string | null; status?: string };
type Offer = { id: number; city_id: string; door: number; title: string; description: string; terms: string; image_url: string | null; partner_id: number | null; opens_at: string; expires_at: string | null; max_claims: number | null; active: number; box_type?: string; animation_type?: string; redemption_format?: 'qr' | 'text'; redemption_mode?: 'individual' | 'shared'; redemption_code?: string | null; promo_code?: string | null; partner_name?: string | null; partner_description?: string | null; partner_logo_url?: string | null; partner_address?: string | null; partner_phone?: string | null; partner_website_url?: string | null; partner_social_url?: string | null; partner_booking_url?: string | null; action_url?: string | null; action_label?: string | null };
type Session = { principal_type: 'user' | 'partner'; principal_id: number; city_id: string; expires_at: string };

const cityByIdStatement = db.prepare(
  'SELECT id, name FROM cities WHERE id = ?'
);

const userSessionStatement = db.prepare(`
  SELECT u.id, u.telegram_id
  FROM sessions s
  JOIN users u ON u.id = s.principal_id
  WHERE s.token_hash = ?
    AND s.city_id = ?
    AND s.principal_type = 'user'
    AND s.expires_at > ?
`);

const calendarOffersStatement = db.prepare(`
  SELECT o.id, o.door, o.title, o.description, o.terms, o.image_url, o.box_type, o.animation_type, o.redemption_format, o.redemption_mode, o.promo_code,
    p.name AS partner_name, p.description AS partner_description, p.logo_url AS partner_logo_url,
    p.address AS partner_address, p.phone AS partner_phone, p.website_url AS partner_website_url,
    p.social_url AS partner_social_url, p.booking_url AS partner_booking_url,
    o.action_url, o.action_label,
    o.opens_at, o.expires_at, c.public_id, c.redemption_code, c.status AS coupon_status,
    t.id AS holiday_task_id, t.type AS holiday_task_type, t.title AS holiday_task_title,
    t.description AS holiday_task_description, t.max_photos AS holiday_task_max_photos
  FROM offers o
  LEFT JOIN coupons c ON c.offer_id = o.id AND c.user_id = ?
  LEFT JOIN partners p ON p.id = o.partner_id
  LEFT JOIN advent_tasks t ON t.city_id = o.city_id AND t.door = o.door AND t.active = 1
  WHERE o.city_id = ? AND o.door > 0 AND (o.active = 1 OR c.id IS NOT NULL)
  ORDER BY o.door
`);

const calendarHolidayTasksStatement = db.prepare(`
  SELECT id, door, type, title, description, max_photos
  FROM advent_tasks
  WHERE city_id = ? AND door > 0 AND active = 1
    AND datetime(opens_at) <= datetime('now')
    AND (closes_at IS NULL OR datetime(closes_at) >= datetime('now'))
  ORDER BY door
`);

app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'tg-mini-app-advent-api' }));
app.get('/api/public/city/:cityId', (req, res) => {
  const city = db.prepare('SELECT id, name, bot_username FROM cities WHERE id = ?').get(req.params.cityId) as { id: string; name: string; bot_username: string | null } | undefined;
  if (!city) return res.status(404).json({ error: 'Город не найден.' });
  res.json({ id: city.id, name: city.name, botUsername: city.bot_username, contactUrl: city.bot_username ? `https://t.me/${city.bot_username}` : null });
});

function convertImageToWebp(input: Buffer): Promise<Buffer> {
  return new Promise((resolveOutput, reject) => {
    const child = spawn('convert', [
      '-limit', 'memory', '256MiB',
      '-limit', 'map', '512MiB',
      '-limit', 'time', '20',
      '-', '-auto-orient', '-strip', '-resize', '1920x1920>',
      '-quality', '82', 'webp:-',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    const output: Buffer[] = [];
    const errors: Buffer[] = [];
    let outputBytes = 0;
    let settled = false;
    let timeout: NodeJS.Timeout;
    const finish = (error?: Error, result?: Buffer) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (error) reject(error);
      else if (result?.length) resolveOutput(result);
      else reject(new Error('Image conversion produced an empty file.'));
    };
    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > 10 * 1024 * 1024) {
        child.kill('SIGKILL');
        finish(new Error('Converted image exceeds 10 MB.'));
        return;
      }
      output.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (errors.reduce((sum, item) => sum + item.length, 0) < 4096) errors.push(chunk);
    });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (code !== 0) return finish(new Error(Buffer.concat(errors).toString('utf8').slice(0, 500) || 'Unsupported or invalid image.'));
      finish(undefined, Buffer.concat(output));
    });
    timeout = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error('Image conversion timed out.'));
    }, 25_000);
    child.stdin.on('error', (error) => finish(error));
    child.stdin.end(input);
  });
}

app.post('/api/partner/uploads', requirePartner, requireOrganizer, asyncHandler(async (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Только организатор может загружать изображения.' });
  const { dataUrl } = req.body as { dataUrl?: string };
  const match = typeof dataUrl === 'string'
    ? /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|tiff|avif|heic|heif);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl)
    : null;
  if (!match) return res.status(400).json({ error: 'Поддерживаются изображения PNG, JPEG, WebP, GIF, BMP, TIFF, AVIF и HEIC.' });
  const input = Buffer.from(match[1], 'base64');
  if (!input.length || input.length > 10 * 1024 * 1024) return res.status(413).json({ error: 'Размер исходного изображения должен быть не больше 10 МБ.' });
  let webp: Buffer;
  try {
    webp = await convertImageToWebp(input);
  } catch (error) {
    console.error('Image to WebP conversion failed:', error instanceof Error ? error.message : error);
    return res.status(422).json({ error: 'Не удалось обработать изображение. Проверьте формат и целостность файла.' });
  }
  const name = `${partner.city_id}-${randomBytes(12).toString('hex')}.webp`;
  const directory = resolve(process.env.UPLOADS_PATH ?? './data/uploads');
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, name), webp, { flag: 'wx' });
  res.status(201).json({ url: `/uploads/${name}`, format: 'webp', size: webp.length });
}));

function cookieToken(req: express.Request, cityId: string) {
  const prefix = `${cookieName}_${cityId}=`;
  const item = (req.header('cookie') ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return item?.slice(prefix.length);
}

function findSession(req: express.Request) {
  const cityId = req.header('x-advent-city');
  if (!cityId) return undefined;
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
  return cityByIdStatement.get(cityId) as City | undefined;
}

function configuredSuperAdmins(cityId: string) {
  return cityId === 'rostov' ? superAdminIdsByCity.rostov.ids
    : cityId === 'krasnodar' ? superAdminIdsByCity.krasnodar.ids : new Set<string>();
}

// Revoke city-scoped top-level privileges and sessions when an ID is removed from that city's .env list.
for (const cityId of ['rostov', 'krasnodar']) {
  const config = cityId === 'rostov' ? superAdminIdsByCity.rostov : superAdminIdsByCity.krasnodar;
  if (config.invalidCount === 0 && config.excessCount === 0) {
    for (const stale of db.prepare('SELECT id, telegram_id FROM partners WHERE city_id = ? AND is_superadmin = 1 AND telegram_id IS NOT NULL').all(cityId) as { id: number; telegram_id: string }[]) {
      if (!configuredSuperAdmins(cityId).has(stale.telegram_id)) {
        db.prepare("UPDATE partners SET active = 0, role = 'partner', is_superadmin = 0 WHERE id = ?").run(stale.id);
        db.prepare("DELETE FROM sessions WHERE principal_type = 'partner' AND principal_id = ? AND city_id = ?").run(stale.id, cityId);
      }
    }
  }
}

// Legacy non-superadmin organizer accounts are downgraded; only .env admins manage the city.
db.prepare("UPDATE partners SET role = 'partner', is_superadmin = 0 WHERE role = 'organizer' AND is_superadmin = 0").run();
db.prepare("UPDATE partner_invitations SET status = 'expired' WHERE role = 'organizer' AND status = 'pending'").run();

// Provision only the four configured superadmins for their own city.
const provisionSuperAdmin = db.prepare(`INSERT INTO partners(city_id, name, username, password_hash, telegram_id, is_superadmin, role, active, status)
  VALUES (?, 'Главный администратор', ?, 'telegram-only', ?, 1, 'organizer', 1, 'active')`);
for (const cityId of ['rostov', 'krasnodar']) {
  for (const telegramId of configuredSuperAdmins(cityId)) {
    const existing = db.prepare('SELECT id FROM partners WHERE city_id = ? AND telegram_id = ?').get(cityId, telegramId) as { id: number } | undefined;
    if (existing) db.prepare("UPDATE partners SET role = 'organizer', is_superadmin = 1, active = 1, status = 'active' WHERE id = ?").run(existing.id);
    else provisionSuperAdmin.run(cityId, `tg_${cityId}_${telegramId}`, telegramId);
  }
}

function partnerHasAccess(partner: Pick<Partner, 'active' | 'status'> | undefined) {
  return Boolean(partner?.active && (partner.status ?? 'active') === 'active');
}

function resolveTelegramPartner(req: express.Request, res: express.Response, cityId: string, telegramUser: NonNullable<ReturnType<typeof validateTelegramInitData>>) {
  const telegramId = String(telegramUser.id);
  const isSuperadmin = configuredSuperAdmins(cityId).has(telegramId);
  let partner = db.prepare("SELECT p.id, p.city_id, p.name, p.username, CASE WHEN ps.staff_partner_id IS NOT NULL THEN 'staff' ELSE p.role END AS role, p.telegram_id, p.is_superadmin, p.active, COALESCE(p.status, 'active') AS status, ps.organization_id FROM partners p LEFT JOIN partner_staff ps ON ps.staff_partner_id = p.id WHERE p.city_id = ? AND p.telegram_id = ?")
    .get(cityId, telegramId) as Partner | undefined;
  if (isSuperadmin) {
    if (partner) db.prepare("UPDATE partners SET role = 'organizer', is_superadmin = 1, active = 1, status = 'active', name = ? WHERE id = ?").run(`${telegramUser.first_name || 'Главный администратор'}`, partner.id);
    else {
      const username = `tg_${cityId}_${telegramId}`;
      const created = db.prepare("INSERT INTO partners(city_id,name,username,password_hash,telegram_id,is_superadmin,role,status) VALUES(?,?,?,'telegram-only',?,1,'organizer','active') RETURNING id")
        .get(cityId, telegramUser.first_name || 'Главный администратор', username, telegramId) as { id: number };
      partner = { id: created.id, city_id: cityId, name: telegramUser.first_name || 'Главный администратор', username, role: 'organizer', telegram_id: telegramId, is_superadmin: 1, active: 1 };
    }
    if (partner) { partner.is_superadmin = 1; partner.role = 'organizer'; partner.active = 1; }
  }
  if (!partnerHasAccess(partner)) return undefined;
  if (!partner) return undefined;
  const currentSession = findSession(req);
  if (currentSession?.principal_type !== 'partner' || currentSession.principal_id !== partner.id || currentSession.city_id !== cityId) {
    const session = createSession('partner', partner.id, cityId);
    setSessionCookie(res, session.token, cityId);
  }
  return partner;
}

function resolveTelegramUser(req: express.Request, res: express.Response, cityId: string, telegramUser: NonNullable<ReturnType<typeof validateTelegramInitData>>) {
  const telegramId = `${cityId}:${telegramUser.id}`;
  const user = ensureUser(telegramId, telegramUser.first_name);
  const current = findSession(req);
  if (current?.principal_type !== 'user' || current.principal_id !== user.id || current.city_id !== cityId) {
    const session = createSession('user', user.id, cityId);
    setSessionCookie(res, session.token, cityId);
  }
  return user;
}

function requireUser(req: express.Request, res: express.Response, next: express.NextFunction) {
  const initData = req.header('x-telegram-init-data');
  const queryCity = typeof req.query.city === 'string' ? req.query.city : undefined;
  const cityId = req.header('x-advent-city') ?? queryCity;
  if (cityId && !req.header('x-advent-city')) req.headers['x-advent-city'] = cityId;
  if (initData) {
    if (!cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Не удалось определить город.' });
    const telegramUser = validateTelegramInitData(req);
    if (!telegramUser) return res.status(401).json({ error: 'Не удалось проверить данные Telegram. Откройте Mini App из бота.' });
    // Staff identities must never be silently provisioned as participant accounts.
    if (resolveTelegramPartner(req, res, cityId, telegramUser)) return res.status(403).json({ error: 'Этот аккаунт использует административный или партнёрский кабинет.' });
    const user = resolveTelegramUser(req, res, cityId, telegramUser);
    if (!user) return res.status(401).json({ error: 'Не удалось проверить данные Telegram. Откройте Mini App из бота.' });
    res.locals.user = { id: user.id };
    return next();
  }
  const sessionToken = cityId ? cookieToken(req, cityId) : undefined;
  if (cityId && sessionToken) {
    const user = userSessionStatement.get(
      hashSessionToken(sessionToken),
      cityId,
      new Date().toISOString()
    ) as { id: number; telegram_id: string } | undefined;

    if (user) {
      db.prepare("INSERT OR IGNORE INTO city_analytics_events(city_id, event_type, telegram_id) VALUES (?, 'miniapp_open', ?)").run(cityId, user.telegram_id.slice(user.telegram_id.indexOf(':') + 1));
      res.locals.user = user;
      return next();
    }
  }
  return res.status(401).json({ error: 'Откройте приложение из Telegram.' });
}

function requireNotificationAccess(req: express.Request, res: express.Response, next: express.NextFunction) {
  const cityId = req.header('x-advent-city');
  const initData = req.header('x-telegram-init-data');
  if (!cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Не удалось определить город.' });
  if (initData) {
    const telegramUser = validateTelegramInitData(req);
    if (!telegramUser) return res.status(401).json({ error: 'Откройте приложение из Telegram.' });
    const partner = resolveTelegramPartner(req, res, cityId, telegramUser);
    if (partner?.role === 'organizer' && partner.telegram_id) {
      const staffUser = ensureUser(`${cityId}:${partner.telegram_id}`, partner.name);
      res.locals.user = { id: staffUser.id };
      return next();
    }
    const user = resolveTelegramUser(req, res, cityId, telegramUser);
    if (!user) return res.status(401).json({ error: 'Откройте приложение из Telegram.' });
    res.locals.user = { id: user.id };
    return next();
  }
  const session = findSession(req);
  if (!session || session.city_id !== cityId) return res.status(401).json({ error: 'Откройте приложение из Telegram.' });
  if (session.principal_type === 'user') { res.locals.user = { id: session.principal_id }; return next(); }
  const partner = db.prepare("SELECT id, name, role, telegram_id FROM partners WHERE id = ? AND city_id = ? AND active = 1 AND COALESCE(status, 'active') = 'active'")
    .get(session.principal_id, cityId) as { id: number; name: string; role: string; telegram_id: string | null } | undefined;
  if (!partner || partner.role !== 'organizer' || !partner.telegram_id) return res.status(403).json({ error: 'Нет доступа к уведомлениям модерации.' });
  const staffUser = ensureUser(`${cityId}:${partner.telegram_id}`, partner.name);
  res.locals.user = { id: staffUser.id };
  return next();
}

function requirePartner(req: express.Request, res: express.Response, next: express.NextFunction) {
  const queryCity = typeof req.query.city === 'string' ? req.query.city : undefined;
  const cityId = req.header('x-advent-city') ?? queryCity;
  if (cityId && !req.header('x-advent-city')) req.headers['x-advent-city'] = cityId;
  const initData = req.header('x-telegram-init-data');
  if (initData) {
    if (!cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Не удалось определить город.' });
    const telegramUser = validateTelegramInitData(req);
    const telegramPartner = telegramUser ? resolveTelegramPartner(req, res, cityId, telegramUser) : undefined;
    if (!telegramPartner) return res.status(403).json({ error: 'У этого Telegram-аккаунта нет доступа к кабинету.' });
    res.locals.partner = telegramPartner;
    if (telegramPartner.role === 'staff' && !req.path.startsWith('/api/partner/coupons/')) return res.status(403).json({ error: 'Сотрудникам заведения доступна только проверка промокодов.' });
    return next();
  }
  const session = findSession(req);
  if (session?.principal_type !== 'partner' || session.city_id !== cityId) return res.status(401).json({ error: 'Откройте кабинет из Telegram или войдите в кабинет этого города.' });
  const partner = db.prepare("SELECT p.id, p.city_id, p.name, p.username, CASE WHEN ps.staff_partner_id IS NOT NULL THEN 'staff' ELSE p.role END AS role, p.telegram_id, p.is_superadmin, p.active, COALESCE(p.status, 'active') AS status, ps.organization_id FROM partners p LEFT JOIN partner_staff ps ON ps.staff_partner_id = p.id WHERE p.id = ?").get(session.principal_id) as Partner | undefined;
  if (!partnerHasAccess(partner)) return res.status(401).json({ error: 'Доступ отключён.' });
  res.locals.partner = partner;
  if (partner?.role === 'staff' && !req.path.startsWith('/api/partner/coupons/')) return res.status(403).json({ error: 'Сотрудникам заведения доступна только проверка промокодов.' });
  next();
}

function requireOrganizer(_req: express.Request, res: express.Response, next: express.NextFunction) {
  const partner = res.locals.partner as Partner | undefined;
  if (!partnerHasAccess(partner) || partner?.role !== 'organizer') return res.status(403).json({ error: 'Недостаточно прав для управления календарём.' });
  return next();
}

app.get('/api/auth/session', (req, res) => {
  const cityId = req.header('x-advent-city');
  if (cityId && cityExists(cityId)) {
    const initData = req.header('x-telegram-init-data');
    if (initData) {
      const telegramUser = validateTelegramInitData(req);
      if (!telegramUser) return res.status(401).json({ error: 'Не удалось проверить данные Telegram. Откройте Mini App из бота.' });
      const telegramPartner = resolveTelegramPartner(req, res, cityId, telegramUser);
      if (telegramPartner) {
        const organization = telegramPartner.organization_id ? db.prepare('SELECT name FROM partners WHERE id = ?').get(telegramPartner.organization_id) as { name: string } | undefined : undefined;
        return res.json({ authenticated: true, kind: 'partner', cityId, access: { calendar: true, partner: telegramPartner.role === 'partner', organizer: telegramPartner.role === 'organizer', superadmin: Boolean(telegramPartner.is_superadmin), redeem: telegramPartner.role === 'staff' || telegramPartner.role === 'partner' }, partner: { id: telegramPartner.id, cityId, name: telegramPartner.name, role: telegramPartner.role, isSuperadmin: Boolean(telegramPartner.is_superadmin), organizationId: telegramPartner.organization_id ?? null, organizationName: organization?.name ?? null, photoUrl: telegramUser.photo_url ?? null } });
      }
      const user = resolveTelegramUser(req, res, cityId, telegramUser)!;
      db.prepare("INSERT OR IGNORE INTO city_analytics_events(city_id, event_type, telegram_id) VALUES (?, 'miniapp_open', ?)").run(cityId, telegramUser.id);
      return res.json({ authenticated: true, kind: 'user', cityId, access: { calendar: true, partner: false, organizer: false, superadmin: false }, user: { id: user.id, name: user.first_name, photoUrl: telegramUser.photo_url ?? null } });
    }
  }
  const session = findSession(req);
  if (!session) return res.json({ authenticated: false });
  if (session.principal_type === 'user') {
    const user = db.prepare('SELECT id, first_name FROM users WHERE id = ?').get(session.principal_id) as { id: number; first_name: string } | undefined;
    if (user) return res.json({ authenticated: true, kind: 'user', cityId: session.city_id, access: { calendar: true, partner: false, organizer: false, superadmin: false }, user: { id: user.id, name: user.first_name, photoUrl: null } });
  } else {
    const partner = db.prepare("SELECT p.id, p.city_id, p.name, CASE WHEN ps.staff_partner_id IS NOT NULL THEN 'staff' ELSE p.role END AS role, p.is_superadmin, p.active, COALESCE(p.status, 'active') AS status, ps.organization_id FROM partners p LEFT JOIN partner_staff ps ON ps.staff_partner_id = p.id WHERE p.id = ?").get(session.principal_id) as (Partner & { city_id: string }) | undefined;
    if (partner && partner.city_id === session.city_id && partnerHasAccess(partner)) {
      const organization = partner.organization_id ? db.prepare('SELECT name FROM partners WHERE id = ?').get(partner.organization_id) as { name: string } | undefined : undefined;
      return res.json({ authenticated: true, kind: 'partner', cityId: session.city_id, access: { calendar: true, partner: partner.role === 'partner', organizer: partner.role === 'organizer', superadmin: Boolean(partner.is_superadmin), redeem: partner.role === 'staff' || partner.role === 'partner' }, partner: { id: partner.id, cityId: partner.city_id, name: partner.name, role: partner.role, isSuperadmin: Boolean(partner.is_superadmin), organizationId: partner.organization_id ?? null, organizationName: organization?.name ?? null, photoUrl: null } });
    }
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

app.get('/api/calendar/:cityId',
  (req, res, next) => {
    const startedAt = performance.now();
    let recorded = false;

    const finish = () => {
      if (recorded) return;
      recorded = true;
      recordCalendarTiming('auth', performance.now() - startedAt);
    };

    res.once('finish', finish);
    res.once('close', finish);

    requireUser(req, res, () => {
      finish();
      next();
    });
  },
  (req, res) => {
    const cityStartedAt = performance.now();
    const city = cityExists(req.params.cityId);
    recordCalendarTiming('city', performance.now() - cityStartedAt);

    if (!city) return res.status(404).json({ error: 'Город не найден.' });
    if (city.id !== req.header('x-advent-city')) return res.status(403).json({ error: 'Откройте календарь своего города.' });

    const userId = res.locals.user.id as number;

    const offersStartedAt = performance.now();
    const offers = calendarOffersStatement.all(userId, city.id) as (Offer & {
      public_id?: string;
      coupon_status?: string;
      holiday_task_id?: number;
      holiday_task_type?: 'wish' | 'photo';
      holiday_task_title?: string;
      holiday_task_description?: string;
      holiday_task_max_photos?: number;
    })[];
    recordCalendarTiming('offersSql', performance.now() - offersStartedAt);

    const tasksStartedAt = performance.now();
    const holidayTasks = calendarHolidayTasksStatement.all(city.id);
    recordCalendarTiming('tasksSql', performance.now() - tasksStartedAt);

    const transformStartedAt = performance.now();

    const payload = {
      city,
      doors: calendarDoorLimit(city.id),
      holidayTasks,
      offers: offers.filter((offer) => offer.door <= calendarDoorLimit(city.id)).map((offer) => {
        const revealed = Date.now() >= Date.parse(offer.opens_at) || Boolean(offer.public_id);
        return {
        ...offer,
        title: revealed ? offer.title : '', description: revealed ? offer.description : '', terms: revealed ? offer.terms : '', image_url: revealed ? offer.image_url : null,
        partner_name: revealed ? offer.partner_name : null, partner_description: revealed ? offer.partner_description : null, partner_logo_url: revealed ? offer.partner_logo_url : null,
        partner_address: revealed ? offer.partner_address : null, partner_phone: revealed ? offer.partner_phone : null, partner_website_url: revealed ? offer.partner_website_url : null,
        partner_social_url: revealed ? offer.partner_social_url : null, partner_booking_url: revealed ? offer.partner_booking_url : null,
        action_url: revealed ? offer.action_url : null, action_label: revealed ? offer.action_label : null, promo_code: revealed ? offer.promo_code : null, redemption_code: revealed ? offer.redemption_code : null,
        public_id: revealed ? offer.public_id : null, coupon_status: revealed ? offer.coupon_status : null,
        holiday_task_id: revealed ? offer.holiday_task_id : null, holiday_task_type: revealed ? offer.holiday_task_type : null,
        holiday_task_title: revealed ? offer.holiday_task_title : null, holiday_task_description: revealed ? offer.holiday_task_description : null, holiday_task_max_photos: revealed ? offer.holiday_task_max_photos : null,
        holidayTask: revealed && offer.holiday_task_id ? {
          id: offer.holiday_task_id,
          type: offer.holiday_task_type,
          title: offer.holiday_task_title,
          description: offer.holiday_task_description,
          maxPhotos: offer.holiday_task_max_photos
        } : null,
        expired: Boolean(offer.expires_at && Date.now() > Date.parse(offer.expires_at)),
        available: Date.now() >= Date.parse(offer.opens_at) && (!offer.expires_at || Date.now() <= Date.parse(offer.expires_at)),
        coupon: revealed && offer.public_id ? {
          id: offer.public_id,
          status: offer.coupon_status,
          redemptionCode: offer.redemption_code ?? null
        } : null,
      }; })
    };

    recordCalendarTiming('transform', performance.now() - transformStartedAt);

    const jsonStartedAt = performance.now();
    res.json(payload);
    recordCalendarTiming('json', performance.now() - jsonStartedAt);
  }
);

async function generateQr(value: string) {
  if (process.env.NODE_ENV === 'test' && process.env.TEST_FORCE_QR_ERROR === '1') throw new Error('TEST_QR_GENERATION_FAILURE');
  return QRCode.toDataURL(value);
}

app.post('/api/offers/:offerId/claim', requireUser, asyncHandler(async (req, res) => {
  const userId = res.locals.user.id as number;
  const offer = db.prepare('SELECT * FROM offers WHERE id = ? AND active = 1').get(Number(req.params.offerId)) as Offer | undefined;
  if (!offer || offer.city_id !== req.header('x-advent-city')) return res.status(404).json({ error: 'Предложение не найдено.' });
  if (Date.now() < Date.parse(offer.opens_at)) return res.status(403).json({ error: 'Это окошко ещё закрыто.' });
  if (offer.expires_at && Date.now() > Date.parse(offer.expires_at)) return res.status(410).json({ error: 'Срок действия предложения закончился.' });

  if (offer.redemption_mode === 'shared') {
    const sharedCode = String(offer.promo_code ?? '').trim();
    if (!sharedCode) return res.status(409).json({ error: 'Для общего промокода не задано значение.' });
    try {
      db.exec('BEGIN IMMEDIATE');
      let coupon = db.prepare('SELECT public_id FROM coupons WHERE offer_id = ? AND user_id = ?').get(offer.id, userId) as { public_id: string } | undefined;
      if (!coupon) {
        if (offer.max_claims !== null) {
          const count = (db.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ?').get(offer.id) as { count: number }).count;
          if (count >= offer.max_claims) throw new Error('LIMIT_REACHED');
        }
        const publicId = randomBytes(10).toString('hex');
        db.prepare('INSERT INTO coupons(public_id, secret_hash, redemption_code, offer_id, user_id) VALUES (?, ?, NULL, ?, ?)')
          .run(publicId, createHash('sha256').update(publicId).digest('hex'), offer.id, userId);
        coupon = { public_id: publicId };
      }
      db.exec('COMMIT');
      return res.status(201).json({ id: coupon.public_id, qr: null, redemptionCode: sharedCode, redemptionFormat: 'text', shared: true });
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* no open transaction */ }
      if (error instanceof Error && error.message === 'LIMIT_REACHED') return res.status(409).json({ error: 'Предложение уже закончилось.' });
      throw error;
    }
  }

  const partner = db.prepare('SELECT short_code FROM partners WHERE id = ? AND city_id = ?').get(offer.partner_id, offer.city_id) as { short_code?: string | null } | undefined;
  if (!partner?.short_code) return res.status(409).json({ error: 'Для этого заведения администратор ещё не настроил короткое имя промокода.' });
  const cityCode = offer.city_id === 'rostov' ? 'RND' : 'KRD';
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const makeCode = () => {
    let suffix = '';
    let candidate = '';
    do {
      suffix = Array.from(randomBytes(5), (byte) => alphabet[byte & 31]).join('');
      candidate = `${cityCode}-${partner.short_code}-${suffix}`;
    } while (db.prepare('SELECT id FROM coupons WHERE redemption_code = ?').get(candidate));
    return candidate;
  };
  try {
    const beforeTransaction = db.prepare('SELECT public_id, redemption_code FROM coupons WHERE offer_id = ? AND user_id = ?').get(offer.id, userId) as { public_id: string; redemption_code: string | null } | undefined;
    const candidateCode = beforeTransaction?.redemption_code ?? makeCode();
    const preparedQr = offer.redemption_format === 'qr' ? await generateQr(candidateCode) : null;

    db.exec('BEGIN IMMEDIATE');
    const existing = db.prepare('SELECT public_id, redemption_code FROM coupons WHERE offer_id = ? AND user_id = ?').get(offer.id, userId) as { public_id: string; redemption_code: string | null } | undefined;
    let id = existing?.public_id;
    let redemptionCode = existing?.redemption_code ?? candidateCode;
    if (!id && offer.max_claims !== null) {
      const count = (db.prepare('SELECT COUNT(*) AS count FROM coupons WHERE offer_id = ?').get(offer.id) as { count: number }).count;
      if (count >= offer.max_claims) throw new Error('LIMIT_REACHED');
    }
    if (!id) {
      const publicId = randomBytes(10).toString('hex');
      db.prepare('INSERT INTO coupons(public_id, secret_hash, redemption_code, offer_id, user_id) VALUES (?, ?, ?, ?, ?)')
        .run(publicId, createHash('sha256').update(publicId).digest('hex'), redemptionCode, offer.id, userId);
      if (process.env.NODE_ENV === 'test' && process.env.TEST_FORCE_CLAIM_ERROR === '1') throw new Error('TEST_CLAIM_FAILURE');
      id = publicId;
    } else if (!existing?.redemption_code) {
      db.prepare('UPDATE coupons SET redemption_code = ? WHERE public_id = ? AND redemption_code IS NULL').run(redemptionCode, id);
    }
    const row = db.prepare('SELECT redemption_code FROM coupons WHERE public_id = ?').get(id) as { redemption_code: string } | undefined;
    redemptionCode = row?.redemption_code ?? redemptionCode;
    db.exec('COMMIT');

    const qr = offer.redemption_format === 'qr'
      ? (redemptionCode === candidateCode && preparedQr ? preparedQr : await generateQr(redemptionCode))
      : null;
    res.status(201).json({ id, qr, redemptionCode, redemptionFormat: offer.redemption_format ?? 'qr' });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no open transaction */ }
    if (error instanceof Error && error.message === 'LIMIT_REACHED') return res.status(409).json({ error: 'Предложение уже закончилось.' });
    throw error;
  }
}));

app.get('/api/coupons/:publicId/qr', requireUser, asyncHandler(async (req, res) => {
  const row = db.prepare(`SELECT c.public_id, c.redemption_code, c.offer_id, c.status, o.city_id, o.redemption_format
    FROM coupons c JOIN users u ON u.id = c.user_id JOIN offers o ON o.id = c.offer_id
    WHERE c.public_id = ? AND u.id = ? AND o.city_id = ?`)
    .get(req.params.publicId, res.locals.user.id, req.header('x-advent-city') ?? '') as { public_id: string; redemption_code?: string | null; offer_id: number; city_id: string; status: string; redemption_format?: string } | undefined;
  if (!row) return res.status(404).json({ error: 'Купон не найден.' });
  let redemptionCode = row.redemption_code ?? null;
  if (!redemptionCode) {
    const partner = db.prepare('SELECT short_code FROM partners WHERE id = (SELECT partner_id FROM offers WHERE id = ?)').get(row.offer_id) as { short_code: string | null } | undefined;
    if (!partner?.short_code) return res.status(409).json({ error: 'Для заведения не настроено короткое имя промокода.' });
    const prefix = row.city_id === 'rostov' ? 'RND' : 'KRD';
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let candidate = '';
    do {
      candidate = `${prefix}-${partner.short_code}-${Array.from(randomBytes(5), (byte) => alphabet[byte & 31]).join('')}`;
    } while (db.prepare('SELECT id FROM coupons WHERE redemption_code = ?').get(candidate));
    db.prepare('UPDATE coupons SET redemption_code = ? WHERE public_id = ? AND redemption_code IS NULL').run(candidate, row.public_id);
    redemptionCode = candidate;
  }
  const qr = row.redemption_format === 'text' ? null : await generateQr(redemptionCode);
  res.json({ qr, status: row.status, redemptionCode, redemptionFormat: row.redemption_format ?? 'qr' });
}));

app.post('/api/partner/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) return res.status(401).json({ error: 'Введите логин и пароль.' });
  const cityId = req.header('x-advent-city');
  if (!cityId || req.body?.cityId !== cityId || !cityExists(cityId)) return res.status(400).json({ error: 'Откройте кабинет своего города.' });
  const partner = db.prepare("SELECT * FROM partners WHERE username = ?").get(username) as (Partner & { password_hash: string }) | undefined;
  if (!partner || partner.city_id !== cityId || !partnerHasAccess(partner)) return res.status(401).json({ error: 'Неверный логин или пароль для этого города.' });
  const [salt, storedHex] = partner.password_hash.split(':');
  const actual = scryptSync(password, salt, 64); const expected = Buffer.from(storedHex, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.status(401).json({ error: 'Неверный логин или пароль.' });
  const session = createSession('partner', partner.id, cityId);
  setSessionCookie(res, session.token, cityId);
  res.json({ partner: { id: partner.id, cityId: partner.city_id, name: partner.name, role: partner.role } });
});

app.post('/api/partner/coupons/inspect', requirePartner, (req, res) => {
  const rawCode = String(req.body?.code ?? '').trim();
  const code = rawCode.toUpperCase();
  const partner = res.locals.partner as Partner;
  const organizationId = partner.role === 'staff' ? partner.organization_id : partner.id;
  if (!organizationId) return res.status(403).json({ error: 'Сотрудник не привязан к заведению.' });
  const row = db.prepare(`SELECT c.id AS coupon_id, c.public_id, c.redemption_code, c.status, o.title, o.terms, o.expires_at, p.name AS partner_name
    FROM coupons c JOIN offers o ON o.id = c.offer_id LEFT JOIN partners p ON p.id = o.partner_id
    WHERE (lower(c.public_id) = lower(?) OR c.redemption_code = ?) AND o.city_id = ? AND o.partner_id = ?`)
    .get(rawCode, code, partner.city_id, organizationId) as { coupon_id: number; public_id: string; redemption_code?: string | null; status: string; title: string; terms: string; expires_at: string | null; partner_name: string | null } | undefined;
  if (!row) return res.status(404).json({ valid: false, error: 'Код не найден для вашей организации.' });
  const expired = row.expires_at && Date.now() > Date.parse(row.expires_at);
  res.json({ valid: row.status === 'active' && !expired, status: expired ? 'expired' : row.status, offer: { title: row.title, terms: row.terms, partner: row.partner_name } });
});

app.post('/api/partner/coupons/redeem', requirePartner, (req, res) => {
  const rawCode = String(req.body?.code ?? '').trim();
  const code = rawCode.toUpperCase();
  const partner = res.locals.partner as Partner;
  const organizationId = partner.role === 'staff' ? partner.organization_id : partner.id;
  if (!organizationId) return res.status(403).json({ error: 'Сотрудник не привязан к заведению.' });
  // Conditional update serializes simultaneous redemption attempts.
  const result = db.prepare(`UPDATE coupons SET status = 'redeemed', redeemed_at = CURRENT_TIMESTAMP, redeemed_by = ?,
      redeemed_method = (SELECT redemption_format FROM offers WHERE offers.id = coupons.offer_id)
      WHERE (lower(public_id) = lower(?) OR redemption_code = ?) AND status = 'active' AND offer_id IN
      (SELECT id FROM offers WHERE city_id = ? AND partner_id = ?
        AND (expires_at IS NULL OR julianday(expires_at) >= julianday('now')))`)
    .run(partner.id, rawCode, code, partner.city_id, organizationId);
  if (result.changes === 1) {
    const coupon = db.prepare('SELECT id FROM coupons WHERE (lower(public_id) = lower(?) OR redemption_code = ?)').get(rawCode, code) as { id: number } | undefined;
    if (coupon) db.prepare('INSERT INTO coupon_redemption_audit(coupon_id, organization_id, staff_partner_id, method) VALUES (?, ?, ?, (SELECT redemption_format FROM offers JOIN coupons ON coupons.offer_id = offers.id WHERE coupons.id = ?))').run(coupon.id, organizationId, partner.id, coupon.id);
  }
  if (result.changes !== 1) return res.status(409).json({ redeemed: false, error: 'Код уже использован или недействителен.' });
  res.json({ redeemed: true });
});

app.get('/api/partner/profile', requirePartner, (req, res) => {
  const partner = res.locals.partner as Partner;
  const profile = db.prepare('SELECT id, name, description, logo_url, address, phone, website_url, social_url, booking_url FROM partners WHERE id = ? AND city_id = ?')
    .get(partner.id, partner.city_id);
  res.json(profile);
});

app.patch('/api/partner/profile', requirePartner, (req, res) => {
  const partner = res.locals.partner as Partner;
  const body = req.body ?? {};
  const fields = {
    description: String(body.description ?? '').trim().slice(0, 600),
    logo_url: body.logoUrl ? String(body.logoUrl).trim().slice(0, 1000) : null,
    address: String(body.address ?? '').trim().slice(0, 240),
    phone: String(body.phone ?? '').trim().slice(0, 40),
    website_url: body.websiteUrl ? String(body.websiteUrl).trim().slice(0, 500) : null,
    social_url: body.socialUrl ? String(body.socialUrl).trim().slice(0, 500) : null,
    booking_url: body.bookingUrl ? String(body.bookingUrl).trim().slice(0, 500) : null,
  };
  const validUrl = (value: string | null) => !value || /^https?:\/\//i.test(value);
  if (![fields.logo_url, fields.website_url, fields.social_url, fields.booking_url].every(validUrl))
    return res.status(400).json({ error: 'Ссылки должны начинаться с http:// или https://.' });
  db.prepare(`UPDATE partners SET description = ?, logo_url = ?, address = ?, phone = ?, website_url = ?, social_url = ?, booking_url = ? WHERE id = ? AND city_id = ?`)
    .run(fields.description, fields.logo_url, fields.address, fields.phone, fields.website_url, fields.social_url, fields.booking_url, partner.id, partner.city_id);
  res.json({ saved: true });
});

app.get('/api/partner/calendar/settings', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  res.json({ cityId, doorCount: calendarDoorLimit(cityId), maxDoors: 31 });
});

app.put('/api/partner/calendar/settings', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const doorCount = Number(req.body?.doorCount);
  if (!Number.isInteger(doorCount) || doorCount < 1 || doorCount > 31) {
    return res.status(400).json({ error: 'Количество окошек должно быть от 1 до 31.' });
  }

  try {
    db.exec('BEGIN IMMEDIATE');
    // Keep historical offers, coupons, wishes and photo submissions intact.
    // Negative door numbers archive removed slots without breaking their foreign-key references.
    db.prepare('UPDATE offers SET active = 0, door = -id WHERE city_id = ? AND door > ?').run(cityId, doorCount);
    db.prepare('UPDATE advent_tasks SET active = 0, door = -id WHERE city_id = ? AND door > ?').run(cityId, doorCount);
    db.prepare(`INSERT INTO city_calendar_settings(city_id, door_count, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(city_id) DO UPDATE SET door_count = excluded.door_count, updated_at = CURRENT_TIMESTAMP`).run(cityId, doorCount);
    db.exec('COMMIT');
    res.json({ cityId, doorCount, maxDoors: 31, saved: true, archived: true });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    throw error;
  }
});

app.get('/api/partner/offers', requirePartner, (req, res) => {
  const partner = res.locals.partner as Partner;
  const offers = db.prepare(`SELECT o.id, o.door, o.title, o.description, o.terms, o.image_url, o.box_type, o.animation_type, o.redemption_format, o.redemption_mode,
    o.opens_at, o.expires_at, o.max_claims, o.partner_id, o.promo_code, o.action_url, o.action_label, o.active,
    COALESCE(COUNT(c.id), 0) AS issued, COALESCE(SUM(CASE WHEN c.status = 'redeemed' THEN 1 ELSE 0 END), 0) AS redeemed
    FROM offers o LEFT JOIN coupons c ON c.offer_id = o.id WHERE o.city_id = ? AND o.door > 0
    AND (? = 'organizer' OR o.partner_id = ?) GROUP BY o.id ORDER BY o.door`)
    .all(partner.city_id, partner.role, partner.id);
  res.json(offers);
});

app.get('/api/partner/redemptions', requirePartner, (req, res) => {
  const partner = res.locals.partner as Partner;
  const rows = db.prepare(`SELECT c.redemption_code AS code, o.title AS offer_title, p.name AS partner_name,
      c.redeemed_at AS redeemed_at, c.redeemed_method AS method
    FROM coupons c JOIN offers o ON o.id = c.offer_id
    LEFT JOIN partners p ON p.id = o.partner_id
    WHERE o.city_id = ? AND c.status = 'redeemed' AND (? = 'organizer' OR o.partner_id = ?)
    ORDER BY datetime(c.redeemed_at) DESC LIMIT 200`)
    .all(partner.city_id, partner.role, partner.id);
  res.json(rows);
});

app.get('/api/partner/analytics', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  if (organizer.role !== 'organizer') return res.status(403).json({ error: 'Статистика доступна организатору.' });
  const activity = db.prepare(`SELECT c.id, u.first_name AS name, o.door, o.title, c.claimed_at, c.status
    FROM coupons c JOIN users u ON u.id = c.user_id JOIN offers o ON o.id = c.offer_id
    WHERE o.city_id = ? ORDER BY c.claimed_at DESC LIMIT 10`).all(organizer.city_id);
  const participants = (db.prepare('SELECT COUNT(*) AS count FROM users WHERE telegram_id LIKE ?').get(`${organizer.city_id}:%`) as { count: number }).count;
  const botStarts = (db.prepare("SELECT COUNT(*) AS count FROM city_analytics_events WHERE city_id = ? AND event_type = 'bot_start'").get(organizer.city_id) as { count: number }).count;
  const miniappOpens = (db.prepare("SELECT COUNT(*) AS count FROM city_analytics_events WHERE city_id = ? AND event_type = 'miniapp_open'").get(organizer.city_id) as { count: number }).count;
  const daily = db.prepare(`WITH RECURSIVE dates(day) AS (
      SELECT date('now', '-6 days')
      UNION ALL SELECT date(day, '+1 day') FROM dates WHERE day < date('now')
    ), openings AS (
      SELECT date(c.claimed_at) AS day, COUNT(*) AS count
      FROM coupons c JOIN offers o ON o.id = c.offer_id
      WHERE o.city_id = ? AND date(c.claimed_at) >= date('now', '-6 days')
      GROUP BY date(c.claimed_at)
    )
    SELECT dates.day AS date, COALESCE(openings.count, 0) AS count
    FROM dates LEFT JOIN openings ON openings.day = dates.day ORDER BY dates.day`).all(organizer.city_id);
  res.json({ participants, botStarts, miniappOpens, activity, daily });
});

app.post('/api/partner/offers/reorder', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  if (organizer.role !== 'organizer') return res.status(403).json({ error: 'Только организатор может менять порядок дней.' });
  const items = req.body?.items as { id: number; door: number }[] | undefined;
  if (!Array.isArray(items) || items.length > calendarDoorLimit(organizer.city_id) || items.some((item) => !Number.isInteger(item.id) || !Number.isInteger(item.door) || item.door < 1 || item.door > calendarDoorLimit(organizer.city_id)) || new Set(items.map((item) => item.door)).size !== items.length || new Set(items.map((item) => item.id)).size !== items.length)
    return res.status(400).json({ error: 'Порядок дней задан некорректно.' });
  const currentIds = db.prepare('SELECT id FROM offers WHERE city_id = ? AND door > 0').all(organizer.city_id) as { id: number }[];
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
  res.json(db.prepare("SELECT p.id, p.name, p.short_code FROM partners p WHERE p.city_id = ? AND p.active = 1 AND p.role = 'partner' AND NOT EXISTS (SELECT 1 FROM partner_staff ps WHERE ps.staff_partner_id = p.id) ORDER BY p.name").all(partner.city_id));
});

app.patch('/api/partner/partners/:partnerId/name', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  const partnerId = Number(req.params.partnerId);
  if (!Number.isInteger(partnerId) || partnerId <= 0) return res.status(400).json({ error: 'Некорректный партнёр.' });
  const target = db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND active = 1 AND role = 'partner'")
    .get(partnerId, organizer.city_id) as { id: number } | undefined;
  if (!target) return res.status(404).json({ error: 'Партнёр не найден в этом городе.' });
  const name = String(req.body?.name ?? '').trim();
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Название должно содержать от 2 до 80 символов.' });
  db.prepare('UPDATE partners SET name = ? WHERE id = ? AND city_id = ?').run(name, target.id, organizer.city_id);
  res.json({ saved: true, name });
});

app.get('/api/partner/staff', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const where = admin.is_superadmin ? '' : " AND p.role = 'partner' AND p.is_superadmin = 0";
  const staff = db.prepare(`SELECT p.id, p.name, p.telegram_id, p.role, p.is_superadmin, p.short_code, COALESCE(p.status, 'active') AS status FROM partners p WHERE p.city_id = ? AND p.active = 1${where} AND NOT EXISTS (SELECT 1 FROM partner_staff ps WHERE ps.staff_partner_id = p.id) ORDER BY p.is_superadmin DESC, p.role, p.name`).all(admin.city_id) as { id: number; name: string; telegram_id: string | null; role: string; is_superadmin: number; short_code: string | null; status: string }[];
  res.json(staff.map((item) => ({ ...item, isSuperadmin: Boolean(item.is_superadmin) })));
});

app.patch('/api/partner/partners/:partnerId/short-code', requirePartner, requireOrganizer, (req, res) => {
  const organizer = res.locals.partner as Partner;
  const target = db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND active = 1 AND role = 'partner'")
    .get(Number(req.params.partnerId), organizer.city_id) as { id: number } | undefined;
  if (!target) return res.status(404).json({ error: 'Партнёр не найден в этом городе.' });
  const shortCode = String(req.body?.shortCode ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(shortCode) || shortCode.length < 3 || shortCode.length > 32)
    return res.status(400).json({ error: 'Короткое имя: от 3 до 32 символов, только латинские буквы, цифры и дефисы.' });
  try {
    db.prepare('UPDATE partners SET short_code = ? WHERE id = ? AND city_id = ?').run(shortCode, target.id, organizer.city_id);
    res.json({ saved: true, shortCode });
  } catch {
    res.status(409).json({ error: 'Такое короткое имя уже используется в этом городе.' });
  }
});

app.post('/api/partner/invitations', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const name = String(req.body?.name ?? '').trim();
  const role = String(req.body?.role ?? 'partner');
  const organizationId = Number(req.body?.organizationId ?? 0);
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Имя должно содержать от 2 до 80 символов.' });
  if (!['partner', 'organizer', 'staff'].includes(role)) return res.status(400).json({ error: 'Недопустимая роль приглашения.' });
  if (role === 'organizer' && !admin.is_superadmin) return res.status(403).json({ error: 'Приглашать администраторов может только главный администратор.' });
  if (role === 'staff') {
    const organization = db.prepare("SELECT p.id FROM partners p WHERE p.id = ? AND p.city_id = ? AND p.role = 'partner' AND p.active = 1 AND NOT EXISTS (SELECT 1 FROM partner_staff ps WHERE ps.staff_partner_id = p.id)")
      .get(organizationId, admin.city_id) as { id: number } | undefined;
    if (!organization) return res.status(400).json({ error: 'Выберите заведение из списка.' });
  }
  const city = db.prepare('SELECT bot_username FROM cities WHERE id = ?').get(admin.city_id) as { bot_username: string | null } | undefined;
  if (!city?.bot_username) return res.status(503).json({ error: 'Не удалось определить username городского бота. Проверьте подключение бота и повторите попытку.' });
  const invite = createPartnerInvitation({ cityId: admin.city_id, createdBy: admin.id, name, role: role === 'organizer' ? 'organizer' : 'partner', organizationId: role === 'staff' ? organizationId : null, lifetimeHours: 24 });
  const startPayload = `invite_${invite.token}`;
  const invitationUrl = `https://t.me/${city.bot_username}?start=${startPayload}`;
  res.status(201).json({ invitationUrl, expiresAt: invite.expiresAt, role });
});

app.get('/api/partner/organizations/:organizationId/staff', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const organizationId = Number(req.params.organizationId);
  const organization = db.prepare("SELECT id, name FROM partners WHERE id = ? AND city_id = ? AND role = 'partner' AND active = 1").get(organizationId, admin.city_id) as { id: number; name: string } | undefined;
  if (!organization) return res.status(404).json({ error: 'Заведение не найдено.' });
  const staff = db.prepare("SELECT p.id, p.name, p.telegram_id, p.active, ps.created_at FROM partner_staff ps JOIN partners p ON p.id = ps.staff_partner_id WHERE ps.organization_id = ? ORDER BY ps.created_at").all(organizationId);
  const audit = db.prepare("SELECT a.id, a.staff_partner_id, p.name AS staff_name, a.redeemed_at, a.method, c.redemption_code, o.title AS offer_title FROM coupon_redemption_audit a JOIN partners p ON p.id = a.staff_partner_id JOIN coupons c ON c.id = a.coupon_id JOIN offers o ON o.id = c.offer_id WHERE a.organization_id = ? ORDER BY a.redeemed_at DESC LIMIT 100").all(organizationId);
  res.json({ organization, staff, audit });
});
app.delete('/api/partner/organizations/:organizationId/staff/:staffId', requirePartner, requireOrganizer, (req, res) => {
  const admin = res.locals.partner as Partner;
  const organizationId = Number(req.params.organizationId);
  const staffId = Number(req.params.staffId);
  const staff = db.prepare("SELECT p.id FROM partner_staff ps JOIN partners p ON p.id = ps.staff_partner_id WHERE ps.organization_id = ? AND p.id = ? AND p.city_id = ? AND p.active = 1").get(organizationId, staffId, admin.city_id) as { id: number } | undefined;
  if (!staff) return res.status(404).json({ error: 'Сотрудник заведения не найден.' });
  db.prepare('DELETE FROM partner_staff WHERE staff_partner_id = ? AND organization_id = ?').run(staffId, organizationId);
  db.prepare("UPDATE partners SET active = 0 WHERE id = ?").run(staffId);
  db.prepare("DELETE FROM sessions WHERE principal_type = 'partner' AND principal_id = ? AND city_id = ?").run(staffId, admin.city_id);
  res.json({ removed: true });
});



app.post('/api/partner/partners', requirePartner, requireOrganizer, (_req, res) => {
  res.status(410).json({ error: 'Добавление сотрудников по логину и паролю отключено. Создайте одноразовую ссылку-приглашение.' });
});

app.post('/api/partner/offers', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Управлять календарём может только организатор.' });
  const { door, title, description, terms = '', opensAt, expiresAt = null, imageUrl = null, partnerId = null, maxClaims = null, promoCode = null, redemptionMode = 'individual', active = true, boxType = DEFAULT_BOX_TYPE, animationType = DEFAULT_ANIMATION, redemptionFormat = 'qr', actionUrl = null, actionLabel = 'Перейти к партнёру' } = req.body as {
    door?: number; title?: string; description?: string; terms?: string; opensAt?: string;
    expiresAt?: string | null; imageUrl?: string | null; partnerId?: number | null; maxClaims?: number | null; promoCode?: string | null; redemptionMode?: string; active?: boolean; boxType?: string; animationType?: string; redemptionFormat?: string; actionUrl?: string | null; actionLabel?: string;
  };
  if (!Number.isInteger(door) || Number(door) < 1 || Number(door) > calendarDoorLimit(partner.city_id) || !title?.trim() || !description?.trim() || !opensAt || Number.isNaN(Date.parse(opensAt)))
    return res.status(400).json({ error: 'Укажите номер окошка, название, описание и корректную дату открытия.' });
  if (!partnerId || !db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND role = 'partner'").get(partnerId, partner.city_id))
    return res.status(400).json({ error: 'Партнёр должен относиться к этому городу.' });
  if (maxClaims !== null && (!Number.isInteger(maxClaims) || maxClaims < 1)) return res.status(400).json({ error: 'Лимит должен быть целым числом больше нуля.' });
  if (actionUrl && !/^https?:\/\//i.test(actionUrl)) return res.status(400).json({ error: 'Ссылка должна начинаться с http:// или https://.' });
  if (!isBoxType(boxType) || !isOpeningAnimation(animationType) || !['qr', 'text'].includes(redemptionFormat) || !['individual', 'shared'].includes(redemptionMode)) return res.status(400).json({ error: 'Выберите корректный дизайн, анимацию и механику промокода.' });
  if (redemptionMode === 'shared' && !String(promoCode ?? '').trim()) return res.status(400).json({ error: 'Укажите общий промокод для всех пользователей.' });
  try {
    const result = db.prepare(`INSERT INTO offers(city_id, door, title, description, terms, image_url, partner_id, opens_at, expires_at, max_claims, promo_code, redemption_mode, active, box_type, animation_type, redemption_format, action_url, action_label, notify_on_open)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(partner.city_id, Number(door), title.trim(), description.trim(), terms, imageUrl, Number(partnerId), opensAt, expiresAt, maxClaims, promoCode?.trim() || null, redemptionMode, active ? 1 : 0, boxType, animationType, redemptionFormat, actionUrl, String(actionLabel).trim().slice(0, 40) || 'Перейти к партнёру', active && Date.parse(opensAt) > Date.now() ? 1 : 0);
    void notifyOpenedHolidayTasksNow().catch((error) => console.error('Immediate task notification failed.', error));
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (cause) {
    return res.status(409).json({ error: 'Для этого окошка уже заведено предложение.' });
  }
});

app.patch('/api/partner/offers/:offerId', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  if (partner.role !== 'organizer') return res.status(403).json({ error: 'Управлять календарём может только организатор.' });
  const offer = db.prepare('SELECT id, opens_at, active FROM offers WHERE id = ? AND city_id = ?').get(Number(req.params.offerId), partner.city_id) as { id: number; opens_at: string; active: number } | undefined;
  if (!offer) return res.status(404).json({ error: 'Предложение не найдено.' });
  if ('partnerId' in req.body && req.body.partnerId !== null && !db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND role = 'partner'").get(Number(req.body.partnerId), partner.city_id))
    return res.status(400).json({ error: 'Партнёр должен относиться к этому городу.' });
  if ('opensAt' in req.body && Number.isNaN(Date.parse(req.body.opensAt))) return res.status(400).json({ error: 'Проверьте дату открытия.' });
  if ('door' in req.body && (!Number.isInteger(req.body.door) || req.body.door < 1 || req.body.door > calendarDoorLimit(partner.city_id))) return res.status(400).json({ error: `Номер дня должен быть от 1 до ${calendarDoorLimit(partner.city_id)}.` });
  if ('door' in req.body && db.prepare('SELECT id FROM offers WHERE city_id = ? AND door = ? AND id <> ?').get(partner.city_id, req.body.door, offer.id)) return res.status(409).json({ error: 'Этот день уже занят. Перетащите дни в нужном порядке.' });
  if ('boxType' in req.body && !isBoxType(req.body.boxType)) return res.status(400).json({ error: 'Выберите доступный дизайн коробки.' });
  if ('animationType' in req.body && !isOpeningAnimation(req.body.animationType)) return res.status(400).json({ error: 'Выберите доступный тип анимации.' });
  if ('actionUrl' in req.body && req.body.actionUrl && !/^https?:\/\//i.test(req.body.actionUrl)) return res.status(400).json({ error: 'Ссылка должна начинаться с http:// или https://.' });
  if ('actionLabel' in req.body && (typeof req.body.actionLabel !== 'string' || req.body.actionLabel.length > 40)) return res.status(400).json({ error: 'Название кнопки должно быть не длиннее 40 символов.' });
  if ('redemptionFormat' in req.body && !['qr', 'text'].includes(req.body.redemptionFormat)) return res.status(400).json({ error: 'Выберите корректный формат погашения.' });
  if ('redemptionMode' in req.body && !['individual', 'shared'].includes(req.body.redemptionMode)) return res.status(400).json({ error: 'Выберите корректную механику промокода.' });
  if (req.body.redemptionMode === 'shared' && !String(req.body.promoCode ?? '').trim()) return res.status(400).json({ error: 'Укажите общий промокод для всех пользователей.' });
  if ('expiresAt' in req.body && req.body.expiresAt !== null && Number.isNaN(Date.parse(req.body.expiresAt))) return res.status(400).json({ error: 'Проверьте срок действия.' });
  if ('maxClaims' in req.body && req.body.maxClaims !== null && (!Number.isInteger(req.body.maxClaims) || req.body.maxClaims < 1)) return res.status(400).json({ error: 'Лимит должен быть целым числом больше нуля.' });
  const fields: Record<string, string> = { title: 'title', description: 'description', terms: 'terms', door: 'door', opensAt: 'opens_at', expiresAt: 'expires_at', imageUrl: 'image_url', partnerId: 'partner_id', maxClaims: 'max_claims', promoCode: 'promo_code', redemptionMode: 'redemption_mode', boxType: 'box_type', animationType: 'animation_type', redemptionFormat: 'redemption_format', actionUrl: 'action_url', actionLabel: 'action_label' };
  const updates: string[] = []; const values: SQLInputValue[] = [];
  for (const [key, column] of Object.entries(fields)) if (key in req.body) { updates.push(`${column} = ?`); values.push((req.body[key] ?? null) as SQLInputValue); }
  if ('active' in req.body) { updates.push('active = ?'); values.push(req.body.active ? 1 : 0); }
  if ('active' in req.body || 'opensAt' in req.body) {
    const nextActive = 'active' in req.body ? Boolean(req.body.active) : Boolean(offer.active);
    const nextOpensAt = 'opensAt' in req.body ? String(req.body.opensAt) : offer.opens_at;
    updates.push('notify_on_open = ?'); values.push(nextActive && Date.parse(nextOpensAt) > Date.now() ? 1 : 0);
  }
  if (!updates.length) return res.status(400).json({ error: 'Нет изменений.' });
  values.push(Number(req.params.offerId));
  db.prepare(`UPDATE offers SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  res.json({ updated: true });
});

function photoStorageRoot() {
  return resolve(process.env.PHOTO_STORAGE_PATH ?? './data/photos');
}

function safePhotoPath(storagePath: string) {
  const root = photoStorageRoot();
  const resolved = resolve(root, storagePath);
  if (resolved !== root && !resolved.startsWith(`${root}${String.fromCharCode(92)}`) && !resolved.startsWith(`${root}/`)) throw new Error('Invalid photo path');
  return resolved;
}

function collageDownloadSecret(cityId: string) {
  const cityBotToken = cityId === 'rostov' ? process.env.BOT_TOKEN_ROSTOV : process.env.BOT_TOKEN_KRASNODAR;
  return process.env.COLLAGE_DOWNLOAD_SECRET || cityBotToken || '';
}

function collageDownloadUrl(req: express.Request, cityId: string, collageId: number, purpose: CollageDownloadPurpose, principalId: number) {
  const secret = collageDownloadSecret(cityId);
  if (!secret) throw new Error('Не настроен секрет для скачивания коллажей.');
  const token = createCollageDownloadToken({
    version: 1,
    collageId,
    cityId,
    purpose,
    principalId,
    expiresAt: Math.floor(Date.now() / 1000) + 5 * 60,
  }, secret);
  const path = `/api/collage-download/${encodeURIComponent(cityId)}/${collageId}/${purpose}/${encodeURIComponent(token)}`;
  // The local Telegram launcher writes the active Cloudflare HTTPS origin here.
  // Read it for every link: the API starts before the tunnel URL is known.
  let tunnelOrigin = '';
  try { tunnelOrigin = readFileSync(resolve('data/telegram-public-url.txt'), 'utf8').trim(); } catch { /* no local tunnel is active */ }
  const configuredOrigin = process.env.PUBLIC_APP_URL?.trim() || tunnelOrigin;
  if (process.env.NODE_ENV === 'production' && !configuredOrigin) throw new Error('PUBLIC_APP_URL должен быть настроен для скачивания файлов в Telegram.');
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
  const baseUrl = configuredOrigin || `${forwardedProto || req.protocol}://${forwardedHost || req.get('host')}`;
  const url = new URL(path, baseUrl);
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error('Скачивание коллажей в production требует HTTPS.');
  return url.toString();
}

function sendCollageDownload(res: express.Response, storagePath: string, collageId: number) {
  const extension = storagePath.toLowerCase().split('.').pop() ?? 'svg';
  const fileName = `CHOKUDA-collage-${collageId}.${extension}`;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', extension === 'pdf' ? 'application/pdf' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'png' ? 'image/png' : 'image/svg+xml; charset=utf-8');
  res.download(safePhotoPath(storagePath), fileName, (error) => {
    if (error && !res.headersSent) res.status(404).json({ error: 'Файл коллажа не найден.' });
  });
}

function sendCollageInline(res: express.Response, storagePath: string) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type('application/pdf');
  res.sendFile(safePhotoPath(storagePath), (error) => {
    if (error && !res.headersSent) res.status(404).json({ error: 'Файл коллажа не найден.' });
  });
}

/** Number of printable pages inside a stored collage PDF (0 when unreadable). */
function collagePageCount(storagePath: string) {
  try { return extractCollagePages(readFileSync(safePhotoPath(storagePath))).length; }
  catch { return 0; }
}

/**
 * Telegram WebViews (Android, some iOS builds) cannot render a PDF inside an
 * iframe and show an empty white frame. The preview therefore displays each
 * PDF page as a regular JPEG image; the PDF download itself is unchanged.
 */
function sendCollagePage(res: express.Response, storagePath: string, page: number) {
  let pages: Buffer[];
  try { pages = extractCollagePages(readFileSync(safePhotoPath(storagePath))); }
  catch { return res.status(404).json({ error: 'Файл коллажа не найден.' }); }
  const image = pages[page - 1];
  if (!image) return res.status(404).json({ error: 'Страница коллажа не найдена.' });
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type('image/jpeg').send(image);
}

app.post('/api/holiday/photos', requireUser, asyncHandler(async (req, res) => {
  const userId = res.locals.user.id as number;
  const cityId = req.header('x-advent-city') as string;
  const taskId = Number(req.body?.taskId);
  const dataUrl = String(req.body?.dataUrl ?? '');
  const match = /^data:image\/(jpeg|jpg|webp|png);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  const task = db.prepare("SELECT id, max_photos FROM advent_tasks WHERE id = ? AND city_id = ? AND type = 'photo' AND active = 1 AND datetime(opens_at) <= datetime('now') AND (closes_at IS NULL OR datetime(closes_at) >= datetime('now'))").get(taskId, cityId) as { id: number; max_photos: number } | undefined;
  if (!task) return res.status(404).json({ error: 'Фотозадание недоступно.' });
  if (!match) return res.status(400).json({ error: 'Поддерживаются JPEG, PNG и WebP.' });
  const data = Buffer.from(match[2], 'base64');
  if (!data.length || data.length > 10 * 1024 * 1024) return res.status(413).json({ error: 'Размер фотографии не должен превышать 10 МБ.' });
  const format = match[1] === 'jpg' ? 'jpeg' : match[1];
  const isPng = format === 'png' && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const isJpeg = format === 'jpeg' && data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const isWebp = format === 'webp' && data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  if (!isPng && !isJpeg && !isWebp) return res.status(400).json({ error: 'Файл не соответствует заявленному формату изображения.' });
  const ext = format === 'jpeg' ? 'jpg' : format;
  const key = `${cityId}/${userId}/${randomBytes(16).toString('hex')}.${ext}`;
  const root = photoStorageRoot();
  mkdirSync(resolve(root, cityId, String(userId)), { recursive: true });
  const absolute = safePhotoPath(key);
  writeFileSync(absolute, data, { flag: 'wx' });
  try {
    db.exec('BEGIN IMMEDIATE');
    const existing = db.prepare("SELECT COUNT(*) AS count FROM photo_submissions WHERE city_id = ? AND task_id = ? AND user_id = ? AND status IN ('pending','accepted')").get(cityId, taskId, userId) as { count: number };
    const photoLimit = Math.max(1, Math.floor(Number(task.max_photos) || 1));
    if (existing.count >= photoLimit) {
      db.exec('ROLLBACK');
      try { unlinkSync(absolute); } catch { /* best-effort cleanup */ }
      return res.status(409).json({ error: `Лимит фотографий для этого задания: ${photoLimit}.` });
    }
    const result = db.prepare("INSERT INTO photo_submissions(city_id, task_id, user_id, telegram_file_id, storage_path, mime_type, file_size, width, height, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted') RETURNING id")
      .get(cityId, taskId, userId, `miniapp:${randomBytes(8).toString('hex')}`, key, `image/${ext}`, data.length, Number(req.body?.width) || 0, Number(req.body?.height) || 0) as { id: number };
    db.exec('COMMIT');
    res.status(201).json({ id: result.id, status: 'accepted', url: `/api/holiday/photos/${result.id}/file` });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    try { unlinkSync(absolute); } catch { /* cleanup best effort */ }
    throw error;
  }
}));

app.delete('/api/holiday/photos/:id', requireUser, asyncHandler(async (req, res) => {
  const cityId = req.header('x-advent-city') as string;
  const photo = db.prepare('SELECT storage_path FROM photo_submissions WHERE id = ? AND city_id = ? AND user_id = ?').get(Number(req.params.id), cityId, res.locals.user.id) as { storage_path?: string | null } | undefined;
  if (!photo) return res.status(404).json({ error: 'Фотография не найдена.' });
  db.prepare('DELETE FROM photo_submissions WHERE id = ? AND city_id = ? AND user_id = ?').run(Number(req.params.id), cityId, res.locals.user.id);
  if (photo.storage_path) { try { unlinkSync(safePhotoPath(photo.storage_path)); } catch { /* already absent */ } }
  res.json({ deleted: true });
}));

app.get('/api/holiday/photos/:id/file', requireUser, (_req, res) => {
  // Participant photos are intentionally hidden after upload; only the Dec 31 collage is revealed.
  res.status(404).json({ error: 'Фотографии останутся сюрпризом до итогового коллажа.' });
});

app.get('/api/holiday/collage', requireUser, (req, res) => {
  const cityId = req.header('x-advent-city') as string;
  const userId = res.locals.user.id as number;
  if (!isCollageOpen(cityId)) return res.json(null);
  const collage = db.prepare("SELECT id, storage_path, source_hash, status, created_at, sent_at, error FROM collages WHERE city_id = ? AND user_id = ? AND storage_path LIKE '%.pdf' ORDER BY created_at DESC LIMIT 1").get(cityId, userId) as { id: number; storage_path: string; source_hash: string; status: string; created_at: string; sent_at: string | null; error: string | null } | undefined;
  res.json(collage ? { ...collage, url: `/api/holiday/collages/${collage.id}/file` } : null);
});

app.get('/api/holiday/collages/:id/file', requireUser, asyncHandler(async (req, res) => {
  const cityId = req.header('x-advent-city') as string;
  if (!isCollageOpen(cityId)) return res.status(404).json({ error: 'Коллаж пока недоступен.' });
  const collage = db.prepare("SELECT storage_path, user_id FROM collages WHERE id = ? AND city_id = ? AND status = 'ready' AND storage_path LIKE '%.pdf'").get(Number(req.params.id), cityId) as { storage_path: string; user_id: number } | undefined;
  if (!collage || collage.user_id !== res.locals.user.id) return res.status(404).json({ error: 'Коллаж не найден.' });
  res.sendFile(safePhotoPath(collage.storage_path));
}));

app.get('/api/holiday/collages/:id/download-link', requireUser, (req, res) => {
  const cityId = req.header('x-advent-city') as string;
  const collageId = Number(req.params.id);
  if (!Number.isSafeInteger(collageId) || collageId < 1) return res.status(400).json({ error: 'Некорректный коллаж.' });
  if (!isCollageOpen(cityId)) return res.status(404).json({ error: 'Коллаж откроется 31 декабря.' });
  const collage = db.prepare("SELECT id, storage_path FROM collages WHERE id = ? AND city_id = ? AND user_id = ? AND status = 'ready' AND storage_path LIKE '%.pdf'")
    .get(collageId, cityId, res.locals.user.id) as { id: number; storage_path: string } | undefined;
  if (!collage) return res.status(404).json({ error: 'Коллаж не найден.' });
  try { res.json({ url: collageDownloadUrl(req, cityId, collageId, 'participant', res.locals.user.id as number), pageCount: collagePageCount(collage.storage_path) }); }
  catch (error) { console.error('Could not create participant collage download URL', error); res.status(503).json({ error: 'Скачивание коллажа временно недоступно.' }); }
});

// Participant notifications are scoped to the authenticated Telegram user and city.
app.get('/api/notifications', requireNotificationAccess, (req, res) => {
  const cityId = req.header('x-advent-city') as string;
  res.json(getUserNotifications(res.locals.user.id as number, cityId));
});

app.post('/api/notifications/:id/read', requireNotificationAccess, (req, res) => {
  const notificationId = Number(req.params.id);
  if (!Number.isSafeInteger(notificationId) || notificationId < 1) return res.status(400).json({ error: 'Некорректное уведомление.' });
  const cityId = req.header('x-advent-city') as string;
  const updated = markUserNotificationRead(res.locals.user.id as number, cityId, notificationId);
  if (!updated) return res.status(404).json({ error: 'Уведомление не найдено.' });
  res.json({ read: true });
});

// Holiday mechanics: city-scoped wishes, photo submissions and private albums.
app.get('/api/holiday/me', requireUser, (req, res) => {
  const userId = res.locals.user.id as number;
  const cityId = req.header('x-advent-city') as string;
  const photoTaskSubmissions = db.prepare(`SELECT task_id, 'accepted' AS status, COUNT(*) AS count
    FROM photo_submissions WHERE user_id = ? AND city_id = ? AND status = 'accepted' GROUP BY task_id`).all(userId, cityId) as { task_id: number; status: 'pending' | 'accepted'; count: number }[];
  const preference = db.prepare('SELECT enabled FROM wish_preferences WHERE user_id = ? AND city_id = ?').get(userId, cityId) as { enabled: number } | undefined;
  const wishes = db.prepare('SELECT id, message, status, delivery_status, created_at, delivered_at FROM wishes WHERE author_user_id = ? AND city_id = ? ORDER BY created_at DESC').all(userId, cityId);
  // Do not select or expose author_user_id: received wishes are anonymous to participants.
  const receivedWishes = db.prepare(`SELECT source, id, message, created_at FROM (
    SELECT 'participant' AS source, w.id, w.message, w.delivered_at AS created_at
      FROM wishes w
      WHERE w.recipient_user_id = ? AND w.city_id = ? AND w.status = 'delivered'
        AND NOT EXISTS (SELECT 1 FROM wish_delivery_log l WHERE l.wish_id = w.id AND l.editorial_wish_id IS NOT NULL)
    UNION ALL
    SELECT 'editorial' AS source, n.id, n.message, n.created_at
      FROM notifications n WHERE n.user_id = ? AND n.city_id = ? AND n.type = 'editorial_wish_received'
  ) ORDER BY created_at DESC, source, id DESC LIMIT 50`).all(userId, cityId, userId, cityId);
  const collage = db.prepare("SELECT id, status, source_hash, created_at, sent_at, error FROM collages WHERE city_id = ? AND user_id = ? AND storage_path LIKE '%.pdf' ORDER BY created_at DESC LIMIT 1").get(cityId, userId);
  res.json({ photoTaskSubmissions, wishes, receivedWishes, wishesEnabled: preference?.enabled !== 0, collage: collage ? { ...collage, url: `/api/holiday/collages/${(collage as { id: number }).id}/file?city=${encodeURIComponent(cityId)}` } : null });
});

app.put('/api/holiday/preferences', requireUser, (req, res) => {
  const userId = res.locals.user.id as number;
  const cityId = req.header('x-advent-city') as string;
  const enabled = req.body?.enabled === false ? 0 : 1;
  db.prepare(`INSERT INTO wish_preferences(user_id, city_id, enabled) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET city_id = excluded.city_id, enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP`).run(userId, cityId, enabled);
  res.json({ enabled: Boolean(enabled) });
});

app.post('/api/holiday/wishes', requireUser, (req, res) => {
  const userId = res.locals.user.id as number;
  const cityId = req.header('x-advent-city') as string;
  const message = String(req.body?.message ?? '').trim();
  const taskId = Number(req.body?.taskId);
  if (message.length < 10 || message.length > 1000) return res.status(400).json({ error: 'Сообщение должно содержать от 10 до 1000 символов.' });
  if (/https?:\/\/|t\.me\/|\+7\s?\(?\d{3}/i.test(message)) return res.status(400).json({ error: 'Сообщение содержит запрещённые контакты или ссылки.' });
  try {
    // Serialize duplicate detection and insert so simultaneous taps cannot create duplicate wishes.
    db.exec('BEGIN IMMEDIATE');
    const task = db.prepare("SELECT id FROM advent_tasks WHERE id = ? AND city_id = ? AND type = 'wish' AND active = 1 AND datetime(opens_at) <= datetime('now') AND (closes_at IS NULL OR datetime(closes_at) >= datetime('now'))").get(taskId, cityId);
    if (!task) { db.exec('ROLLBACK'); return res.status(404).json({ error: 'Задание недоступно. Обновите страницу и проверьте дату открытия.' }); }
    if (db.prepare("SELECT id FROM wishes WHERE author_user_id = ? AND city_id = ? AND message = ? AND created_at > datetime('now', '-1 day')").get(userId, cityId, message)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Такое сообщение уже отправлено за последние сутки.' });
    }
    const result = db.prepare('INSERT INTO wishes(city_id, task_id, author_user_id, message) VALUES (?, ?, ?, ?) RETURNING id').get(cityId, taskId, userId, message) as { id: number };
    createStaffModerationNotification({ cityId, eventKey: `moderate-wish:${result.id}`, type: 'moderation_wish', title: '💌 Новое пожелание — нужна модерация', message: 'Поступило пожелание от участника. Проверьте текст в разделе «Почта» города.', target: 'admin-mail' });
    db.exec('COMMIT');
    res.status(201).json({ id: result.id, status: 'pending' });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
    throw error;
  }
});

app.get('/api/partner/holiday/wishes', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const filter = ['pending', 'approved', 'rejected', 'delivered', 'cancelled'].includes(status) ? ' AND w.status = ?' : '';
  const params = filter ? [cityId, status] : [cityId];
  res.json(db.prepare(`SELECT w.id, w.message, w.status, w.delivery_status, w.delivery_attempts, w.last_delivery_error, w.created_at, w.delivered_at, u.first_name AS author_name
    FROM wishes w JOIN users u ON u.id = w.author_user_id WHERE w.city_id = ?${filter} ORDER BY w.created_at DESC LIMIT 200`).all(...params));
});

app.post('/api/partner/holiday/delivery/run', requirePartner, requireOrganizer, asyncHandler(async (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const result = await deliverApprovedWishes(new Date());
  res.json({ cityId, ...result });
}));

app.post('/api/partner/holiday/delivery/retry/:id', requirePartner, requireOrganizer, asyncHandler(async (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const wish = db.prepare("SELECT id FROM wishes WHERE id = ? AND city_id = ? AND delivery_status = 'failed' AND status = 'approved'").get(Number(req.params.id), cityId);
  if (!wish) return res.status(404).json({ error: 'Неудачная доставка не найдена.' });
  db.prepare("UPDATE wishes SET delivery_status = 'pending', delivery_attempts = 0, last_delivery_error = NULL WHERE id = ?").run(Number(req.params.id));
  const result = await deliverApprovedWishes(new Date(Date.now() + 86400000));
  res.json({ retried: true, ...result });
}));

app.get('/api/partner/holiday/delivery/history', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  res.json(db.prepare(`SELECT l.*, w.message, u.first_name AS recipient_name FROM wish_delivery_log l
    JOIN wishes w ON w.id = l.wish_id JOIN users u ON u.id = l.recipient_user_id
    WHERE w.city_id = ? ORDER BY l.created_at DESC LIMIT 500`).all(cityId));
});

app.get('/api/partner/holiday/editorial', requirePartner, requireOrganizer, (req, res) => {
  res.json(db.prepare('SELECT * FROM editorial_wishes WHERE city_id = ? ORDER BY id DESC').all((res.locals.partner as Partner).city_id));
});

app.post('/api/partner/holiday/editorial', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const message = String(req.body?.message ?? '').trim();
  if (message.length < 10 || message.length > 1000) return res.status(400).json({ error: 'Редакционное сообщение должно быть от 10 до 1000 символов.' });
  const result = db.prepare('INSERT INTO editorial_wishes(city_id, message) VALUES (?, ?)').run(cityId, message);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.patch('/api/partner/holiday/editorial/:id', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const message = String(req.body?.message ?? '').trim();
  if (message.length < 10 || message.length > 1000) return res.status(400).json({ error: 'Редакционное сообщение должно быть от 10 до 1000 символов.' });
  const result = db.prepare('UPDATE editorial_wishes SET message = ?, active = COALESCE(?, active), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND city_id = ?').run(message, typeof req.body?.active === 'boolean' ? (req.body.active ? 1 : 0) : null, Number(req.params.id), cityId);
  if (!result.changes) return res.status(404).json({ error: 'Редакционное сообщение не найдено.' });
  res.json({ updated: true });
});

app.patch('/api/partner/holiday/wishes/:id', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const status = String(req.body?.status ?? '');
  if (!['approved', 'rejected', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Недопустимый статус модерации.' });
  const result = db.prepare("UPDATE wishes SET status = ?, moderation_note = ?, moderated_at = CURRENT_TIMESTAMP WHERE id = ? AND city_id = ? AND status = 'pending'").run(status, String(req.body?.note ?? '').slice(0, 500), Number(req.params.id), cityId);
  if (!result.changes) return res.status(404).json({ error: 'Сообщение не найдено или уже обработано.' });
  res.json({ updated: true, status });
});

app.delete('/api/partner/holiday/photos/:id', requirePartner, requireOrganizer, asyncHandler(async (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const photo = db.prepare('SELECT storage_path FROM photo_submissions WHERE id = ? AND city_id = ?').get(Number(req.params.id), cityId) as { storage_path?: string | null } | undefined;
  if (!photo) return res.status(404).json({ error: 'Фотография не найдена.' });
  db.prepare('DELETE FROM photo_submissions WHERE id = ? AND city_id = ?').run(Number(req.params.id), cityId);
  if (photo.storage_path) { try { await unlink(safePhotoPath(photo.storage_path)); } catch { /* already absent */ } }
  res.json({ deleted: true });
}));

app.get('/api/partner/holiday/photos', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const taskId = Number(req.query.taskId);
  const filter = Number.isInteger(taskId) && taskId > 0 ? ' AND p.task_id = ?' : '';
  const photos = db.prepare(`SELECT p.id, p.task_id, p.user_id, p.file_size, p.width, p.height, p.caption, p.status, p.created_at, t.title, t.door, u.first_name AS user_name
    FROM photo_submissions p JOIN advent_tasks t ON t.id = p.task_id JOIN users u ON u.id = p.user_id
    WHERE p.city_id = ?${filter} ORDER BY p.created_at DESC LIMIT 1000`).all(...(filter ? [cityId, taskId] : [cityId])) as { id: number }[];
  res.json(photos.map((photo) => ({ ...photo, image_url: `/api/partner/holiday/photos/${photo.id}/file` })));
});

app.get('/api/partner/holiday/photos/:id/file', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const photo = db.prepare('SELECT storage_path FROM photo_submissions WHERE id = ? AND city_id = ?').get(Number(req.params.id), cityId) as { storage_path?: string | null } | undefined;
  if (!photo?.storage_path) return res.status(404).json({ error: 'Файл не найден.' });
  res.sendFile(safePhotoPath(photo.storage_path));
});

app.post('/api/partner/holiday/collages/test-generate', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  const userId = Number(req.body?.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) return res.status(400).json({ error: 'Укажите корректный внутренний ID пользователя из списка фотографий.' });
  try {
    const collage = generateCollagePreviewForUser(partner.city_id, userId);
    res.json({ ...collage, message: `Тестовый PDF создан для пользователя ${userId}. Исходные фото сохранены, отправка в Telegram не выполнялась.` });
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    console.error(`[collage:${partner.city_id}] isolated preview generation failed for user ${userId}`, error);
    const message = reason === 'NO_ACCEPTED_PHOTOS_FOR_USER'
      ? 'У участника пока нет фотографий для коллажа.'
      : reason === 'COLLAGE_GENERATION_BUSY'
        ? 'Сейчас уже формируется другой коллаж. Попробуйте ещё раз.'
        : 'Не удалось сформировать коллаж. Проверьте фотографии и попробуйте ещё раз.';
    res.status(422).json({ error: message });
  }

});

app.post('/api/partner/holiday/collages/generate', requirePartner, requireOrganizer, asyncHandler(async (_req, res) => {
  const partner = res.locals.partner as Partner;
  try {
    const result = await generateCollagesForCity(partner.city_id);
    if (result.skipped) return res.status(409).json({ error: 'Формирование коллажей уже выполняется. Попробуйте ещё раз через несколько секунд.' });
    res.json({
      ...result,
      cityId: partner.city_id,
      message: result.deliveryDeferred
        ? (() => {
            const releaseAt = (db.prepare('SELECT release_at FROM collage_release_settings WHERE city_id = ?').get(partner.city_id) as { release_at: string } | undefined)?.release_at;
            return releaseAt
              ? `К генерации готово участников: ${result.total}. Автоматическая отправка запланирована на ${new Date(releaseAt).toLocaleString('ru-RU')}.`
              : `К генерации готово участников: ${result.total}. Дата отправки не выбрана — автоматическая отправка отключена. Задайте дату в настройках коллажей.`;
          })()
        : `Подготовлено коллажей: ${result.total}; отправлено: ${result.sent}; ошибок доставки: ${result.failed}.`,
    });
  } catch (error) {
    console.error('Manual collage generation failed', error);
    res.status(500).json({ error: 'Не удалось сформировать коллажи. Проверьте фотографии и хранилище.' });
  }
}));

// Admin-only preview bypasses the public Dec 31 release gate. This route is protected by
// both partner authentication and organizer role checks, and remains city-scoped.
app.get('/api/partner/holiday/collages/:id/file', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const collage = db.prepare("SELECT storage_path FROM collages WHERE id = ? AND city_id = ? AND status = 'ready'").get(Number(req.params.id), cityId) as { storage_path: string } | undefined;
  if (!collage?.storage_path || !collage.storage_path.toLowerCase().endsWith('.pdf')) return res.status(404).json({ error: 'Готовый PDF-коллаж не найден.' });
  res.sendFile(safePhotoPath(collage.storage_path));
});

app.get('/api/partner/holiday/collages/:id/download-link', requirePartner, requireOrganizer, (req, res) => {
  const partner = res.locals.partner as Partner;
  const collageId = Number(req.params.id);
  if (!Number.isSafeInteger(collageId) || collageId < 1) return res.status(400).json({ error: 'Некорректный коллаж.' });
  const collage = db.prepare("SELECT id, storage_path FROM collages WHERE id = ? AND city_id = ? AND status = 'ready' AND storage_path LIKE '%.pdf'")
    .get(collageId, partner.city_id) as { id: number; storage_path: string } | undefined;
  if (!collage) return res.status(404).json({ error: 'Готовый коллаж не найден.' });
  try { res.json({ url: collageDownloadUrl(req, partner.city_id, collageId, 'admin', partner.id), pageCount: collagePageCount(collage.storage_path) }); }
  catch (error) { console.error('Could not create admin collage download URL', error); res.status(503).json({ error: 'Скачивание коллажа временно недоступно.' }); }
});

// Telegram's native downloadFile() fetches this URL without Mini App auth headers.
// The short-lived HMAC token binds the download to a city, collage and access purpose.
app.get('/api/collage-download/:cityId/:id/:purpose/:token', (req, res) => {
  const cityId = req.params.cityId;
  const collageId = Number(req.params.id);
  const purposeHint = req.params.purpose === 'participant' ? 'participant' : req.params.purpose === 'admin' ? 'admin' : null;
  if (!Number.isSafeInteger(collageId) || collageId < 1 || !['rostov', 'krasnodar'].includes(cityId) || !purposeHint) return res.status(404).end();
  const claims = verifyCollageDownloadToken(req.params.token, collageDownloadSecret(cityId), { collageId, purpose: purposeHint });
  if (!claims || claims.cityId !== cityId) return res.status(403).json({ error: 'Ссылка на скачивание недействительна или устарела.' });

  const collage = db.prepare("SELECT storage_path, user_id FROM collages WHERE id = ? AND city_id = ? AND status = 'ready'")
    .get(collageId, cityId) as { storage_path: string; user_id: number } | undefined;
  if (!collage?.storage_path || !collage.storage_path.toLowerCase().endsWith('.pdf')) return res.status(404).json({ error: 'PDF-коллаж не найден.' });
  if (claims.purpose === 'participant') {
    if (!isCollageOpen(cityId) || collage.user_id !== claims.principalId) return res.status(404).json({ error: 'Коллаж пока недоступен.' });
  } else {
    const partner = db.prepare("SELECT id FROM partners WHERE id = ? AND city_id = ? AND role = 'organizer' AND active = 1 AND COALESCE(status, 'active') = 'active'")
      .get(claims.principalId, cityId) as { id: number } | undefined;
    if (!partner) return res.status(403).json({ error: 'Административный доступ отозван.' });
  }
  const page = Number(req.query.page);
  if (req.query.page !== undefined) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 500) return res.status(400).json({ error: 'Некорректный номер страницы.' });
    return sendCollagePage(res, collage.storage_path, page);
  }
  if (req.query.view === '1') sendCollageInline(res, collage.storage_path);
  else sendCollageDownload(res, collage.storage_path, collageId);
});

app.get('/api/partner/holiday/collages/settings', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const setting = db.prepare('SELECT release_at, updated_at FROM collage_release_settings WHERE city_id = ?').get(cityId) as { release_at: string; updated_at: string } | undefined;
  const releaseAt = setting?.release_at ?? null;
  res.json({ cityId, releaseAt, updatedAt: setting?.updated_at ?? null, released: Boolean(releaseAt && Date.now() >= Date.parse(releaseAt)) });
});

app.put('/api/partner/holiday/collages/settings', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const raw = String(req.body?.releaseAt ?? '').trim();
  if (!raw) {
    db.prepare('DELETE FROM collage_release_settings WHERE city_id = ?').run(cityId);
    return res.json({ cityId, releaseAt: null, released: false, saved: true, automaticDeliveryDisabled: true });
  }
  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp) || timestamp < Date.now() - 60_000) {
    return res.status(400).json({ error: 'Укажите дату и время отправки в будущем или очистите поле, чтобы отключить автоотправку.' });
  }
  const releaseAt = new Date(timestamp).toISOString();
  db.prepare(`INSERT INTO collage_release_settings(city_id, release_at, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(city_id) DO UPDATE SET release_at = excluded.release_at, updated_at = CURRENT_TIMESTAMP`).run(cityId, releaseAt);
  res.json({ cityId, releaseAt, released: false, saved: true });
});

app.get('/api/partner/holiday/collages', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  res.json(db.prepare(`SELECT c.*, u.first_name AS user_name,
    (SELECT status FROM collage_delivery_log l WHERE l.collage_id = c.id ORDER BY l.created_at DESC LIMIT 1) AS delivery_status,
    (SELECT error FROM collage_delivery_log l WHERE l.collage_id = c.id ORDER BY l.created_at DESC LIMIT 1) AS delivery_error
    FROM collages c JOIN users u ON u.id = c.user_id WHERE c.city_id = ? AND c.storage_path LIKE '%.pdf' ORDER BY c.created_at DESC LIMIT 500`).all(cityId));
});

app.post('/api/partner/holiday/collages/:id/send', requirePartner, requireOrganizer, asyncHandler(async (req, res) => {
  const partner = res.locals.partner as Partner;
  if (!isCollageOpen(partner.city_id)) return res.status(409).json({ error: 'Отправка коллажей ещё не открылась по установленному расписанию.' });
  const collage = db.prepare("SELECT user_id FROM collages WHERE id = ? AND city_id = ? AND status = 'ready' AND storage_path LIKE '%.pdf'").get(Number(req.params.id), partner.city_id) as { user_id: number } | undefined;
  if (!collage) return res.status(404).json({ error: 'Коллаж не найден.' });
  try {
    const result = await sendCollage(partner.city_id, collage.user_id, Number(req.params.id), req.body?.force === true);
    res.json(result);
  } catch (error) {
    return res.status(502).json({ error: error instanceof Error ? error.message : 'Не удалось отправить коллаж.' });
  }
}));

const adminExportDirectory = resolve(process.env.EXPORTS_PATH ?? './data/exports');
const ADMIN_EXPORT_TTL_MS = 5 * 60 * 1000;

function cleanupExpiredAdminExports() {
  try {
    const now = Date.now();
    for (const name of readdirSync(adminExportDirectory)) {
      if (!/^[a-f0-9]{64}(?:\.[a-f0-9]{16}\.claimed)?\.json$/.test(name)) continue;
      const filePath = resolve(adminExportDirectory, name);
      try {
        if (now - statSync(filePath).mtimeMs > ADMIN_EXPORT_TTL_MS) unlinkSync(filePath);
      } catch {
        // Another API process may have claimed or deleted this file.
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

app.post('/api/partner/export', requirePartner, requireOrganizer, (req, res) => {
  const payload = req.body?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return res.status(400).json({ error: 'Некорректные данные экспорта.' });
  let data: Buffer;
  try { data = Buffer.from(JSON.stringify(payload, null, 2), 'utf8'); } catch { return res.status(400).json({ error: 'Не удалось подготовить данные экспорта.' }); }
  if (!data.length || data.length > 8 * 1024 * 1024) return res.status(413).json({ error: 'Экспорт превышает допустимый размер 8 МБ.' });

  mkdirSync(adminExportDirectory, { recursive: true });
  cleanupExpiredAdminExports();

  const token = randomBytes(32).toString('hex');
  writeFileSync(resolve(adminExportDirectory, `${token}.json`), data, { flag: 'wx' });
  res.status(201).json({ url: `/api/partner/export/${token}` });
});

app.get('/api/partner/export/:token', (req, res) => {
  const token = req.params.token;
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(404).end();

  const sourcePath = resolve(adminExportDirectory, `${token}.json`);
  const claimedPath = resolve(adminExportDirectory, `${token}.${randomBytes(8).toString('hex')}.claimed.json`);

  try {
    // Atomic claim: only one API process can rename the original file.
    renameSync(sourcePath, claimedPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return res.status(404).json({ error: 'Ссылка на экспорт истекла или уже использована. Создайте файл заново.' });
    }
    throw error;
  }

  let data: Buffer;
  try {
    if (Date.now() - statSync(claimedPath).mtimeMs > ADMIN_EXPORT_TTL_MS) {
      unlinkSync(claimedPath);
      return res.status(404).json({ error: 'Ссылка на экспорт истекла. Создайте файл заново.' });
    }
    data = readFileSync(claimedPath);
    unlinkSync(claimedPath);
  } catch (error) {
    try { unlinkSync(claimedPath); } catch { /* already removed */ }
    throw error;
  }

  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Content-Disposition', 'attachment; filename="chokuda-export.json"');
  res.type('application/json').send(data);
});

app.get('/api/partner/holiday/tasks', requirePartner, requireOrganizer, (req, res) => {
  res.json(db.prepare('SELECT * FROM advent_tasks WHERE city_id = ? AND door > 0 ORDER BY door').all((res.locals.partner as Partner).city_id));
});

app.post('/api/partner/holiday/tasks', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  const { door, type, title, description = '', opensAt, closesAt = null, maxPhotos = 1, active = true } = req.body ?? {};
  if (!Number.isInteger(door) || door < 1 || door > calendarDoorLimit(cityId) || !['wish', 'photo'].includes(type) || !String(title ?? '').trim() || !opensAt || Number.isNaN(Date.parse(opensAt))) return res.status(400).json({ error: 'Проверьте день, тип, название и дату задания.' });
  try {
    const result = db.prepare('INSERT INTO advent_tasks(city_id, door, type, title, description, opens_at, closes_at, max_photos, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cityId, door, type, String(title).trim(), String(description).trim(), opensAt, closesAt, Math.max(1, Math.min(10, Number(maxPhotos) || 1)), active ? 1 : 0);
    res.status(201).json({ id: result.lastInsertRowid });
  } catch { res.status(409).json({ error: 'Для этого дня уже есть задание.' }); }
});

app.get('/api/partner/holiday/stats', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  res.json({ wishes: db.prepare('SELECT status, COUNT(*) AS count FROM wishes WHERE city_id = ? GROUP BY status').all(cityId), photos: db.prepare('SELECT t.id, t.title, COUNT(p.id) AS count FROM advent_tasks t LEFT JOIN photo_submissions p ON p.task_id = t.id AND p.status = \'accepted\' WHERE t.city_id = ? AND t.type = \'photo\' GROUP BY t.id ORDER BY t.door').all(cityId) });
});

app.patch('/api/partner/holiday/tasks/:id', requirePartner, requireOrganizer, (req, res) => {
  const cityId = (res.locals.partner as Partner).city_id;
  if (!db.prepare('SELECT id FROM advent_tasks WHERE id = ? AND city_id = ?').get(Number(req.params.id), cityId)) return res.status(404).json({ error: 'Задание не найдено.' });
  const existingTask = db.prepare('SELECT type FROM advent_tasks WHERE id = ? AND city_id = ?').get(Number(req.params.id), cityId) as { type: string } | undefined;
  if (req.body?.type && req.body.type !== existingTask?.type) {
    const hasSubmissions = db.prepare('SELECT 1 FROM wishes WHERE task_id = ? LIMIT 1').get(Number(req.params.id)) || db.prepare('SELECT 1 FROM photo_submissions WHERE task_id = ? LIMIT 1').get(Number(req.params.id));
    if (hasSubmissions) return res.status(409).json({ error: 'Нельзя менять тип задания: по нему уже есть ответы участников.' });
  }
  const fields: Record<string, string> = { door: 'door', type: 'type', title: 'title', description: 'description', opensAt: 'opens_at', closesAt: 'closes_at', maxPhotos: 'max_photos', active: 'active' };
  if ('door' in req.body && (!Number.isInteger(req.body.door) || req.body.door < 1 || req.body.door > calendarDoorLimit(cityId))) return res.status(400).json({ error: `День задания должен быть от 1 до ${calendarDoorLimit(cityId)}.` });
  const updates: string[] = []; const values: SQLInputValue[] = [];
  for (const [key, column] of Object.entries(fields)) if (key in req.body) { if (key === 'type' && !['wish', 'photo'].includes(String(req.body[key]))) return res.status(400).json({ error: 'Недопустимый тип задания.' }); updates.push(`${column} = ?`); values.push(key === 'active' ? (req.body[key] ? 1 : 0) : (req.body[key] ?? null)); }
  if (!updates.length) return res.status(400).json({ error: 'Нет изменений.' });
  values.push(Number(req.params.id), cityId);
  try {
    db.prepare(`UPDATE advent_tasks SET ${updates.join(', ')} WHERE id = ? AND city_id = ?`).run(...values);
    void notifyOpenedHolidayTasksNow().catch((error) => console.error('Immediate task notification failed.', error));
    res.json({ updated: true });
  } catch {
    res.status(409).json({ error: 'На этот день уже назначено другое задание. Выберите другой день.' });
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

app.use((error: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(error);
  const status = error && typeof error === 'object' && 'status' in error && Number.isInteger(error.status) ? Number(error.status) : 500;
  const code = error && typeof error === 'object' && 'type' in error ? String(error.type) : '';
  const message = status < 500 && code === 'entity.too.large' ? 'Размер запроса слишком большой.' : status < 500 && code === 'entity.parse.failed' ? 'Некорректный JSON в теле запроса.' : status < 500 ? 'Некорректный запрос.' : 'Внутренняя ошибка сервера.';
  console.error('API request failed', { method: req.method, path: req.path, error });
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
});

const webDist = resolve(process.env.WEB_DIST_PATH ?? './dist');
app.use('/uploads', express.static(resolve(process.env.UPLOADS_PATH ?? './data/uploads'), { fallthrough: false, maxAge: '7d', immutable: true }));
app.use(express.static(webDist, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('/index.html')) {
      // Always fetch the current entry point so Telegram WebViews cannot keep
      // referencing an outdated hashed JavaScript bundle after deployment.
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (filePath.includes('/assets/')) {
      // Vite asset filenames are content-hashed and safe to cache long-term.
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
  },
}));
app.get('*', (_req, res, next) => {
  // SPA routes (for example /krasnodar) bypass express.static's index.html
  // handler. Telegram WebViews may otherwise retain an old HTML entrypoint
  // that references hashed JS chunks removed by a later deployment.
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.sendFile(resolve(webDist, 'index.html'), (error) => {
    if (error) next(error);
  });
});

const host = process.env.API_HOST ?? '127.0.0.1';
export const server = app.listen(port, host, () => {
  console.info(`Advent API listening on http://${host}:${port}`);
  if (process.env.NODE_ENV !== 'test') {
    if (process.env.DISABLE_COLLAGE_SCHEDULER !== '1') startCollageScheduler();
    startNotificationScheduler();
    startWishDeliveryScheduler();
    startStorageReportScheduler();
  }
});

let shutdownPromise: Promise<void> | undefined;
export function shutdown(signal = 'manual') {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    console.info(`Shutdown started (${signal})`);
    const timeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10000);
    let timedOut = false;
    let timeoutHandle: NodeJS.Timeout | undefined;
    const shutdownSteps = (async () => {
      if (server.listening) {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        console.info('HTTP server stopped');
      } else console.info('HTTP server was not running');
      stopWishDeliveryScheduler();
      stopStorageReportScheduler();
      await stopTelegramBots();
      console.info('Telegram bots stopped');
      db.close();
      console.info('SQLite database closed');
    })();
    shutdownSteps.catch((error) => console.error('Shutdown cleanup failed', error));
    try {
      await new Promise<void>((resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          reject(new Error('SHUTDOWN_TIMEOUT'));
        }, timeoutMs);
        shutdownSteps.then(resolve, reject);
      });
    } catch (error) {
      console.error(timedOut ? 'Shutdown timeout exceeded; forcing process termination without closing SQLite.' : 'Shutdown failed', error);
      if (timedOut) process.exit(1);
      process.exitCode = 1;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (!timedOut) console.info('Shutdown finished');
    }
  })();
  return shutdownPromise;
}

process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
