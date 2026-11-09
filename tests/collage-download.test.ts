import assert from 'node:assert/strict';
import test from 'node:test';
import { createCollageDownloadToken, verifyCollageDownloadToken } from '../server/collage-download.js';

const secret = 'test-collage-download-secret';
const claims = {
  version: 1 as const,
  collageId: 42,
  cityId: 'rostov',
  purpose: 'admin' as const,
  principalId: 7,
  expiresAt: 2_000_000_000,
};

test('collage download token is valid only for the expected collage and purpose', () => {
  const token = createCollageDownloadToken(claims, secret);
  assert.deepEqual(verifyCollageDownloadToken(token, secret, { collageId: 42, purpose: 'admin' }, 1_900_000_000), claims);
  assert.equal(verifyCollageDownloadToken(token, secret, { collageId: 43, purpose: 'admin' }, 1_900_000_000), null);
  assert.equal(verifyCollageDownloadToken(token, secret, { collageId: 42, purpose: 'participant' }, 1_900_000_000), null);
});

test('collage download token expires and cannot be altered or signed with another secret', () => {
  const token = createCollageDownloadToken(claims, secret);
  assert.equal(verifyCollageDownloadToken(token, secret, { collageId: 42, purpose: 'admin' }, 2_000_000_000), null);
  assert.equal(verifyCollageDownloadToken(`${token}x`, secret, { collageId: 42, purpose: 'admin' }, 1_900_000_000), null);
  assert.equal(verifyCollageDownloadToken(token, 'different-secret', { collageId: 42, purpose: 'admin' }, 1_900_000_000), null);
});
