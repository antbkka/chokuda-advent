import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTelegramWebApp, telegramInitData, waitForTelegramInitData } from '../src/lib/telegram.ts';

function installBridge(initData = '') {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const webApp: { initData: string } = { initData };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { Telegram: { WebApp: webApp }, setTimeout, clearTimeout },
  });
  return {
    webApp,
    restore() {
      if (original) Object.defineProperty(globalThis, 'window', original);
      else Reflect.deleteProperty(globalThis, 'window');
    },
  };
}

test('detects Telegram bridge before initData becomes available', () => {
  const bridge = installBridge();
  try {
    assert.equal(isTelegramWebApp(), true);
    assert.equal(telegramInitData(), '');
  } finally { bridge.restore(); }
});

test('waits for delayed Telegram initData', async () => {
  const bridge = installBridge();
  try {
    const pending = waitForTelegramInitData(500);
    setTimeout(() => { bridge.webApp.initData = 'signed-init-data'; }, 30);
    assert.equal(await pending, 'signed-init-data');
  } finally { bridge.restore(); }
});

test('returns immediately when Telegram bridge is absent', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  try { assert.equal(await waitForTelegramInitData(500), ''); }
  finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('detects Telegram launch context before the external bridge script loads', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '', hash: '#tgWebAppData=query_id%3D123%26hash%3Dsignature&tgWebAppVersion=8.0' },
      setTimeout,
      clearTimeout,
    },
  });
  try {
    assert.equal(isTelegramWebApp(), true);
    assert.equal(telegramInitData(), 'query_id=123&hash=signature');
    assert.equal(await waitForTelegramInitData(100), 'query_id=123&hash=signature');
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('does not classify a regular browser visit as Telegram', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { search: '', hash: '' } },
  });
  try { assert.equal(isTelegramWebApp(), false); }
  finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});


