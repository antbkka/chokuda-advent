import { createServer } from 'node:net';
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const port = Number(process.env.API_PORT ?? 3001);
const healthUrl = `http://127.0.0.1:${port}/api/health`;
try {
  const response = await fetch(healthUrl, { signal: AbortSignal.timeout(700) });
  const health = await response.json();
  if (response.ok && health.service === 'tg-mini-app-advent-api') {
    console.info(`API already running on ${healthUrl}; reusing it.`);
    process.exit(0);
  }
  console.error(`Port ${port} is occupied by a different service. Stop that service or set API_PORT in .env.`);
  process.exit(1);
} catch (error) {
  if (error?.name !== 'AbortError' && error?.name !== 'TimeoutError' && error?.cause?.code !== 'ECONNREFUSED') {
    console.warn('Could not probe the existing API; starting a new API process.');
  }
}

const portAvailable = await new Promise((resolveAvailable) => {
  const probe = createServer();
  probe.once('error', () => resolveAvailable(false));
  probe.listen(port, '127.0.0.1', () => probe.close(() => resolveAvailable(true)));
});
if (!portAvailable) {
  console.error(`Port ${port} is occupied but did not identify as this API. Stop that service or set API_PORT in .env.`);
  process.exit(1);
}
const child = spawn(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), 'watch', 'server/index.ts'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
  },
});
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  if (!stopping) { stopping = true; child.kill(signal); }
});
child.on('error', (error) => { console.error('Could not start the API process:', error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { if (!stopping) process.exitCode = code ?? (signal ? 1 : 0); });
