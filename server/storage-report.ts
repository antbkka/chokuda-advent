import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { sendStorageReport } from './bots.js';

const REPORT_PATH = '/app/storage-report.json';
const MARKER_PATH = '/app/data/storage-report-sent.json';
const TIME_ZONE = 'Europe/Moscow';
const RECIPIENT = process.env.STORAGE_REPORT_TELEGRAM_ID?.trim() ?? '';

type Report = {
  generatedAt: string;
  disk: { total: number; used: number; free: number };
  backups: number;
  appData: {
    photos: number;
    uploads: number;
    exports: number;
    database: number;
  };
  docker: {
    images: string;
    containers: string;
    volumes: string;
    buildCache: string;
  };
};

let timer: NodeJS.Timeout | undefined;
let sending = false;

function moscowNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());

  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return 'н/д';
  if (value === 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

function makeReport(data: Report): string {
  const diskPercent = data.disk.total > 0
    ? (data.disk.used / data.disk.total * 100).toFixed(1)
    : 'н/д';

  return [
    '📊 Еженедельный отчёт по хранилищу',
    `Сформирован: ${new Date(data.generatedAt).toLocaleString('ru-RU', { timeZone: TIME_ZONE })} (МСК)`,
    '',
    '💾 Диск сервера',
    `Занято: ${formatBytes(data.disk.used)} из ${formatBytes(data.disk.total)} (${diskPercent}%)`,
    `Свободно: ${formatBytes(data.disk.free)}`,
    '',
    '📁 Данные приложения',
    `Фотографии: ${formatBytes(data.appData.photos)}`,
    `Загрузки: ${formatBytes(data.appData.uploads)}`,
    `Экспорты: ${formatBytes(data.appData.exports)}`,
    `База SQLite: ${formatBytes(data.appData.database)}`,
    `Резервные копии: ${formatBytes(data.backups)}`,
    '',
    '🐳 Docker',
    `Образы: ${data.docker.images}`,
    `Контейнеры: ${data.docker.containers}`,
    `Тома: ${data.docker.volumes}`,
    `Build Cache: ${data.docker.buildCache}`,
  ].join('\n');
}

function sundayKey(parts: Record<string, string>): string {
  return `${parts.year}-${parts.month}-${parts.day}`;
}

async function checkAndSend() {
  if (sending || !RECIPIENT || !/^\d+$/.test(RECIPIENT)) return;

  const now = moscowNow();
  if (now.weekday !== 'Sun' || Number(now.hour) < 10) return;

  const key = sundayKey(now);
  try {
    if (existsSync(MARKER_PATH)) {
      const marker = JSON.parse(readFileSync(MARKER_PATH, 'utf8')) as { sentSunday?: string };
      if (marker.sentSunday === key) return;
    }

    if (!existsSync(REPORT_PATH)) {
      console.warn('[storage-report] Report file is missing');
      return;
    }

    const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
    const generated = new Date(report.generatedAt);
    if (!Number.isFinite(generated.getTime())) {
      console.warn('[storage-report] Invalid report timestamp');
      return;
    }

    const reportDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(generated);

    if (reportDate !== key) {
      console.warn('[storage-report] Report is not from today; waiting for fresh data');
      return;
    }

    sending = true;
    await sendStorageReport(RECIPIENT, makeReport(report));

    const temporary = `${MARKER_PATH}.tmp`;
    writeFileSync(temporary, JSON.stringify({ sentSunday: key }), 'utf8');
    renameSync(temporary, MARKER_PATH);
    console.info(`[storage-report] Weekly report sent to configured recipient for ${key}`);
  } catch (error) {
    console.error('[storage-report] Failed to send weekly report', error);
  } finally {
    sending = false;
  }
}

export function startStorageReportScheduler() {
  if (timer || process.env.NODE_ENV === 'test' || process.env.DISABLE_TELEGRAM_BOTS === '1') return;
  if (!RECIPIENT || !/^\d+$/.test(RECIPIENT)) {
    console.warn('[storage-report] STORAGE_REPORT_TELEGRAM_ID is missing or invalid; scheduler disabled');
    return;
  }

  void checkAndSend();
  timer = setInterval(() => void checkAndSend(), 60_000);
  console.info('[storage-report] Weekly scheduler started (Sunday, 10:00 Europe/Moscow)');
}

export function stopStorageReportScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
