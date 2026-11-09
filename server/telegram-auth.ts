import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

export type TelegramUser = { id: number; first_name: string; photo_url?: string };

export function verifyTelegramInitData(initData: string | undefined, token: string | undefined, now = Date.now()): TelegramUser | null {
  if (!initData || !token) return null;
  const params = new URLSearchParams(initData);
  if (params.getAll('hash').length !== 1) return null;
  const hash = params.get('hash');
  if (!hash || !/^[\da-f]{64}$/i.test(hash)) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`).join('\n');
  const actual = Buffer.from(hash, 'hex');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString).digest();
  const valid = actual.length === expected.length && timingSafeEqual(actual, expected);
  if (!valid) return null;

  const authDate = Number(params.get('auth_date'));
  const nowSeconds = now / 1000;
  if (!Number.isSafeInteger(authDate) || authDate <= 0 || nowSeconds - authDate > 60 * 60 * 24 || authDate > nowSeconds + 30) return null;
  try {
    const user = JSON.parse(params.get('user') ?? '') as TelegramUser;
    const validPhoto = user.photo_url === undefined || (typeof user.photo_url === 'string' && /^https?:\/\//i.test(user.photo_url));
    return Number.isSafeInteger(user.id) && user.id > 0 && typeof user.first_name === 'string' && validPhoto ? user : null;
  } catch {
    return null;
  }
}

export function validateTelegramInitData(req: Request): TelegramUser | null {
  const cityId = req.header('x-advent-city');
  const token = cityId === 'rostov' ? process.env.BOT_TOKEN_ROSTOV : cityId === 'krasnodar' ? process.env.BOT_TOKEN_KRASNODAR : undefined;
  return verifyTelegramInitData(req.header('x-telegram-init-data'), token);
}
