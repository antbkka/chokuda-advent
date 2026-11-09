import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { Telegraf, Markup } from 'telegraf';
import { db, ensureUser } from './db.js';
import { createNotificationsForOpenHolidayTasks, createStaffModerationNotification, createUserNotification } from './notifications.js';
import { redeemPartnerInvitation } from './invitations.js';

const MAX_DELIVERY_ATTEMPTS = Math.max(1, Number(process.env.WISH_MAX_DELIVERY_ATTEMPTS ?? 3));
const deliveryIntervalMs = Math.max(60_000, Number(process.env.WISH_DELIVERY_INTERVAL_MS ?? 300_000));
let deliveryTimer: NodeJS.Timeout | undefined;
let notificationTimer: NodeJS.Timeout | undefined;
let deliveryRunning = false;

type DeliveryBot = { telegram: { sendMessage: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<{ message_id?: number }>; sendPhoto?: (chatId: string, photo: { source: Buffer; filename?: string } | { url: string }, extra?: Record<string, unknown>) => Promise<{ message_id?: number }>; sendDocument?: (chatId: string, document: { source: Buffer; filename?: string }, extra?: Record<string, unknown>) => Promise<{ message_id?: number }>; getFileLink?: (fileId: string) => Promise<URL> } };
const deliveryBots = new Map<string, DeliveryBot>();

export function registerDeliveryBot(cityId: string, bot: DeliveryBot) {
  deliveryBots.set(cityId, bot);
}

export async function deliverApprovedWishes(runAt = new Date()) {
  if (deliveryRunning) return { skipped: true, sent: 0, failed: 0 };
  deliveryRunning = true;
  let sent = 0; let failed = 0;
  try {
    const runKey = runAt.toISOString().slice(0, 10);
    for (const cityId of ['rostov', 'krasnodar']) {
      // Keep a daily run record for audit. Failed assignments are retried on later ticks.
      db.prepare('INSERT OR IGNORE INTO wish_delivery_runs(city_id, run_key) VALUES (?, ?)').run(cityId, runKey);
      const wishes = db.prepare(`SELECT w.id, w.message, w.author_user_id, w.delivery_attempts
        FROM wishes w
        WHERE w.city_id = ? AND w.status = 'approved' AND w.delivery_status IN ('pending','failed')
          AND w.delivery_attempts < ? ORDER BY w.id`).all(cityId, MAX_DELIVERY_ATTEMPTS) as { id: number; message: string; author_user_id: number; delivery_attempts: number }[];
      const usedRecipients = new Set<number>();
      for (const wish of wishes) {
        const assignment = db.prepare('SELECT recipient_user_id FROM wish_assignments WHERE wish_id = ?').get(wish.id) as { recipient_user_id: number } | undefined;
        let recipient: { id: number; telegram_id: string } | undefined;
        if (assignment) {
          recipient = db.prepare(`SELECT u.id, u.telegram_id FROM users u
            LEFT JOIN wish_preferences p ON p.user_id = u.id
            WHERE u.id = ? AND u.telegram_id LIKE ? AND COALESCE(p.enabled, 1) = 1
              AND NOT EXISTS (SELECT 1 FROM partners staff WHERE staff.city_id = ? AND staff.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1) AND staff.active = 1 AND COALESCE(staff.status, 'active') = 'active')`)
            .get(assignment.recipient_user_id, `${cityId}:%`, cityId) as { id: number; telegram_id: string } | undefined;
        } else {
          const author = db.prepare('SELECT author_user_id FROM wishes WHERE id = ?').get(wish.id) as { author_user_id: number };
          const candidates = db.prepare(`SELECT u.id, u.telegram_id FROM users u LEFT JOIN wish_preferences p ON p.user_id = u.id
            WHERE u.telegram_id LIKE ? AND COALESCE(p.enabled, 1) = 1 AND u.id <> ?
              AND NOT EXISTS (SELECT 1 FROM wish_assignments a WHERE a.city_id = ? AND a.recipient_user_id = u.id)
              AND NOT EXISTS (SELECT 1 FROM partners staff WHERE staff.city_id = ? AND staff.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1) AND staff.active = 1 AND COALESCE(staff.status, 'active') = 'active')
            ORDER BY u.id`).all(`${cityId}:%`, author.author_user_id, cityId, cityId) as { id: number; telegram_id: string }[];
          recipient = candidates.find((candidate) => !usedRecipients.has(candidate.id));
        }
        if (recipient && !assignment) db.prepare('INSERT OR IGNORE INTO wish_assignments(city_id, wish_id, recipient_user_id, assignment_key) VALUES (?, ?, ?, ?)').run(cityId, wish.id, recipient.id, runKey);
        if (recipient) usedRecipients.add(recipient.id);
        if (!recipient) {
          const editorial = db.prepare("SELECT id, message FROM editorial_wishes WHERE city_id = ? AND active = 1 ORDER BY id LIMIT 1").get(cityId) as { id: number; message: string } | undefined;
          if (editorial) {
            const fallback = db.prepare(`SELECT u.id, u.telegram_id FROM users u
              LEFT JOIN wish_preferences p ON p.user_id = u.id
              WHERE u.telegram_id LIKE ? AND COALESCE(p.enabled, 1) = 1 AND u.id <> ?
                AND NOT EXISTS (SELECT 1 FROM partners staff WHERE staff.city_id = ? AND staff.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1) AND staff.active = 1 AND COALESCE(staff.status, 'active') = 'active')
              ORDER BY (SELECT COUNT(*) FROM wish_delivery_log l WHERE l.recipient_user_id = u.id AND l.editorial_wish_id IS NOT NULL), u.id
              LIMIT 1`).get(`${cityId}:%`, wish.author_user_id, cityId) as { id: number; telegram_id: string } | undefined;
            if (fallback) {
              createUserNotification({
                userId: fallback.id, cityId,
                eventKey: `editorial-wish:${wish.id}`,
                type: 'editorial_wish_received',
                title: '💌 Тебе пришло новогоднее послание!',
                message: editorial.message,
                target: 'mail',
              });
              db.prepare("UPDATE wishes SET recipient_user_id = ?, delivery_status = 'sent', status = 'delivered', delivered_at = CURRENT_TIMESTAMP, last_delivery_error = NULL WHERE id = ?").run(fallback.id, wish.id);
              db.prepare("INSERT INTO wish_delivery_log(wish_id, editorial_wish_id, city_id, recipient_user_id, status, attempt, error) VALUES (?, ?, ?, ?, 'sent', 1, NULL)").run(wish.id, editorial.id, cityId, fallback.id);
              sent++;
              continue;
            }
          }
          db.prepare("UPDATE wishes SET delivery_status = 'skipped', last_delivery_error = 'no eligible recipient' WHERE id = ?").run(wish.id); continue;
        }
        const attempt = wish.delivery_attempts + 1;
        try {
          createUserNotification({
            userId: recipient.id, cityId,
            eventKey: `wish-delivery:${wish.id}`,
            type: 'wish_received',
            title: '💌 Тебе пришло новогоднее послание!',
            message: 'Кто-то оставил тебе немного новогоднего тепла. Загляни в Почту.',
            target: 'mail',
          });
          db.prepare("UPDATE wishes SET recipient_user_id = ?, delivery_status = 'sent', status = 'delivered', delivery_attempts = ?, delivered_at = CURRENT_TIMESTAMP, last_delivery_error = NULL WHERE id = ?").run(recipient.id, attempt, wish.id);
          db.prepare('INSERT INTO wish_delivery_log(wish_id, city_id, recipient_user_id, status, attempt) VALUES (?, ?, ?, \'sent\', ?)').run(wish.id, cityId, recipient.id, attempt);
          sent++;
        } catch (error) {
          const text = error instanceof Error ? error.message.slice(0, 500) : 'Telegram delivery failed';
          const final = attempt >= MAX_DELIVERY_ATTEMPTS;
          db.prepare(`UPDATE wishes SET recipient_user_id = ?, delivery_status = ?, delivery_attempts = ?, last_delivery_error = ? WHERE id = ?`).run(recipient.id, final ? 'failed' : 'pending', attempt, text, wish.id);
          db.prepare('INSERT INTO wish_delivery_log(wish_id, city_id, recipient_user_id, status, attempt, error) VALUES (?, ?, ?, \'failed\', ?, ?)').run(wish.id, cityId, recipient.id, attempt, text);
          failed++;
        }
      }
      db.prepare('UPDATE wish_delivery_runs SET finished_at = CURRENT_TIMESTAMP WHERE city_id = ? AND run_key = ?').run(cityId, runKey);
    }
  } finally { deliveryRunning = false; }
  return { skipped: false, sent, failed };
}


const notificationMaxAttempts = Math.max(1, Number(process.env.NOTIFICATION_MAX_ATTEMPTS ?? 5));
const notificationRetryMinutes = Math.max(1, Number(process.env.NOTIFICATION_RETRY_MINUTES ?? 10));
let notificationRunning = false;

function notificationMiniAppUrl(cityId: string, target: 'camera' | 'mail' | 'admin-mail' | 'admin-photos') {
  const tunnelFile = resolve('./data/telegram-public-url.txt');
  const tunnel = existsSync(tunnelFile) ? readFileSync(tunnelFile, 'utf8').trim() : '';
  const city = db.prepare('SELECT mini_app_url FROM cities WHERE id = ?').get(cityId) as { mini_app_url: string | null } | undefined;
  const base = tunnel || process.env.PUBLIC_APP_URL || city?.mini_app_url || '';
  if (!base) return undefined;
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:') return undefined;
    // The user-facing mail route is /:city/holiday; the notification type is 'mail'.
    url.pathname = target.startsWith('admin-') ? `/${cityId}/admin` : `/${cityId}/${target === 'mail' ? 'holiday' : 'camera'}`;
    url.search = '';
    if (target.startsWith('admin-')) url.searchParams.set('section', target === 'admin-mail' ? 'holiday-mail' : 'holiday-photos');
    url.hash = '';
    return url.toString();
  } catch { return undefined; }
}

export async function deliverPendingNotifications() {
  if (notificationRunning) return { skipped: true, sent: 0, failed: 0 };
  notificationRunning = true;
  let sent = 0; let failed = 0;
  try {
    const pending = db.prepare(`SELECT n.id, n.user_id, n.city_id, n.title, n.message, n.target, n.telegram_attempts,
        u.telegram_id
      FROM notifications n JOIN users u ON u.id = n.user_id
      WHERE n.telegram_status IN ('pending','failed') AND n.telegram_attempts < ?
        AND NOT (n.type IN ('wish_received','editorial_wish_received') AND EXISTS (SELECT 1 FROM partners staff WHERE staff.city_id = n.city_id AND staff.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1) AND staff.active = 1 AND staff.role IN ('partner','organizer')))
        AND (n.telegram_last_attempt_at IS NULL OR datetime(n.telegram_last_attempt_at) <= datetime('now', ?))
      ORDER BY n.created_at, n.id LIMIT 100`).all(notificationMaxAttempts, `-${notificationRetryMinutes} minutes`) as {
        id: number; user_id: number; city_id: string; title: string; message: string; target: 'camera' | 'mail' | 'admin-mail' | 'admin-photos';
        telegram_attempts: number; telegram_id: string;
      }[];
    for (const item of pending) {
      const bot = deliveryBots.get(item.city_id);
      if (!bot) continue; // Keep queued until that city's bot is configured.
      const appUrl = notificationMiniAppUrl(item.city_id, item.target);
      if (!appUrl) continue; // A Web App button requires a public HTTPS origin.
      const claimed = db.prepare(`UPDATE notifications
        SET telegram_attempts = telegram_attempts + 1, telegram_last_attempt_at = CURRENT_TIMESTAMP
        WHERE id = ? AND telegram_status IN ('pending','failed') AND telegram_attempts < ?
          AND (telegram_last_attempt_at IS NULL OR datetime(telegram_last_attempt_at) <= datetime('now', ?))`)
        .run(item.id, notificationMaxAttempts, `-${notificationRetryMinutes} minutes`);
      if (claimed.changes !== 1) continue;
      try {
        const label = item.target === 'camera' ? 'Открыть камеру' : item.target === 'mail' ? 'Открыть почту' : 'Открыть модерацию';
        await bot.telegram.sendMessage(item.telegram_id.split(':')[1], `${item.title}\n\n${item.message}`, {
          reply_markup: { inline_keyboard: [[{ text: label, web_app: { url: appUrl } }]] },
        });
        db.prepare("UPDATE notifications SET telegram_status = 'sent', telegram_error = NULL WHERE id = ?").run(item.id);
        sent++;
      } catch (error) {
        const detail = error && typeof error === 'object' ? error as { message?: string; response?: { error_code?: number } } : undefined;
        const message = String(detail?.message ?? 'Telegram notification delivery failed').slice(0, 500);
        // Telegram 400/403 responses such as CHAT_NOT_FOUND or bot-blocked are
        // permanent until the participant opens/unblocks the bot. Keep the
        // in-app notification, record the outcome, and do not retry forever.
        const code = detail?.response?.error_code;
        const permanent = code === 403 || (code === 400 && /chat not found|can't initiate|blocked|deactivated/i.test(message));
        db.prepare("UPDATE notifications SET telegram_status = ?, telegram_error = ? WHERE id = ?")
          .run(permanent ? 'skipped' : 'failed', message, item.id);
        failed++;
      }
    }
  } finally { notificationRunning = false; }
  return { skipped: false, sent, failed };
}

const collageIntervalMs = Math.max(60_000, Number(process.env.COLLAGE_SCHEDULER_INTERVAL_MS ?? 300_000));
const collageMaxAttempts = Math.max(1, Number(process.env.COLLAGE_MAX_DELIVERY_ATTEMPTS ?? 5));
let collageTimer: NodeJS.Timeout | undefined;
let collageRunning = false;
const collageTimezones: Record<string, string> = {
  rostov: process.env.COLLAGE_TZ_ROSTOV ?? 'Europe/Moscow',
  krasnodar: process.env.COLLAGE_TZ_KRASNODAR ?? 'Europe/Moscow'
};

function cityLocalDate(cityId: string, now: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: collageTimezones[cityId] ?? 'Europe/Moscow',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)])) as Record<string, number>;
}

export function isCollageOpen(cityId: string, now = new Date()) {
  const local = cityLocalDate(cityId, now);
  const hour = Math.max(0, Math.min(23, Number(process.env.COLLAGE_LAUNCH_HOUR ?? 0)));
  const minute = Math.max(0, Math.min(59, Number(process.env.COLLAGE_LAUNCH_MINUTE ?? 0)));
  return local.month === 12 && local.day === 31 && (local.hour > hour || (local.hour === hour && local.minute >= minute));
}

type GeneratedCollage = { userId: number; collageId: number };
type CityCollageResult = { generated: number; collages: GeneratedCollage[] };

function xmlText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function createCollagesForCity(cityId: string): CityCollageResult {
  if (!['rostov', 'krasnodar'].includes(cityId)) throw new Error('UNKNOWN_CITY');
  const users = db.prepare("SELECT DISTINCT user_id FROM photo_submissions WHERE city_id = ? AND status = 'accepted' AND storage_path IS NOT NULL").all(cityId) as { user_id: number }[];
  let generated = 0;
  const collages: GeneratedCollage[] = [];
  const root = resolve(process.env.PHOTO_STORAGE_PATH ?? './data/photos');

  for (const user of users) {
    const rows = db.prepare("SELECT p.id, p.storage_path, t.title, t.door FROM photo_submissions p JOIN advent_tasks t ON t.id = p.task_id WHERE p.city_id = ? AND p.user_id = ? AND p.status = 'accepted' AND p.storage_path IS NOT NULL ORDER BY p.created_at, p.id").all(cityId, user.user_id) as { id: number; storage_path: string; title: string; door: number }[];
    if (!rows.length) continue;
    const legacySourceHash = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    const sourceHash = createHash('sha256').update(`CHOKUDA_SVG_V2:${JSON.stringify(rows)}`).digest('hex');
    const key = `${cityId}/${user.user_id}/collages/${sourceHash}.svg`;
    const imageBlocks = rows.flatMap((row, index) => {
      try {
        const absolute = resolve(root, row.storage_path);
        // Embed the original upload directly. This preserves source quality and avoids
        // requiring ImageMagick (which is often absent on Windows developer machines).
        if (!existsSync(absolute)) throw new Error(`PHOTO_FILE_NOT_FOUND: ${row.storage_path}`);
        const extension = absolute.toLowerCase().split('.').pop() ?? '';
        const mime = extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg';
        const photo = readFileSync(absolute).toString('base64');
        const column = index % 2;
        const line = Math.floor(index / 2);
        const x = 36 + column * 426;
        const y = 166 + line * 282;
        const title = xmlText(row.title.length > 34 ? `${row.title.slice(0, 31)}…` : row.title);
        return [`<g><rect x="${x}" y="${y}" width="402" height="258" rx="18" fill="#1b2220" stroke="#35413b"/><image href="data:${mime};base64,${photo}" x="${x + 10}" y="${y + 10}" width="382" height="202" preserveAspectRatio="xMidYMid slice"/><rect x="${x + 10}" y="${y + 10}" width="382" height="202" rx="12" fill="none" stroke="#d6f34a" stroke-opacity=".28"/><text x="${x + 16}" y="${y + 239}" fill="#d6f34a" font-size="16" font-family="Arial, sans-serif" font-weight="700">ДЕНЬ ${row.door}</text><text x="${x + 124}" y="${y + 239}" fill="#fff8ee" font-size="16" font-family="Arial, sans-serif">${title}</text></g>`];
      } catch (error) {
        console.error(`[collage:${cityId}] cannot render photo submission ${row.id} (${row.storage_path})`, error);
        throw error;
      }
    }).join('');
    if (!imageBlocks) continue;

    const directory = resolve(root, cityId, String(user.user_id), 'collages');
    mkdirSync(directory, { recursive: true });
    const filePath = resolve(root, key);
    try {
    const collageHeight = 166 + Math.ceil(rows.length / 2) * 282 + 74;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${collageHeight}" viewBox="0 0 900 ${collageHeight}"><rect width="100%" height="100%" fill="#101615"/><circle cx="842" cy="55" r="82" fill="#d6f34a" opacity=".055"/><text x="38" y="58" fill="#d6f34a" font-size="22" font-family="Arial, sans-serif" font-weight="700" letter-spacing="2">✳ CHOKUDA</text><text x="38" y="112" fill="#fff8ee" font-size="38" font-family="Arial, sans-serif" font-weight="700">Твой декабрь в кадре</text><text x="40" y="140" fill="#aab4ac" font-size="15" font-family="Arial, sans-serif">Моменты, которые хочется сохранить</text>${imageBlocks}<path d="M36 ${collageHeight - 34} H864" stroke="#35413b"/><text x="38" y="${collageHeight - 12}" fill="#d6f34a" font-size="13" font-family="Arial, sans-serif" letter-spacing="2">CHOKUDA · ПОЧТА НОВОГОДНИХ ЧУДЕС</text></svg>`;
    writeFileSync(filePath, svg, { flag: 'w' });
    } catch (error) {
      // A previous attempt may have written the immutable source-hash file before its DB row.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }

    const current = db.prepare('SELECT id FROM collages WHERE city_id = ? AND user_id = ? AND source_hash = ?').get(cityId, user.user_id, sourceHash) as { id: number } | undefined;
    const legacy = current ? undefined : db.prepare("SELECT id FROM collages WHERE city_id = ? AND user_id = ? AND source_hash = ? AND storage_path LIKE '%.svg'").get(cityId, user.user_id, legacySourceHash) as { id: number } | undefined;
    if (legacy) {
      // Upgrade the existing record in place: preserve delivery history and avoid sending a duplicate collage.
      db.prepare("UPDATE collages SET storage_path = ?, source_hash = ?, status = 'ready', error = NULL WHERE id = ?").run(key, sourceHash, legacy.id);
    }
    const inserted = current || legacy ? { changes: 0 } : db.prepare("INSERT OR IGNORE INTO collages(city_id,user_id,storage_path,source_hash,status) VALUES(?,?,?,?,'ready')").run(cityId, user.user_id, key, sourceHash);
    if (Number(inserted.changes) > 0) generated++;
    const collage = db.prepare('SELECT id FROM collages WHERE city_id = ? AND user_id = ? AND source_hash = ?').get(cityId, user.user_id, sourceHash) as { id: number } | undefined;
    if (collage) collages.push({ userId: user.user_id, collageId: collage.id });
  }
  return { generated, collages };
}

/**
 * Admin-triggered generation for one city. Before Dec 31 this only prepares the
 * admin-side collage records; the participant API and file endpoint remain date-gated.
 * On/after the configured launch time, generated collages are delivered as well.
 */
export async function generateCollagesForCity(cityId: string, now = new Date()) {
  if (!['rostov', 'krasnodar'].includes(cityId)) throw new Error('UNKNOWN_CITY');
  if (collageRunning) return { skipped: true, generated: 0, total: 0, sent: 0, failed: 0, deliveryDeferred: !isCollageOpen(cityId, now) };
  collageRunning = true;
  let sent = 0;
  let failed = 0;
  try {
    const result = createCollagesForCity(cityId);
    const deliveryDeferred = !isCollageOpen(cityId, now);
    if (!deliveryDeferred) {
      for (const item of result.collages) {
        try {
          const response = await sendCollage(cityId, item.userId, item.collageId, false);
          if (response.sent) sent++;
        } catch {
          failed++;
        }
      }
    }
    return { skipped: false, generated: result.generated, total: result.collages.length, sent, failed, deliveryDeferred };
  } finally {
    collageRunning = false;
  }
}

export async function generateAndDeliverCollages(now = new Date()) {
  if (collageRunning) return { skipped: true, generated: 0, sent: 0, failed: 0 };
  collageRunning = true;
  let generated = 0;
  let sent = 0;
  let failed = 0;
  try {
    for (const cityId of ['rostov', 'krasnodar']) {
      if (!isCollageOpen(cityId, now)) continue;
      const result = createCollagesForCity(cityId);
      generated += result.generated;
      for (const item of result.collages) {
        try {
          const response = await sendCollage(cityId, item.userId, item.collageId, false);
          if (response.sent) sent++;
        } catch {
          failed++;
        }
      }
    }
  } finally {
    collageRunning = false;
  }
  return { skipped: false, generated, sent, failed };
}

export function startCollageScheduler() {
  if (process.env.DISABLE_COLLAGE_SCHEDULER === '1') return;
  if (!collageTimer) {
    void generateAndDeliverCollages();
    collageTimer = setInterval(() => { void generateAndDeliverCollages(); }, collageIntervalMs);
  }
}

export function stopCollageScheduler() {
  if (collageTimer) clearInterval(collageTimer);
  collageTimer = undefined;
}

export async function sendCollage(cityId: string, userId: number, collageId: number, force = false) {
  const collage = db.prepare('SELECT c.id, c.storage_path, c.status, u.telegram_id FROM collages c JOIN users u ON u.id = c.user_id WHERE c.id = ? AND c.city_id = ? AND c.user_id = ?').get(collageId, cityId, userId) as { id: number; storage_path: string; status: string; telegram_id: string } | undefined;
  if (!collage || collage.status !== 'ready') throw new Error('COLLAGE_NOT_READY');
  const alreadySent = db.prepare("SELECT id FROM collage_delivery_log WHERE collage_id = ? AND status = 'sent' LIMIT 1").get(collageId);
  if (alreadySent && !force) return { sent: false, reason: 'already_sent' as const };
  if (!force) {
    const attempts = db.prepare("SELECT COUNT(*) AS count FROM collage_delivery_log WHERE collage_id = ? AND status = 'failed'").get(collageId) as { count: number };
    if (attempts.count >= collageMaxAttempts) return { sent: false, reason: 'max_attempts' as const };
  }
  const bot = deliveryBots.get(cityId);
  if (!bot?.telegram.sendPhoto && !bot?.telegram.sendDocument) throw new Error('CITY_BOT_UNAVAILABLE');
  const appUrl = notificationMiniAppUrl(cityId, 'mail');
  if (!appUrl) throw new Error('PUBLIC_APP_URL_REQUIRED');
  const absolute = resolve(process.env.PHOTO_STORAGE_PATH ?? './data/photos', collage.storage_path);
  const extension = collage.storage_path.toLowerCase().split('.').pop() ?? 'jpg';
  const fileName = `chokuda-december-${collageId}.${extension}`;
  try {
    const source = await import('node:fs/promises').then(({ readFile }) => readFile(absolute));
    const extra = {
      caption: 'Ваш декабрь в кадре готов ✨',
      reply_markup: {
        inline_keyboard: [[{
          text: 'Посмотреть свой декабрь',
          web_app: { url: appUrl }
        }]]
      }
    };
    // Telegram accepts JPEG/PNG as photos, but SVG only as a document.
    const result = extension === 'svg'
      ? await bot.telegram.sendDocument!(collage.telegram_id.split(':')[1], { source, filename: fileName }, extra)
      : await bot.telegram.sendPhoto!(collage.telegram_id.split(':')[1], { source, filename: fileName }, extra);
    db.prepare("INSERT INTO collage_delivery_log(collage_id, city_id, user_id, status, error) VALUES (?, ?, ?, 'sent', NULL)").run(collageId, cityId, userId);
    db.prepare('UPDATE collages SET sent_at = CURRENT_TIMESTAMP WHERE id = ?').run(collageId);
    return { sent: true, messageId: result.message_id ?? null };
  } catch (error) {
    const text = error instanceof Error ? error.message.slice(0, 500) : 'Telegram collage delivery failed';
    db.prepare("INSERT INTO collage_delivery_log(collage_id, city_id, user_id, status, error) VALUES (?, ?, ?, 'failed', ?)").run(collageId, cityId, userId, text);
    throw error;
  }
}

export function startWishDeliveryScheduler() {
  if (process.env.DISABLE_WISH_SCHEDULER === '1') return;
  const tick = async () => {
    try {
      await deliverApprovedWishes();
      await deliverPendingNotifications();
    } catch (error) { console.error('Wish delivery failed.', error); }
  };
  if (!deliveryTimer) {
    void tick();
    deliveryTimer = setInterval(() => { void tick(); }, deliveryIntervalMs);
  }
}

export function startNotificationScheduler() {
  if (process.env.DISABLE_NOTIFICATION_SCHEDULER === '1') return;
  const intervalMs = Math.max(15_000, Number(process.env.NOTIFICATION_SCHEDULER_INTERVAL_MS ?? 60_000));
  const tick = async () => {
    try {
      createNotificationsForOpenHolidayTasks();
      await deliverPendingNotifications();
    } catch (error) { console.error('Notification delivery failed.', error); }
  };
  if (!notificationTimer) {
    void tick();
    notificationTimer = setInterval(() => { void tick(); }, intervalMs);
  }
}

export function stopWishDeliveryScheduler() {
  if (deliveryTimer) clearInterval(deliveryTimer);
  if (notificationTimer) clearInterval(notificationTimer);
  deliveryTimer = undefined;
  notificationTimer = undefined;
  stopCollageScheduler();
}

export type TelegramBotLike = { stop: () => void | Promise<void> };
export const telegramBots: TelegramBotLike[] = [];

export async function stopTelegramBots() {
  await Promise.allSettled(telegramBots.map(async (bot) => {
    try { await Promise.resolve(bot.stop()); }
    catch (error) { console.error('Telegram bot shutdown failed', error); }
  }));
}

const localTunnelUrlFile = resolve('./data/telegram-public-url.txt');

function makeLaunchButton(cityId: string, configuredUrl: string | null) {
  const localUrl = existsSync(localTunnelUrlFile) ? readFileSync(localTunnelUrlFile, 'utf8').trim() : '';
  const appUrl = localUrl || configuredUrl || process.env.PUBLIC_APP_URL;
  if (!appUrl) return undefined;
  try {
    const url = new URL(appUrl);
    if (url.protocol !== 'https:') return undefined;
    url.pathname = `/${cityId}`;
    url.search = '';
    return Markup.inlineKeyboard([Markup.button.webApp('Открыть календарь', url.toString())]);
  } catch {
    console.error(`Invalid Mini App URL configured for ${cityId}.`);
    return undefined;
  }
}

const botConfigs = [
  { token: process.env.BOT_TOKEN_ROSTOV, cityId: 'rostov' },
  { token: process.env.BOT_TOKEN_KRASNODAR, cityId: 'krasnodar' },
].filter((item): item is { token: string; cityId: string } => Boolean(item.token));

for (const { token, cityId } of process.env.DISABLE_TELEGRAM_BOTS === '1' ? [] : botConfigs) {
  const bot = new Telegraf(token);
  telegramBots.push(bot);
  registerDeliveryBot(cityId, bot);
  const city = db.prepare('SELECT name, mini_app_url FROM cities WHERE id = ?').get(cityId) as { name: string; mini_app_url: string | null };
  const welcome = `Добро пожаловать в новогодний адвент ${city.name}!\n\nОткрывайте окошки, забирайте предложения городских партнёров и показывайте персональный QR-код при посещении. Каждый код действует один раз.`;
  bot.start((ctx) => {
    const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';
    const payload = text.split(/\s+/, 2)[1] ?? '';
    const button = makeLaunchButton(cityId, city.mini_app_url);
    if (payload.startsWith('invite_')) {
      const redeemed = redeemPartnerInvitation({ cityId, token: payload.slice('invite_'.length), telegramId: String(ctx.from.id), firstName: ctx.from.first_name ?? '' });
      if (!redeemed.ok) {
        const message = redeemed.reason === 'expired'
          ? 'Срок действия приглашения истёк. Попросите администратора создать новую ссылку.'
          : redeemed.reason === 'already_has_access'
            ? 'У этого Telegram-аккаунта уже есть доступ в этом городе. Откройте кабинет из меню бота.'
            : 'Ссылка приглашения недействительна или уже использована. Попросите администратора создать новую.';
        return button ? ctx.reply(message, button) : ctx.reply(message);
      }
      const roleLabel = 'партнёра';
      const message = `Готово, ${redeemed.name}! Доступ ${roleLabel} в городе активирован. Откройте кабинет кнопкой ниже.`;
      return button ? ctx.reply(message, button) : ctx.reply(`${message}\n\nКалендарь скоро появится.`);
    }
    return button ? ctx.reply(welcome, button) : ctx.reply(`${welcome}\n\nКалендарь скоро появится.`);
  });
  bot.command('id', (ctx) => ctx.reply(`Ваш Telegram ID: ${ctx.from.id}. Для доступа партнёра попросите главного администратора прислать одноразовую ссылку-приглашение и откройте её через этот бот.`)); 
  bot.command('calendar', (ctx) => {
    const button = makeLaunchButton(cityId, city.mini_app_url);
    return button ? ctx.reply('Ваш городской календарь подарков ждёт вас.', button) : ctx.reply('Ссылка на календарь ещё не настроена.');
  });

  bot.command('mail', (ctx) => ctx.reply('Напишите новогоднее пожелание одним сообщением. Оно попадёт на модерацию организатора.'));
  bot.on('text', (ctx) => {
    const updateId = ctx.update.update_id;
    const claimed = db.prepare('INSERT OR IGNORE INTO telegram_updates(city_id, update_id) VALUES (?, ?)').run(cityId, updateId);
    if (claimed.changes !== 1 || ctx.message.text.startsWith('/')) return;
    const user = ensureUser(`${cityId}:${ctx.from.id}`, ctx.from.first_name ?? '');
    const task = db.prepare("SELECT id FROM advent_tasks WHERE city_id = ? AND type = 'wish' AND active = 1 AND datetime(opens_at) <= datetime('now') AND (closes_at IS NULL OR datetime(closes_at) >= datetime('now')) ORDER BY door LIMIT 1").get(cityId) as { id: number } | undefined;
    if (!task) return ctx.reply('Сейчас нет открытого задания для «Почты новогодних чудес».');
    const text = ctx.message.text.trim();
    if (text.length < 10 || text.length > 1000 || /https?:\/\/|t\.me\/|\+7\s?\(?\d{3}/i.test(text)) return ctx.reply('Сообщение должно быть от 10 до 1000 символов и не содержать ссылок или телефонов.');
    try {
      const created = db.prepare('INSERT INTO wishes(city_id, task_id, author_user_id, message) VALUES (?, ?, ?, ?) RETURNING id').get(cityId, task.id, user.id, text) as { id: number };
      createStaffModerationNotification({ cityId, eventKey: `moderate-wish:${created.id}`, type: 'moderation_wish', title: '💌 Новое пожелание — нужна модерация', message: `Поступило пожелание от участника. Проверьте текст в разделе «Почта» города.`, target: 'admin-mail' });
      return ctx.reply('Сообщение принято и отправлено на модерацию.');
    } catch { return ctx.reply('Такое сообщение уже было принято или временно недоступно.'); }
  });
  // Participant photos are captured and uploaded only from the Mini App camera.
  // Do not accept Telegram chat photos as a second, inconsistent upload path.


  bot.launch().catch(() => console.error(`Bot ${cityId} failed to start. Check the bot configuration and network connection.`));
  bot.telegram.getMe().then((info) => db.prepare('UPDATE cities SET bot_username = ? WHERE id = ?').run(info.username ?? null, cityId)).catch(() => undefined);
  console.info(`Bot ${cityId} ready`);
}
