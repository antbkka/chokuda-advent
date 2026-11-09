import { createHmac, timingSafeEqual } from 'node:crypto';

export type CollageDownloadPurpose = 'admin' | 'participant';

export type CollageDownloadClaims = {
  version: 1;
  collageId: number;
  cityId: string;
  purpose: CollageDownloadPurpose;
  principalId: number;
  expiresAt: number;
};

export function createCollageDownloadToken(
  claims: CollageDownloadClaims,
  secret: string,
): string {
  if (!secret) throw new Error('COLLAGE_DOWNLOAD_SECRET is not configured.');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyCollageDownloadToken(
  token: string,
  secret: string,
  expected: { collageId: number; purpose: CollageDownloadPurpose },
  now = Math.floor(Date.now() / 1000),
): CollageDownloadClaims | null {
  if (!secret || token.length > 2048) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;

  const actualSignature = Buffer.from(signature, 'base64url');
  const expectedSignature = createHmac('sha256', secret).update(payload).digest();
  if (actualSignature.length !== expectedSignature.length || !timingSafeEqual(actualSignature, expectedSignature)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<CollageDownloadClaims>;
    if (claims.version !== 1
      || !Number.isSafeInteger(claims.collageId)
      || claims.collageId !== expected.collageId
      || typeof claims.cityId !== 'string'
      || !/^(rostov|krasnodar)$/.test(claims.cityId)
      || claims.purpose !== expected.purpose
      || !Number.isSafeInteger(claims.principalId)
      || (claims.principalId ?? 0) < 1
      || !Number.isSafeInteger(claims.expiresAt)
      || (claims.expiresAt ?? 0) <= now) return null;
    return claims as CollageDownloadClaims;
  } catch {
    return null;
  }
}
