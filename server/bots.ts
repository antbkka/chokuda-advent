import { existsSync, mkdirSync, readFileSync, statfsSync, statSync, unlinkSync } from 'node:fs';
import { freemem, loadavg, totalmem, uptime as systemUptime } from 'node:os';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { Telegraf, Markup } from 'telegraf';
import { db, ensureUser } from './db.js';
import { createNotificationsForOpenHolidayTasks, createNotificationsForOpenedOffers, createStaffModerationNotification, createUserNotification } from './notifications.js';
import { redeemPartnerInvitation } from './invitations.js';
import { renderCollagePdf } from './collage-render.js';
import { acquireDatabaseJobLock, releaseDatabaseJobLock } from './job-lock.js';


const SERVER_STATUS_RECIPIENT = process.env.STORAGE_REPORT_TELEGRAM_ID?.trim() ?? '';

function formatStatusBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return 'н/д';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatDuration(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return [days ? `${days} д.` : '', hours ? `${hours} ч.` : '', `${minutes} мин.`].filter(Boolean).join(' ');
}

function makeLiveServerStatus(): string {
  const memory = process.memoryUsage();
  const loads = loadavg();
  let diskLine = 'Диск /app/data: н/д';
  try {
    const disk = statfsSync('/app/data');
    const total = disk.blocks * disk.bsize;
    const free = disk.bavail * disk.bsize;
    const used = Math.max(0, total - free);
    const percent = total > 0 ? (used / total * 100).toFixed(1) : 'н/д';
    diskLine = `Диск /app/data: ${formatStatusBytes(used)} / ${formatStatusBytes(total)} (${percent}%), свободно ${formatStatusBytes(free)}`;
  } catch { /* The mounted data volume may be unavailable in a local test. */ }

  let databaseLine = 'База SQLite: н/д';
  try {
    const databasePath = process.env.DATABASE_PATH ?? '/app/data/advent.sqlite';
    databaseLine = `База SQLite: ${formatStatusBytes(statSync(databasePath).size)}`;
  } catch { /* Report unavailable without exposing filesystem paths. */ }

  return [
    '🖥 Текущее состояние CHOKUDA',
    `Время: ${new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })} МСК`,
    'Статус приложения: работает (команда обработана ботом)',
    `Uptime процесса: ${formatDuration(process.uptime())}`,
    `Uptime системы: ${formatDuration(systemUptime())}`,
    '',
    '⚙️ Нагрузка',
    `Load average (1/5/15 мин): ${loads.map((value) => value.toFixed(2)).join(' / ')}`,
    `Память процесса RSS: ${formatStatusBytes(memory.rss)}`,
    `Heap: ${formatStatusBytes(memory.heapUsed)} / ${formatStatusBytes(memory.heapTotal)}`,
    `RAM системы: ${formatStatusBytes(totalmem() - freemem())} / ${formatStatusBytes(totalmem())} занято`,
    '',
    '💾 Хранилище',
    diskLine,
    databaseLine,
    '',
    'Данные обновлены в момент выполнения команды.',
  ].join('\n');
}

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

export async function sendStorageReport(chatId: string, text: string) {
  const bot = deliveryBots.get('rostov');
  if (!bot) throw new Error('Ростовский Telegram-бот не зарегистрирован');
  return bot.telegram.sendMessage(chatId, text, { disable_web_page_preview: true });
}

export async function deliverApprovedWishes(runAt = new Date()) {
  if (deliveryRunning) return { skipped: true, sent: 0, failed: 0 };
  const jobLock = acquireDatabaseJobLock(db, 'approved-wish-delivery');
  if (!jobLock) return { skipped: true, sent: 0, failed: 0 };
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
              AND NOT EXISTS (SELECT 1 FROM wish_assignments a WHERE a.city_id = ? AND a.recipient_user_id = u.id AND a.assignment_key = ?)
              AND NOT EXISTS (SELECT 1 FROM partners staff WHERE staff.city_id = ? AND staff.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1) AND staff.active = 1 AND COALESCE(staff.status, 'active') = 'active')
            ORDER BY u.id`).all(`${cityId}:%`, author.author_user_id, cityId, runKey, cityId) as { id: number; telegram_id: string }[];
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
  } finally {
    releaseDatabaseJobLock(db, jobLock);
    deliveryRunning = false;
  }
  return { skipped: false, sent, failed };
}


const notificationMaxAttempts = Math.max(1, Number(process.env.NOTIFICATION_MAX_ATTEMPTS ?? 5));
const notificationRetryMinutes = Math.max(1, Number(process.env.NOTIFICATION_RETRY_MINUTES ?? 10));
let notificationRunning = false;

function notificationMiniAppUrl(cityId: string, target: 'camera' | 'mail' | 'calendar' | 'admin-mail' | 'admin-photos') {
  const tunnelFile = resolve('./data/telegram-public-url.txt');
  const tunnel = existsSync(tunnelFile) ? readFileSync(tunnelFile, 'utf8').trim() : '';
  const city = db.prepare('SELECT mini_app_url FROM cities WHERE id = ?').get(cityId) as { mini_app_url: string | null } | undefined;
  const base = tunnel || process.env.PUBLIC_APP_URL || city?.mini_app_url || '';
  if (!base) return undefined;
  try {
    const url = normalizeMiniAppOrigin(new URL(base));
    if (url.protocol !== 'https:') return undefined;
    // The user-facing mail route is /:city/holiday; the notification type is 'mail'.
    url.pathname = target.startsWith('admin-') ? `/${cityId}/admin` : target === 'calendar' ? `/${cityId}` : `/${cityId}/${target === 'mail' ? 'holiday' : 'camera'}`;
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
      ORDER BY n.created_at, n.id LIMIT 1000`).all(notificationMaxAttempts, `-${notificationRetryMinutes} minutes`) as {
        id: number; user_id: number; city_id: string; title: string; message: string; target: 'camera' | 'mail' | 'calendar' | 'admin-mail' | 'admin-photos';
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
        const label = item.target === 'camera' ? 'Открыть камеру' : item.target === 'mail' ? 'Открыть почту' : item.target === 'calendar' ? 'Открыть календарь' : 'Открыть модерацию';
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
const collageSendIntervalMs = Math.max(34, Number(process.env.COLLAGE_SEND_INTERVAL_MS ?? 50));
const waitForNextCollageSend = () => new Promise((resolve) => setTimeout(resolve, collageSendIntervalMs));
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

export function getCollageReleaseAt(cityId: string): Date | null {
  const setting = db.prepare('SELECT release_at FROM collage_release_settings WHERE city_id = ?').get(cityId) as { release_at: string } | undefined;
  if (!setting?.release_at) return null;
  const timestamp = Date.parse(setting.release_at);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

export function isCollageOpen(cityId: string, now = new Date()) {
  const releaseAt = getCollageReleaseAt(cityId);
  return releaseAt !== null && now.getTime() >= releaseAt.getTime();
}

type GeneratedCollage = { userId: number; collageId: number };
type CityCollageResult = { generated: number; collages: GeneratedCollage[]; errors: { userId: number; message: string }[] };

function formatTaskDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'в выбранную дату';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', year: 'numeric'
  }).format(date).replace(/ г\.?$/, ' года');
}

function createCollagesForCity(cityId: string, onlyUserId?: number, cleanupOriginals = true): CityCollageResult {
  if (!['rostov', 'krasnodar'].includes(cityId)) throw new Error('UNKNOWN_CITY');
  const users = (onlyUserId === undefined
    ? db.prepare("SELECT DISTINCT user_id FROM photo_submissions WHERE city_id = ? AND status = 'accepted' AND storage_path IS NOT NULL").all(cityId)
    : db.prepare("SELECT DISTINCT user_id FROM photo_submissions WHERE city_id = ? AND user_id = ? AND status = 'accepted' AND storage_path IS NOT NULL").all(cityId, onlyUserId)) as { user_id: number }[];
  let generated = 0;
  const collages: GeneratedCollage[] = [];
  const errors: { userId: number; message: string }[] = [];
  const root = resolve(process.env.PHOTO_STORAGE_PATH ?? './data/photos');

  for (const user of users) {
    try {
    const rows = db.prepare(`SELECT p.id, p.storage_path, t.title, t.door, t.opens_at
      FROM photo_submissions p JOIN advent_tasks t ON t.id = p.task_id
      WHERE p.city_id = ? AND p.user_id = ? AND p.status = 'accepted' AND p.storage_path IS NOT NULL
      ORDER BY t.door, p.created_at, p.id`).all(cityId, user.user_id) as { id: number; storage_path: string; title: string; door: number; opens_at: string }[];
    if (!rows.length) continue;

    // Include the exact city SVG in the cache key. Otherwise existing PDFs survive
    // template deployments and the server keeps returning the previous layout.
    const templatePath = resolve(process.cwd(), 'server/templates/collage', `${cityId}.svg`);
    if (!existsSync(templatePath)) throw new Error(`COLLAGE_TEMPLATE_NOT_FOUND:${cityId}`);
    const templateHash = createHash('sha256').update(readFileSync(templatePath)).digest('hex');
    const sourceHash = createHash('sha256').update(`CHOKUDA_PRINT_PDF_V2:${templateHash}:${JSON.stringify(rows)}`).digest('hex');
    const isPreview = cleanupOriginals ? 0 : 1;
    const current = db.prepare('SELECT id, storage_path FROM collages WHERE city_id = ? AND user_id = ? AND source_hash = ? AND is_preview = ?').get(cityId, user.user_id, sourceHash, isPreview) as { id: number; storage_path: string } | undefined;
    if (current && existsSync(resolve(root, current.storage_path))) {
      // Recover safely if the process stopped after saving the PDF but before purging originals.
      if (cleanupOriginals) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of rows) db.prepare('UPDATE photo_submissions SET storage_path = NULL WHERE id = ? AND city_id = ? AND user_id = ?').run(row.id, cityId, user.user_id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      for (const row of rows) {
        try { unlinkSync(resolve(root, row.storage_path)); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[collage:${cityId}] original cleanup failed for ${row.id}`, error); }
      }
      }
      collages.push({ userId: user.user_id, collageId: current.id });
      continue;
    }

    const cards = rows.map((row) => {
      const absolute = resolve(root, row.storage_path);
      if (!existsSync(absolute)) throw new Error(`PHOTO_FILE_NOT_FOUND:${row.storage_path}`);
      return { cityId: cityId as 'rostov' | 'krasnodar', photoPath: absolute, taskTitle: row.title, day: row.door, date: formatTaskDate(row.opens_at) };
    });
    const directory = resolve(root, cityId, String(user.user_id), 'collages');
    mkdirSync(directory, { recursive: true });
    const relativePath = `${cityId}/${user.user_id}/collages/${sourceHash}.pdf`;
    const absolutePath = resolve(root, relativePath);
    const rendered = renderCollagePdf(cards, absolutePath);
    console.info(`[collage:${cityId}] PDF created for user ${user.user_id}: ${rendered.pages} pages, ${rendered.bytes} bytes`);

    let collageId: number;
    if (current) {
      db.prepare("UPDATE collages SET storage_path = ?, status = 'ready', error = NULL, sent_at = NULL, is_preview = ? WHERE id = ?").run(relativePath, isPreview, current.id);
      collageId = current.id;
    } else {
      const inserted = db.prepare(`INSERT OR IGNORE INTO collages(city_id,user_id,storage_path,source_hash,status,is_preview${cleanupOriginals ? '' : ',sent_at'}) VALUES(?,?,?,?,'ready',?${cleanupOriginals ? '' : ',CURRENT_TIMESTAMP'})`).run(cityId, user.user_id, relativePath, sourceHash, isPreview);
      const saved = db.prepare('SELECT id FROM collages WHERE city_id = ? AND user_id = ? AND source_hash = ?').get(cityId, user.user_id, sourceHash) as { id: number };
      collageId = saved.id;
      if (Number(inserted.changes) > 0) generated++;
    }

    // Delete originals only after the final PDF is rendered and the DB record is durable.
    if (cleanupOriginals) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        db.prepare('UPDATE photo_submissions SET storage_path = NULL WHERE id = ? AND city_id = ? AND user_id = ?').run(row.id, cityId, user.user_id);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    for (const row of rows) {
      try { unlinkSync(resolve(root, row.storage_path)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[collage:${cityId}] original cleanup failed for ${row.id}`, error); }
    }
    }
    collages.push({ userId: user.user_id, collageId });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ userId: user.user_id, message });
      console.error(`[collage:${cityId}] failed to generate PDF for user ${user.user_id}; originals were kept when generation did not complete`, error);
    }
  }
  return { generated, collages, errors };
}

/** Generate a non-destructive PDF preview for one internal user ID; never delivers it. */
export function generateCollagePreviewForUser(cityId: string, userId: number) {
  if (!['rostov', 'krasnodar'].includes(cityId)) throw new Error('UNKNOWN_CITY');
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error('INVALID_USER_ID');
  if (collageRunning) throw new Error('COLLAGE_GENERATION_BUSY');
  const jobLock = acquireDatabaseJobLock(db, 'collage-generation');
  if (!jobLock) throw new Error('COLLAGE_GENERATION_BUSY');
  collageRunning = true;
  try {
    const result = createCollagesForCity(cityId, userId, false);
    if (result.errors.length) throw new Error(result.errors[0].message);
    if (!result.collages.length) throw new Error('NO_ACCEPTED_PHOTOS_FOR_USER');
    return result.collages[0];
  } finally {
    releaseDatabaseJobLock(db, jobLock);
    collageRunning = false;
  }
}


function pendingCollagesForCity(cityId: string) {
  return db.prepare(`SELECT c.id AS collageId, c.user_id AS userId FROM collages c
    WHERE c.city_id = ? AND c.status = 'ready' AND c.is_preview = 0 AND c.storage_path LIKE '%.pdf' AND c.sent_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM collage_delivery_log l WHERE l.collage_id = c.id AND l.status = 'sent')
    ORDER BY c.user_id, c.id`).all(cityId) as GeneratedCollage[];
}

function cleanupExpiredCollages(now = new Date()) {
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const expired = db.prepare("SELECT id, storage_path FROM collages WHERE status = 'ready' AND datetime(created_at) <= datetime(?)").all(cutoff) as { id: number; storage_path: string }[];
  const root = resolve(process.env.PHOTO_STORAGE_PATH ?? './data/photos');
  for (const item of expired) {
    try { unlinkSync(resolve(root, item.storage_path)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue; }
    db.prepare("UPDATE collages SET status = 'failed', error = 'Файл автоматически удалён по сроку хранения (30 дней).' WHERE id = ?").run(item.id);
  }
}

/**
 * Admin-triggered generation for one city. Before the release time it reports the number
 * of eligible participants without rendering or deleting source photos. On release day it
 * creates the multi-page PDF, then delivers it through the city bot.
 */
export async function generateCollagesForCity(cityId: string, now = new Date()) {
  if (!['rostov', 'krasnodar'].includes(cityId)) throw new Error('UNKNOWN_CITY');
  if (collageRunning) return { skipped: true, generated: 0, total: 0, sent: 0, failed: 0, deliveryDeferred: !isCollageOpen(cityId, now) };
  const jobLock = acquireDatabaseJobLock(db, 'collage-generation');
  if (!jobLock) return { skipped: true, generated: 0, total: 0, sent: 0, failed: 0, deliveryDeferred: !isCollageOpen(cityId, now) };
  collageRunning = true;
  let sent = 0;
  let failed = 0;
  try {
    cleanupExpiredCollages();
    const deliveryDeferred = !isCollageOpen(cityId, now);
    if (deliveryDeferred) {
      const total = Number((db.prepare("SELECT COUNT(DISTINCT user_id) AS count FROM photo_submissions WHERE city_id = ? AND status = 'accepted' AND storage_path IS NOT NULL").get(cityId) as { count: number }).count);
      return { skipped: false, generated: 0, total, sent: 0, failed: 0, deliveryDeferred: true };
    }
    const result = createCollagesForCity(cityId);
    if (!deliveryDeferred) {
      for (const item of pendingCollagesForCity(cityId)) {
        try {
          const response = await sendCollage(cityId, item.userId, item.collageId, false);
          if (response.sent) sent++;
        } catch {
          failed++;
        }
        await waitForNextCollageSend();
      }
    }
    return { skipped: false, generated: result.generated, total: result.collages.length, sent, failed, deliveryDeferred, errors: result.errors };
  } finally {
    releaseDatabaseJobLock(db, jobLock);
    collageRunning = false;
  }
}

export async function generateAndDeliverCollages(now = new Date()) {
  if (collageRunning) return { skipped: true, generated: 0, sent: 0, failed: 0 };
  const jobLock = acquireDatabaseJobLock(db, 'collage-generation');
  if (!jobLock) return { skipped: true, generated: 0, sent: 0, failed: 0 };
  collageRunning = true;
  let generated = 0;
  let sent = 0;
  let failed = 0;
  try {
    cleanupExpiredCollages();
    for (const cityId of ['rostov', 'krasnodar']) {
      if (!isCollageOpen(cityId, now)) continue;
      const result = createCollagesForCity(cityId);
      generated += result.generated;
      for (const item of result.errors) {
        console.error('Collage generation failed.', { cityId, userId: item.userId, reason: item.message });
      }
      for (const item of pendingCollagesForCity(cityId)) {
        try {
          const response = await sendCollage(cityId, item.userId, item.collageId, false);
          if (response.sent) sent++;
        } catch (error) {
          failed++;
          console.error('Collage PDF delivery failed.', {
            cityId,
            collageId: item.collageId,
            reason: error instanceof Error ? error.message.slice(0, 300) : 'Unknown delivery error',
          });
        }
        await waitForNextCollageSend();
      }
    }
  } finally {
    releaseDatabaseJobLock(db, jobLock);
    collageRunning = false;
  }
  return { skipped: false, generated, sent, failed };
}

export function startCollageScheduler() {
  if (process.env.DISABLE_COLLAGE_SCHEDULER === '1') return;
  if (!collageTimer) {
    const tick = () => {
      void generateAndDeliverCollages().catch((error) => {
        console.error('Collage scheduler tick failed.', error);
      });
    };
    tick();
    collageTimer = setInterval(tick, collageIntervalMs);
  }
}

export function stopCollageScheduler() {
  if (collageTimer) clearInterval(collageTimer);
  collageTimer = undefined;
}

async function sendCollageUnlocked(cityId: string, userId: number, collageId: number, force = false) {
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
    // The final artifact is a multi-page PDF, so always deliver it as a document.
    const result = await bot.telegram.sendDocument!(collage.telegram_id.split(':')[1], { source, filename: fileName }, extra);
    db.prepare("INSERT INTO collage_delivery_log(collage_id, city_id, user_id, status, error) VALUES (?, ?, ?, 'sent', NULL)").run(collageId, cityId, userId);
    db.prepare('UPDATE collages SET sent_at = CURRENT_TIMESTAMP WHERE id = ?').run(collageId);
    return { sent: true, messageId: result.message_id ?? null };
  } catch (error) {
    const text = error instanceof Error ? error.message.slice(0, 500) : 'Telegram collage delivery failed';
    db.prepare("INSERT INTO collage_delivery_log(collage_id, city_id, user_id, status, error) VALUES (?, ?, ?, 'failed', ?)").run(collageId, cityId, userId, text);
    throw error;
  }
}

/** A per-collage SQLite lease prevents duplicate Telegram sends across API replicas. */
export async function sendCollage(cityId: string, userId: number, collageId: number, force = false) {
  const lock = acquireDatabaseJobLock(db, `collage-send:${cityId}:${collageId}`, 10 * 60 * 1000);
  if (!lock) return { sent: false, reason: 'already_sending' as const };
  try {
    return await sendCollageUnlocked(cityId, userId, collageId, force);
  } finally {
    releaseDatabaseJobLock(db, lock);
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

/** Create and deliver notifications immediately after an organizer changes task availability. */
export async function notifyOpenedHolidayTasksNow() {
  const created = createNotificationsForOpenHolidayTasks() + createNotificationsForOpenedOffers();
  const delivery = await deliverPendingNotifications();
  return { created, ...delivery };
}

export function startNotificationScheduler() {
  if (process.env.DISABLE_NOTIFICATION_SCHEDULER === '1') return;
  const intervalMs = Math.max(1_000, Number(process.env.NOTIFICATION_SCHEDULER_INTERVAL_MS ?? 5_000));
  const tick = async () => {
    try {
      createNotificationsForOpenHolidayTasks();
      createNotificationsForOpenedOffers();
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

// Use the root hostname for production Mini Apps; preserve temporary tunnel hosts.
function normalizeMiniAppOrigin(url: URL): URL {
  if (url.hostname === 'app.chokuda.su' || url.hostname === 'www.chokuda.su') {
    url.hostname = 'chokuda.su';
  }
  return url;
}

function makeMiniAppUrl(cityId: string, configuredUrl: string | null): string | undefined {
  const localUrl = existsSync(localTunnelUrlFile) ? readFileSync(localTunnelUrlFile, 'utf8').trim() : '';
  const appUrl = localUrl || configuredUrl || process.env.PUBLIC_APP_URL;
  if (!appUrl) return undefined;
  try {
    const url = normalizeMiniAppOrigin(new URL(appUrl));
    if (url.protocol !== 'https:') return undefined;
    url.pathname = `/${cityId}`;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    console.error(`Invalid Mini App URL configured for ${cityId}.`);
    return undefined;
  }
}

function makeLaunchButton(cityId: string, configuredUrl: string | null) {
  const appUrl = makeMiniAppUrl(cityId, configuredUrl);
  return appUrl
    ? Markup.inlineKeyboard([Markup.button.webApp('Открыть календарь', appUrl)])
    : undefined;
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
  const menuAppUrl = makeMiniAppUrl(cityId, city.mini_app_url);
  if (menuAppUrl) {
    bot.telegram.setChatMenuButton({
      menuButton: {
        type: 'web_app',
        text: 'Открыть календарь',
        web_app: { url: menuAppUrl },
      },
    }).catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Bot ${cityId} Mini App menu button setup failed: ${detail}`);
    });
  }
  const welcome = (firstName: string) => `${firstName || 'Друг'}, вы приглашены в мир грёз и исполнения новогодних желаний`;
  let krasnodarEmojiStickers: { emoji?: string; custom_emoji_id?: string }[] = [];
  let krasnodarEmojiLoad: Promise<void> | undefined;
  const loadKrasnodarEmojiStickers = () => {
    if (!krasnodarEmojiLoad) {
      const emojiPacks = ['WIHTLOVEBYL_by_TgEmodziBot', 'CHOKUDARND'];
      krasnodarEmojiLoad = (async () => {
        krasnodarEmojiStickers = [];
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          const timeoutPromise = new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Timed out loading Krasnodar premium emoji packs')), 8000);
            timeout.unref?.();
          });
          const loadPromise = Promise.allSettled(emojiPacks.map((setName) => bot.telegram.getStickerSet(setName)));
          const loadedPacks = await Promise.race([loadPromise, timeoutPromise]);
          for (const [index, result] of loadedPacks.entries()) {
            if (result.status === 'fulfilled') {
              krasnodarEmojiStickers.push(...result.value.stickers
                .filter((sticker) => sticker.custom_emoji_id)
                .map((sticker) => ({ emoji: sticker.emoji, custom_emoji_id: sticker.custom_emoji_id })));
            } else {
              console.error(`Krasnodar premium emoji pack ${emojiPacks[index]} failed to load.`, result.reason);
            }
          }
          if (!krasnodarEmojiStickers.length) throw new Error('Krasnodar premium emoji packs returned no custom emoji IDs');
        } finally {
          if (timeout) clearTimeout(timeout);
        }
      })().catch((error: unknown) => {
        krasnodarEmojiLoad = undefined;
        krasnodarEmojiStickers = [];
        throw error;
      });
    }
    return krasnodarEmojiLoad;
  };
  if (cityId === 'krasnodar') {
    void loadKrasnodarEmojiStickers().catch((error: unknown) => {
      console.error('Krasnodar premium emoji preload failed.', error);
    });
  }
  const krasnodarWelcome = () => {
    const normalizeEmoji = (value: string) => value.replace(/[\uFE0E\uFE0F]/g, '');
    const emoji = (symbol: string) => {
      const normalized = normalizeEmoji(symbol);
      const sticker = krasnodarEmojiStickers.find((item) => item.custom_emoji_id && item.emoji && normalizeEmoji(item.emoji) === normalized);
      return sticker?.custom_emoji_id ? `<tg-emoji emoji-id="${sticker.custom_emoji_id}">${symbol}</tg-emoji>` : '';
    };
    return [
      `<b>Добро пожаловать в новогодний адвент-календарь от ChoKuda</b>${emoji('🎄')}`,
      '',
      'Мы собрали для вас подарки от разных краснодарских проектов: ресторанов, кафе, спортивных студий, пространств для досуга, красоты и не только!',
      '',
      `Каждый день с <b>13 декабря по 7 января</b> вас ждут окошки с сюрпризами от наших партнёров: сертификаты, скидки, блюда, напитки, тренировки и другие поводы порадовать себя ${emoji('🎁')}`,
      '',
      `Как участвовать?${emoji('⬇️')}`,
      `<blockquote>${emoji('🟣')}Зарегистрируйтесь в адвент-календаре.\n${emoji('🟢')}Каждый день возвращайтесь в бот и открывайте новое окошко.\n${emoji('🟣')}Забирайте подарок и посещайте новые для себя места.</blockquote>`,
      '',
      `${emoji('💭')}Участие бесплатное${emoji('🗯️')}`,
      '',
      `<i>Пусть этот декабрь и начало нового года будут полны приятных открытий и сюрпризов</i>${emoji('🩷')}`,
      '',
      'Начинаем?✨',
    ].join('\n');
  };
  bot.start(async (ctx) => {
    db.prepare("INSERT OR IGNORE INTO city_analytics_events(city_id, event_type, telegram_id) VALUES (?, 'bot_start', ?)").run(cityId, String(ctx.from.id));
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
      const roleLabel = redeemed.role === 'organizer' ? 'организатора' : redeemed.role === 'staff' ? 'сотрудника заведения' : 'партнёра';
      const message = `Готово, ${redeemed.name}! Доступ ${roleLabel} в городе активирован. Откройте кабинет кнопкой ниже.`;
      return button ? ctx.reply(message, button) : ctx.reply(`${message}\n\nКалендарь скоро появится.`);
    }
    if (cityId === 'krasnodar') {
      try {
        await loadKrasnodarEmojiStickers();
      } catch (error) {
        console.error('Krasnodar premium emoji preload will retry on the next /start.', error);
      }
      const message = krasnodarWelcome();
      const extra = button ? { ...button, caption: message, parse_mode: 'HTML' as const } : { caption: message, parse_mode: 'HTML' as const };
      const welcomeImage = resolve(process.cwd(), 'assets/krasnodar-welcome.jpg');
      if (existsSync(welcomeImage)) {
        try {
          return await ctx.replyWithPhoto({ source: readFileSync(welcomeImage), filename: 'chokuda-new-year-advent.jpg' }, extra);
        } catch (error) {
          console.error('Krasnodar welcome photo delivery failed; sending text-only fallback.', error);
        }
      } else {
        console.error('Krasnodar welcome image is missing; sending text-only fallback.');
      }
      return ctx.reply(message, button ? { ...button, parse_mode: 'HTML' as const } : { parse_mode: 'HTML' as const });
    }
    if (cityId === 'rostov') {
      const emojiPacks = ['CHOKUDA_RND', 'newyear1_by_TgEmojiBot', 'teploevesennee_by_TgEmodziBot'];
      const stickers: { emoji?: string; custom_emoji_id?: string }[] = [];
      const newyearStickers: { emoji?: string; custom_emoji_id?: string }[] = [];
      const loaded = await Promise.allSettled(emojiPacks.map((setName) => bot.telegram.getStickerSet(setName)));
      for (const [index, result] of loaded.entries()) {
        if (result.status === 'fulfilled') {
          const packStickers = result.value.stickers
            .filter((sticker) => sticker.custom_emoji_id)
            .map((sticker) => ({ emoji: sticker.emoji, custom_emoji_id: sticker.custom_emoji_id }));
          stickers.push(...packStickers);
          if (emojiPacks[index] === 'newyear1_by_TgEmojiBot') newyearStickers.push(...packStickers);
        } else {
          console.error('Rostov premium emoji pack failed to load.', result.reason);
        }
      }
      const normalize = (value: string) => value.replace(/[\uFE0E\uFE0F]/g, '');
      const fallbackSticker = stickers.find((item) => item.custom_emoji_id);
      const newyearFallbackSticker = newyearStickers.find((item) => item.custom_emoji_id);
      const emoji = (symbol: string) => {
        const useNewyearPack = ['❤️', '🤩'].includes(normalize(symbol));
        const source = useNewyearPack ? newyearStickers : stickers;
        const sticker = source.find((item) => item.custom_emoji_id && item.emoji && normalize(item.emoji) === normalize(symbol))
          ?? (useNewyearPack ? newyearFallbackSticker : fallbackSticker);
        return sticker?.custom_emoji_id ? `<tg-emoji emoji-id="${sticker.custom_emoji_id}">${symbol}</tg-emoji>` : '';
      };
      if (!fallbackSticker) console.error('Rostov premium emoji packs contain no custom emoji; decorative emoji will be omitted.');
      if (!newyearFallbackSticker) console.error('Rostov newyear1 premium emoji pack contains no custom emoji for ❤️ and 🤩.');
      const message = [
        `${emoji('❤️')}<b>Добро пожаловать в новогодний адвент-календарь от CHOKUDA!</b>`,
        '',
        `<i>Мы с партнёрами приготовили для вас кое-что особенное!</i> ${emoji('✨')}`,
        '',
        `Каждый день <b>с 18 декабря по 6 января</b> будет открываться окошко с подарками от заведений, брендов и других проектов Ростова.`,
        '',
        `Как участвовать${emoji('⬇️')}`,
        `${emoji('🤩')}Зарегистрируйтесь в адвент-календаре.`,
        '',
        `${emoji('🤩')}Каждый день возвращайтесь в бот и открывайте новое окошко.`,
        '',
        `${emoji('🤩')}Забирайте промокоды и QR-коды, отправляйтесь в заведения и получайте подарки!`,
        '',
        `${emoji('🤩')}Участвуйте в розыгрышах и не пропускайте дополнительные активности календаря.`,
        '',
        `<i>Первое окошко ждёт вас. Начинаем?</i> ${emoji('🥶')}`,
      ].join('\n');
      const extra = button ? { ...button, caption: message, parse_mode: 'HTML' as const } : { caption: message, parse_mode: 'HTML' as const };
      const welcomeImage = resolve(process.cwd(), 'assets/rostov-welcome.jpg');
      if (existsSync(welcomeImage)) {
        try {
          return await ctx.replyWithPhoto({ source: readFileSync(welcomeImage), filename: 'chokuda-rostov-welcome.jpg' }, extra);
        } catch (error) {
          console.error('Rostov welcome photo delivery failed; sending text-only fallback.', error);
        }
      } else {
        console.error('Rostov welcome image is missing; sending text-only fallback.');
      }
      return ctx.reply(message, button ? { ...button, parse_mode: 'HTML' as const } : { parse_mode: 'HTML' as const });
    }
    return button ? ctx.reply(welcome(ctx.from.first_name), button) : ctx.reply(welcome(ctx.from.first_name));
  });
  bot.command('help', async (ctx) => {
    const emojiPacks = [
      { setName: 'newyear1_by_TgEmojiBot', symbol: '🤩' },
      { setName: 'CHOKUDA_RND', symbol: '⬇️' },
    ];
    const loaded = await Promise.allSettled(emojiPacks.map(({ setName }) => bot.telegram.getStickerSet(setName)));
    const normalize = (value: string) => value.replace(/[\uFE0E\uFE0F]/g, '');
    const premiumEmoji = new Map<string, string>();
    for (const [index, result] of loaded.entries()) {
      if (result.status !== 'fulfilled') {
        console.error(`Telegram /help premium emoji pack ${emojiPacks[index].setName} failed to load.`, result.reason);
        continue;
      }
      const sticker = result.value.stickers.find((item) =>
        item.custom_emoji_id && item.emoji && normalize(item.emoji) === normalize(emojiPacks[index].symbol));
      if (sticker?.custom_emoji_id) premiumEmoji.set(emojiPacks[index].symbol, sticker.custom_emoji_id);
      else console.error(`Telegram /help premium emoji ${emojiPacks[index].symbol} not found in ${emojiPacks[index].setName}.`);
    }
    const emoji = (symbol: string) => {
      const id = premiumEmoji.get(symbol);
      return id ? `<tg-emoji emoji-id="${id}">${symbol}</tg-emoji>` : symbol;
    };
    return ctx.reply([
      `${emoji('🤩')} Если у вас возникли проблемы с загрузкой окошка или оно совсем не открывается,`,
      `попробуйте добавить ссылку ниже в свой VPN-сервис ${emoji('⬇️')}`,
      '',
      'https://vpn.chokuda.su:2096/9pzaq7eon8no9ol9/99esv5rydc6ih6vg',
      '',
      'Не помогло? Напишите нам: @antbkka_dev',
    ].join('\n'), { parse_mode: 'HTML' });
  });
  bot.command('id', (ctx) => ctx.reply(`Ваш Telegram ID: ${ctx.from.id}. Для доступа партнёра попросите главного администратора прислать одноразовую ссылку-приглашение и откройте её через этот бот.`));

  // Private operational command: only the configured owner can receive server metrics.
  bot.command('server', (ctx) => {
    if (!SERVER_STATUS_RECIPIENT || String(ctx.from.id) !== SERVER_STATUS_RECIPIENT) return;
    return ctx.reply(makeLiveServerStatus());
  }); 
  bot.command('calendar', (ctx) => {
    const button = makeLaunchButton(cityId, city.mini_app_url);
    return button ? ctx.reply('Ваш городской календарь подарков ждёт вас.', button) : ctx.reply('Ссылка на календарь ещё не настроена.');
  });

  bot.command('mail', (ctx) => ctx.reply('Напишите новогоднее пожелание одним сообщением. Оно попадёт на модерацию организатора.'));
  // Rostov-only media broadcast. Messages are copied via Bot API copyMessages so
  // Telegram keeps album grouping, captions, formatting and custom-emoji entities.
  type RostovPostDraft = { messageIds: number[]; status: 'collecting' | 'ready' };
  const rostovPostDrafts = new Map<string, RostovPostDraft>();
  const isRostovPostAdmin = (telegramId: number) => {
    const raw = process.env.SUPER_ADMIN_TELEGRAM_IDS_ROSTOV ?? '';
    return raw.split(/[\s,;|]+/).some((value) => value.replace(/^['"]|['"]$/g, '') === String(telegramId));
  };

  if (cityId === 'rostov') {
    bot.command('post', async (ctx) => {
      if (!isRostovPostAdmin(ctx.from.id)) return;
      const key = String(ctx.from.id);
      if (rostovPostDrafts.has(key)) return ctx.reply('У вас уже есть черновик. Завершите его командой /post_done или отмените /post_cancel.');
      rostovPostDrafts.set(key, { messageIds: [], status: 'collecting' });
      return ctx.reply('Режим создания публикации включён. Отправьте сюда текст, фото, видео или стикеры. Альбомы можно отправлять целиком. Когда закончите, напишите /post_done.');
    });

    bot.command('post_done', async (ctx) => {
      if (!isRostovPostAdmin(ctx.from.id)) return;
      const draft = rostovPostDrafts.get(String(ctx.from.id));
      if (!draft || draft.status !== 'collecting') return ctx.reply('Нет активного черновика. Начните с /post.');
      if (!draft.messageIds.length) return ctx.reply('Черновик пуст. Отправьте материалы перед завершением.');
      draft.status = 'ready';
      return ctx.reply(`Материалы собраны: ${draft.messageIds.length} сообщ. Проверьте черновик в этом чате. Для рассылки всем участникам Ростова отправьте /post_confirm. Для отмены — /post_cancel.`);
    });

    bot.command('post_cancel', async (ctx) => {
      if (!isRostovPostAdmin(ctx.from.id)) return;
      const removed = rostovPostDrafts.delete(String(ctx.from.id));
      return ctx.reply(removed ? 'Черновик публикации отменён.' : 'Активного черновика нет.');
    });

    bot.command('post_preview', async (ctx) => {
      if (!isRostovPostAdmin(ctx.from.id)) return;
      const draft = rostovPostDrafts.get(String(ctx.from.id));
      if (!draft || !draft.messageIds.length) {
        return ctx.reply('Черновик пуст или не создан. Начните с /post и добавьте материалы.');
      }
      const messageIds = [...new Set(draft.messageIds)].sort((a, b) => a - b);
      try {
        await bot.telegram.copyMessages(String(ctx.chat.id), String(ctx.chat.id), messageIds);
        return ctx.reply('Предпросмотр выше. Это копии сообщений; исходный черновик не изменён и рассылка не запущена.');
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error('Rostov media broadcast preview failed.', detail);
        return ctx.reply('Не удалось показать предпросмотр. Попробуйте ещё раз или проверьте сообщения в черновике.');
      }
    });

    bot.command('post_confirm', async (ctx) => {
      if (!isRostovPostAdmin(ctx.from.id)) return;
      const key = String(ctx.from.id);
      const draft = rostovPostDrafts.get(key);
      if (!draft || draft.status !== 'ready') return ctx.reply('Сначала создайте публикацию и завершите сбор материалов командой /post_done.');
      const messageIds = [...new Set(draft.messageIds)].sort((a, b) => a - b);
      if (!messageIds.length) return ctx.reply('Черновик пуст.');
      if (messageIds.length > 100) return ctx.reply('В одной публикации можно отправить не более 100 сообщений. Отмените черновик и разделите материалы.');

      const recipients = db.prepare(`SELECT u.telegram_id FROM users u
        WHERE u.telegram_id LIKE 'rostov:%'
          AND NOT EXISTS (
            SELECT 1 FROM partners p
            WHERE p.city_id = 'rostov' AND p.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1)
              AND p.active = 1 AND COALESCE(p.status, 'active') = 'active'
          )
        ORDER BY u.id`).all() as { telegram_id: string }[];
      const targets = recipients.map((item) => item.telegram_id.split(':')[1]).filter((value) => /^\d+$/.test(value));
      if (!targets.length) return ctx.reply('В базе нет участников Ростова для рассылки.');
      await ctx.reply(`Начинаю рассылку публикации для ${targets.length} пользователей. Это может занять несколько минут.`);

      let sent = 0;
      let failed = 0;
      let blocked = 0;
      for (const chatId of targets) {
        try {
          await bot.telegram.copyMessages(chatId, String(ctx.chat.id), messageIds);
          sent++;
        } catch (error) {
          failed++;
          const detail = error && typeof error === 'object' ? error as { response?: { error_code?: number }; message?: string } : undefined;
          if (detail?.response?.error_code === 403 || /blocked|chat not found|deactivated/i.test(detail?.message ?? '')) blocked++;
          console.error('Rostov media broadcast delivery failed.', { errorCode: detail?.response?.error_code, message: detail?.message?.slice(0, 200) });
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      rostovPostDrafts.delete(key);
      return ctx.reply(`Рассылка завершена. Доставлено: ${sent}. Ошибок: ${failed} (из них недоступные чаты: ${blocked}).`);
    });

    bot.on('message', async (ctx, next) => {
      const draft = rostovPostDrafts.get(String(ctx.from.id));
      if (!isRostovPostAdmin(ctx.from.id) || !draft || draft.status !== 'collecting') return next();
      const message = ctx.message;
      if ('text' in message && message.text.startsWith('/')) return next();
      if (draft.messageIds.length >= 100) return ctx.reply('Лимит черновика — 100 сообщений. Завершите сбор командой /post_done.');
      draft.messageIds.push(message.message_id);
      return ctx.reply(`Добавлено. В черновике ${draft.messageIds.length} сообщ.`);
    });
  }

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


  bot.launch()
    .then(() => console.info(`Bot ${cityId} polling started successfully.`))
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Bot ${cityId} failed to start: ${detail}`);
    });
  bot.telegram.getMe()
    .then((info) => db.prepare('UPDATE cities SET bot_username = ? WHERE id = ?').run(info.username ?? null, cityId))
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Bot ${cityId} identity lookup failed: ${detail}`);
    });
}
