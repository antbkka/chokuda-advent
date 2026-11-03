import { createHmac } from 'node:crypto';

export function signedInitData(userId: number, token: string, now = Date.now(), firstName = 'Test user') {
  const params = new URLSearchParams({ auth_date: String(Math.floor(now / 1000)), query_id: `test-${userId}`, user: JSON.stringify({ id: userId, first_name: firstName }) });
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}
