import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, api } from '../src/lib/api.ts';

function installBrowserMocks(timeoutMs: number) {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      setTimeout: (callback: () => void) => globalThis.setTimeout(callback, timeoutMs) as unknown as number,
      clearTimeout: (id: number) => globalThis.clearTimeout(id),
      location: { origin: 'https://app.chokuda.su' },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true },
  });

  return {
    setFetch(fetcher: typeof fetch) { globalThis.fetch = fetcher; },
    restore() {
      globalThis.fetch = originalFetch;
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
      else Reflect.deleteProperty(globalThis, 'navigator');
    },
  };
}

test('API timeout remains active while the response body is being streamed', async () => {
  const mocks = installBrowserMocks(10);
  mocks.setFetch((async (_input: RequestInfo | URL, init?: RequestInit) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: () => new Promise<string>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      }, { once: true });
    }),
  }) as Response) as typeof fetch);

  try {
    await assert.rejects(
      api('/api/calendar/rostov', 'rostov'),
      (error: unknown) => error instanceof ApiError
        && error.status === 0
        && error.message.includes('долго не отвечает'),
    );
  } finally {
    mocks.restore();
  }
});

test('API clears its timeout after the complete response body is read', async () => {
  const mocks = installBrowserMocks(100);
  mocks.setFetch((async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify({ authenticated: true }),
  }) as Response) as typeof fetch);

  try {
    assert.deepEqual(await api('/api/auth/session', 'rostov'), { authenticated: true });
  } finally {
    mocks.restore();
  }
});
