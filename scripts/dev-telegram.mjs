import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const root = process.cwd();
const configuredApiPort = Number(process.env.API_PORT || 3001);
const tunnelFile = resolve('data/telegram-public-url.txt');
const children = [];
let tunnelUrl = '';
let stopping = false;

function portAvailable(port) {
  return new Promise((resolveAvailable) => {
    const probe = createServer();
    probe.once('error', () => resolveAvailable(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolveAvailable(true)));
  });
}

async function apiAt(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) });
    const data = await response.json();
    return response.ok && data.service === 'tg-mini-app-advent-api';
  } catch { return false; }
}

async function viteAt(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(700) });
    const html = await response.text();
    return response.ok && html.includes('/@vite/client');
  } catch { return false; }
}

async function findApi() {
  for (let offset = 0; offset < 10; offset += 1) {
    const port = configuredApiPort + offset;
    if (await apiAt(port)) return { port, reuse: true };
  }
  for (let offset = 0; offset < 10; offset += 1) {
    const port = configuredApiPort + offset;
    if (await portAvailable(port)) return { port, reuse: false };
  }
  throw new Error('Не удалось найти свободный порт для API (проверены 10 портов от API_PORT).');
}

function start(command, args, env = process.env) {
  const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', windowsHide: true });
  children.push(child);
  child.once('error', (error) => console.error(`Не удалось запустить ${command}: ${error.message}`));
  return child;
}

async function waitFor(check, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 350));
  }
  throw new Error(`Не дождался запуска ${label}.`);
}

async function getCloudflared() {
  const localBinary = resolve('.tools/cloudflared.exe');
  if (existsSync(localBinary)) return localBinary;
  const systemBinary = spawnSync('where.exe', ['cloudflared'], { encoding: 'utf8', windowsHide: true });
  if (systemBinary.status === 0 && systemBinary.stdout.trim()) return systemBinary.stdout.trim().split(/\r?\n/)[0];
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Автоматическая установка туннеля настроена для Windows x64. Установите cloudflared из официальной инструкции Cloudflare и добавьте его в PATH.');
  }
  console.log('Скачиваю официальный cloudflared для Windows x64…');
  mkdirSync(dirname(localBinary), { recursive: true });
  const temporaryFile = `${localBinary}.download`;
  const response = await fetch('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe');
  if (!response.ok || !response.body) throw new Error(`Не удалось скачать cloudflared (HTTP ${response.status}).`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(temporaryFile));
  const header = readFileSync(temporaryFile).subarray(0, 2).toString('ascii');
  if (header !== 'MZ') { rmSync(temporaryFile, { force: true }); throw new Error('Загруженный файл cloudflared не является Windows-приложением.'); }
  rmSync(localBinary, { force: true });
  const file = await import('node:fs/promises');
  await file.rename(temporaryFile, localBinary);
  return localBinary;
}

async function getTunnelUrl(binary, webPort) {
  return new Promise((resolveUrl, rejectUrl) => {
    const child = spawn(binary, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${webPort}`], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let output = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) { settled = true; rejectUrl(new Error('Cloudflare не выдал HTTPS-адрес за 60 секунд.')); }
    }, 60000);
    const onChunk = (chunk) => {
      const text = chunk.toString();
      process.stdout.write(`[tunnel] ${text}`);
      output = (output + text).slice(-12000);
      const match = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && !settled) { settled = true; clearTimeout(timeout); resolveUrl(match[0]); }
    };
    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.once('error', (error) => { if (!settled) { settled = true; clearTimeout(timeout); rejectUrl(error); } });
    child.once('exit', (code) => { if (!settled) { settled = true; clearTimeout(timeout); rejectUrl(new Error(`cloudflared завершился с кодом ${code ?? 'unknown'}.`)); } });
  });
}

async function cleanup() {
  if (stopping) return;
  stopping = true;
  if (tunnelUrl && existsSync(tunnelFile) && readFileSync(tunnelFile, 'utf8').trim() === tunnelUrl) rmSync(tunnelFile, { force: true });
  for (const child of children) if (child.exitCode === null && !child.killed) child.kill();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void cleanup().finally(() => process.exit(0)); });
process.on('beforeExit', () => { void cleanup(); });
rmSync(tunnelFile, { force: true });

try {
  if (!process.env.BOT_TOKEN_ROSTOV && !process.env.BOT_TOKEN_KRASNODAR) throw new Error('В .env не задан ни один Telegram BOT_TOKEN.');
  if (!process.env.BOT_TOKEN_KRASNODAR) {
    console.warn('Предупреждение: BOT_TOKEN_KRASNODAR не задан. Краснодарский бот временно отключён; будет запущен только Ростов.');
  }
  const api = await findApi();
  const configuredVite = api.port === configuredApiPort;
  let webPort = 5173;
  let reuseVite = false;
  if (configuredVite) {
    for (let port = 5173; port < 5190; port += 1) if (await viteAt(port)) { webPort = port; reuseVite = true; break; }
  }
  if (!reuseVite) {
    for (let port = 5173; port < 5190; port += 1) if (await portAvailable(port)) { webPort = port; break; }
    if (!(await portAvailable(webPort))) throw new Error('Не удалось найти свободный порт Vite от 5173 до 5189.');
  }

  if (!reuseVite) {
    const viteEnv = { ...process.env, API_PORT: String(api.port) };
    start(process.execPath, [resolve('node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], viteEnv);
    console.log(`Запускаю Mini App локально: http://127.0.0.1:${webPort}`);
    await waitFor(() => viteAt(webPort), 'Vite');
  }
  if (!api.reuse) {
    const apiEnv = { ...process.env, API_PORT: String(api.port), NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' ') };
    start(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), 'watch', 'server/index.ts'], apiEnv);
    console.log(`Запускаю API локально на порту ${api.port}…`);
    await waitFor(() => apiAt(api.port), 'API');
  }

  const cloudflared = await getCloudflared();
  tunnelUrl = await getTunnelUrl(cloudflared, webPort);
  mkdirSync(dirname(tunnelFile), { recursive: true });
  (await import('node:fs/promises')).writeFile(tunnelFile, tunnelUrl, 'utf8');
  console.log('\nTelegram Mini App доступен через временный HTTPS-адрес:');
  console.log(`Ростов: ${tunnelUrl}/rostov`);
  if (process.env.BOT_TOKEN_KRASNODAR) console.log(`Краснодар: ${tunnelUrl}/krasnodar`);
  else console.log('Краснодар: временно отключён — BOT_TOKEN_KRASNODAR не задан.');
  console.log('Теперь отправьте /start своему городскому боту и нажмите «Открыть календарь».');
  console.log('Оставьте это окно открытым. Остановка Ctrl+C завершит туннель и адрес перестанет работать.');
  await new Promise((resolveWait) => {
    for (const child of children) child.once('exit', () => resolveWait());
    process.once('SIGINT', resolveWait);
    process.once('SIGTERM', resolveWait);
  });
  await cleanup();
} catch (error) {
  console.error(`\nОшибка локального Telegram-запуска: ${error instanceof Error ? error.message : String(error)}`);
  await cleanup();
  process.exitCode = 1;
}
