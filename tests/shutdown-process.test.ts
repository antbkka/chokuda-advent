import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';

const childScript = join(process.cwd(), 'tests', 'helpers', 'shutdown-child.ts');

async function runSignal(signal: NodeJS.Signals) {
  const directory = mkdtempSync(join(tmpdir(), 'chokuda-shutdown-'));
  const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', childScript], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', DATABASE_PATH: join(directory, 'shutdown.sqlite'), API_PORT: '0', DISABLE_TELEGRAM_BOTS: '1', BOT_TOKEN_ROSTOV: '', BOT_TOKEN_KRASNODAR: '', SUPER_ADMIN_TELEGRAM_IDS_ROSTOV: '', SUPER_ADMIN_TELEGRAM_IDS_KRASNODAR: '', SHUTDOWN_TIMEOUT_MS: '3000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += String(chunk); });
  child.stderr.on('data', (chunk) => { output += String(chunk); });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`child readiness timeout\n${output}`)), 10000);
      const onData = () => { if (output.includes('SHUTDOWN_TEST_READY')) { clearTimeout(timer); resolve(); } };
      child.stdout.on('data', onData);
      child.once('error', reject);
    });
    child.kill(signal);
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`child shutdown timeout\n${output}`)); }, 10000);
      child.once('error', reject);
      child.once('exit', (code, exitSignal) => { clearTimeout(timer); resolve({ code, signal: exitSignal }); });
    });
    assert.equal(result.code, 0, `${signal} output:\n${output}`);
    assert.match(output, /Shutdown started/);
    assert.match(output, /HTTP server stopped/);
    assert.match(output, /Telegram bots stopped/);
    assert.match(output, /SQLite database closed/);
    assert.match(output, /Shutdown finished/);
  } finally {
    if (!child.killed) child.kill('SIGKILL');
    rmSync(directory, { recursive: true, force: true });
  }
}

test('SIGTERM performs an isolated graceful shutdown', async () => { await runSignal('SIGTERM'); });
test('SIGINT performs an isolated graceful shutdown', async () => { await runSignal('SIGINT'); });
