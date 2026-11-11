import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const admin = readFileSync(new URL('../src/pages/AdminPage.tsx', import.meta.url), 'utf8');
const components = readFileSync(new URL('../src/styles/components.css', import.meta.url), 'utf8');
const boxes = readFileSync(new URL('../src/styles/boxes.css', import.meta.url), 'utf8');

test('admin offer selectors use functional state updates and partner search', () => {
  assert.ok(admin.includes('setForm((current) => ({ ...current, boxType: item.id }))'));
  assert.ok(admin.includes('setForm((current) => ({ ...current, animationType: item.id }))'));
  assert.ok(admin.includes('Поиск партнёра по названию'));
});

test('Telegram admin exports use the server download endpoint instead of Blob downloads', () => {
  assert.ok(admin.includes("'/api/partner/export'"));
  assert.ok(admin.includes('downloadFileFromMiniApp(new URL(result.url, window.location.origin).toString()'));
  assert.ok(!admin.includes('downloadBlobFromMiniApp'));
});

test('task modal has bounded mobile layout and spare-wish modal has no redundant cancel action', () => {
  assert.ok(admin.includes('className="holiday-task-dialog"'));
  assert.ok(admin.includes('editorial-wish-actions'));
  assert.ok(!admin.includes('editorial-wish-actions"><Button variant="secondary"'));
  assert.ok(components.includes('.ui-dialog.holiday-task-dialog'));
});

test('cardboard box has a visible paper texture', () => {
  assert.ok(boxes.includes('.advent-box--cardboard .advent-box__body'));
  assert.ok(boxes.includes('repeating-linear-gradient(7deg'));
});
