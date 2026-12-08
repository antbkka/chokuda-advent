import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const baseUrl = (process.env.API_BASE_URL ?? '').replace(/\/$/, '');
const city = process.env.LOAD_TEST_CITY ?? 'rostov';
const token = city === 'rostov' ? process.env.BOT_TOKEN_ROSTOV : process.env.BOT_TOKEN_KRASNODAR;
const users = Math.max(1, Number(process.env.LOAD_TEST_USERS ?? 10_000));
const requests = Math.max(1, Number(process.env.LOAD_TEST_REQUESTS ?? users));
const concurrency = Math.max(1, Math.min(requests, Number(process.env.LOAD_TEST_CONCURRENCY ?? 800)));

if (!baseUrl || !token || !['rostov', 'krasnodar'].includes(city)) {
  console.error('Set API_BASE_URL, LOAD_TEST_CITY and the matching BOT_TOKEN_* in the environment or .env file.');
  process.exit(1);
}

function initData(userId) {
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('query_id', `loadtest-${userId}`);
  params.set('user', JSON.stringify({ id: userId, first_name: 'CHOKUDA Load Test' }));
  const data = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
  return params.toString();
}

const latencies = [];
const failures = [];
let next = 0;
let completed = 0;
const started = performance.now();

async function worker() {
  while (true) {
    const index = next++;
    if (index >= requests) return;
    const userId = 7_000_000_000_000 + (index % users);
    const requestStarted = performance.now();
    try {
      const response = await fetch(`${baseUrl}/api/calendar/${city}`, {
        headers: {
          'X-Advent-City': city,
          'X-Telegram-Init-Data': initData(userId),
          'Accept': 'application/json',
        },
        signal: AbortSignal.timeout(30_000),
      });
      const body = response.ok ? await response.json() : null;
      const elapsed = performance.now() - requestStarted;
      latencies.push(elapsed);
      if (!response.ok) failures.push({ status: response.status, error: body?.error ?? 'HTTP_ERROR' });
      else if (!Number.isInteger(body?.doors) || body.doors < 1 || body.doors > 31) failures.push({ status: response.status, error: `INVALID_DOOR_COUNT:${body?.doors}` });
    } catch (error) {
      failures.push({ status: 0, error: error instanceof Error ? error.message : String(error) });
    }
    completed++;
    if (completed % 500 === 0 || completed === requests) {
      process.stdout.write(`\rCompleted ${completed}/${requests}`);
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));
const durationMs = performance.now() - started;
latencies.sort((a, b) => a - b);
const percentile = (p) => latencies.length ? Math.round(latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * p) - 1)] * 10) / 10 : null;
const summary = {
  city,
  syntheticUsers: users,
  requests,
  concurrency,
  durationSeconds: Math.round(durationMs / 100) / 10,
  requestsPerSecond: Math.round(requests / (durationMs / 1000) * 10) / 10,
  successful: requests - failures.length,
  failed: failures.length,
  latencyMs: { p50: percentile(0.50), p95: percentile(0.95), p99: percentile(0.99), max: latencies.length ? Math.round(latencies.at(-1) * 10) / 10 : null },
  failureSamples: failures.slice(0, 10),
};
console.log('\n' + JSON.stringify(summary, null, 2));
if (failures.length) process.exitCode = 1;
