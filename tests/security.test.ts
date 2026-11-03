import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSuperAdminTelegramIds } from '../server/admin-config.js';
import { verifyTelegramInitData } from '../server/telegram-auth.js';
import { signedInitData } from './helpers/telegram.js';

const token = '123456:test-token-used-only-by-tests';
const now = Date.UTC(2026, 10, 3, 10, 0, 0);

test('admin ID parser accepts CSV, whitespace and quoted JSON-style lists without exposing invalid values', () => {
  const csv = parseSuperAdminTelegramIds('60001, 60002,60003');
  assert.deepEqual([...csv.ids], ['60001', '60002', '60003']);
  const legacy = parseSuperAdminTelegramIds('["60001"; 60002 60002; nope]');
  assert.deepEqual([...legacy.ids], ['60001', '60002']);
  assert.equal(legacy.duplicateCount, 1);
  assert.equal(legacy.invalidCount, 1);
  assert.equal(parseSuperAdminTelegramIds('60001 60002 60003 60004 60005').excessCount, 1);
  assert.deepEqual([...parseSuperAdminTelegramIds('60001|60002').ids], ['60001', '60002']);
  assert.equal(parseSuperAdminTelegramIds(undefined).ids.size, 0);
});

test('Telegram initData accepts valid signed payloads and rejects tampered, expired, future and malformed payloads', () => {
  const signed = signedInitData(60001, token, now);
  assert.equal(verifyTelegramInitData(signed, token, now)?.id, 60001);
  assert.equal(verifyTelegramInitData(signed, `${token}-wrong`, now), null);
  assert.equal(verifyTelegramInitData(signed.replace('Test+user', 'Changed'), token, now), null);
  assert.equal(verifyTelegramInitData(signedInitData(60001, token, now - 25 * 60 * 60 * 1000), token, now), null);
  assert.equal(verifyTelegramInitData(signedInitData(60001, token, now + 60_000), token, now), null);
  assert.equal(verifyTelegramInitData(`${signed}&hash=${'0'.repeat(64)}`, token, now), null);
});
