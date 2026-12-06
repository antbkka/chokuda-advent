import 'dotenv/config';
import { Telegraf } from 'telegraf';
import { db } from './db.js';
import { registerDeliveryBot, startCollageScheduler, stopCollageScheduler } from './bots.js';

if (process.env.DISABLE_COLLAGE_WORKER === '1') {
  console.info('[collage-worker] disabled by configuration');
  process.exit(0);
}

const cityBots = [
  { cityId: 'rostov', token: process.env.BOT_TOKEN_ROSTOV },
  { cityId: 'krasnodar', token: process.env.BOT_TOKEN_KRASNODAR },
];

for (const { cityId, token } of cityBots) {
  if (!token) {
    console.error(`[collage-worker] missing Telegram token for ${cityId}`);
    process.exitCode = 1;
    continue;
  }
  // This process sends documents only. Long polling remains in the primary API container.
  registerDeliveryBot(cityId, new Telegraf(token));
}

if (process.exitCode !== 1) {
  console.info('[collage-worker] starting scheduled collage generation and delivery');
  startCollageScheduler();
}

let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.info(`[collage-worker] stopping after signal ${signal}`);
  stopCollageScheduler();
  try { db.close(); } catch { /* the worker may already be closing */ }
  process.exit(0);
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
