import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, api } from '../src/lib/api.ts';

function browser(timeoutMs: number) {
  const oldFetch = globalThis.fetch;
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: (callback: () => void) => globalThis.setTimeout(callback, timeoutMs) as unknown as number, clearTimeout: (id: number) => globalThis.clearTimeout(id), location: { origin: 'https://chokuda.su' } } });
  return { setFetch(value: typeof fetch) { globalThis.fetch = value; }, restore() { globalThis.fetch = oldFetch; if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window'); } };
}

test('API timeout remains active while the response body is being streamed', async () => {
  const mocks = browser(10);
  mocks.setFetch((async (_input: RequestInfo | URL, init?: RequestInit) => ({
    ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }),
    text: () => new Promise<string>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })),
  }) as Response) as typeof fetch);
  try { await assert.rejects(api('/api/calendar/rostov', 'rostov'), (error: unknown) => error instanceof ApiError && error.status === 0); }
  finally { mocks.restore(); }
});

test('API clears its timeout after the complete response body is read', async () => {
  const mocks = browser(100);
  mocks.setFetch((async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify({ authenticated: true }) }) as Response) as typeof fetch);
  try { assert.deepEqual(await api('/api/auth/session', 'rostov'), { authenticated: true }); }
  finally { mocks.restore(); }
});
