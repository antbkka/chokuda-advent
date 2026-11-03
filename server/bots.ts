import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Telegraf, Markup } from 'telegraf';
import { db } from './db.js';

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
  const city = db.prepare('SELECT name, mini_app_url FROM cities WHERE id = ?').get(cityId) as { name: string; mini_app_url: string | null };
  const welcome = `Добро пожаловать в новогодний адвент ${city.name}!\n\nОткрывайте окошки, забирайте предложения городских партнёров и показывайте персональный QR-код при посещении. Каждый код действует один раз.`;
  bot.start((ctx) => {
    const button = makeLaunchButton(cityId, city.mini_app_url);
    return button ? ctx.reply(welcome, button) : ctx.reply(`${welcome}\n\nКалендарь скоро появится.`);
  });
  bot.command('id', (ctx) => ctx.reply(`Ваш Telegram ID: ${ctx.from.id}\nПередайте его организатору, чтобы получить доступ к кабинету партнёра или администратора.`));
  bot.command('calendar', (ctx) => {
    const button = makeLaunchButton(cityId, city.mini_app_url);
    return button ? ctx.reply('Ваш городской календарь подарков ждёт вас.', button) : ctx.reply('Ссылка на календарь ещё не настроена.');
  });
  bot.launch().catch(() => console.error(`Bot ${cityId} failed to start. Check the bot configuration and network connection.`));
  bot.telegram.getMe().then((info) => db.prepare('UPDATE cities SET bot_username = ? WHERE id = ?').run(info.username ?? null, cityId)).catch(() => undefined);
  console.info(`Bot ${cityId} ready`);
}
