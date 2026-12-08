import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const calendar = readFileSync(new URL('../src/pages/CalendarPage.tsx', import.meta.url), 'utf8');
const welcome = readFileSync(new URL('../src/components/WelcomeDialog.tsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles/pages.css', import.meta.url), 'utf8');

test('first-launch invitation is city-aware and appears after initial page loading', () => {
  assert.match(calendar, /chokuda:first-launch-welcome:v1:\$\{cityId\}:\$\{identity\}/);
  assert.match(calendar, /if \(busy \|\| preview\) return/);
  assert.match(calendar, /<WelcomeDialog cityId=\{cityId\} open=\{welcomeOpen\}/);
  assert.match(welcome, /rostov:/);
  assert.match(welcome, /krasnodar:/);
  assert.match(welcome, /Открыть календарь/);
});

test('first-launch invitation is remembered per city and account, with a guest fallback', () => {
  assert.match(calendar, /user-\$\{user\.id\}/);
  assert.match(calendar, /'guest'/);
  assert.match(calendar, /localStorage\.setItem\(storageKey, 'seen'\)/);
  assert.match(styles, /\.ui-dialog\.welcome-dialog/);
  assert.match(styles, /var\(--accent\)/);
});
