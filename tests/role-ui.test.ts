import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const appShell = readFileSync(new URL('../src/components/AppShell.tsx', import.meta.url), 'utf8');
const appRoutes = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const adminPage = readFileSync(new URL('../src/pages/AdminPage.tsx', import.meta.url), 'utf8');
const partnerPage = readFileSync(new URL('../src/pages/PartnerPage.tsx', import.meta.url), 'utf8');

test('organizer navigation is role-scoped and participants and partners keep their own bottom tabs', () => {
  assert.ok(appShell.includes('if (isOrganizer) return null;'));
  assert.ok(appShell.includes("(item.label === t('admin') && user?.role === 'organizer')"));
  assert.match(appShell, /isPartner\s*\?\s*\[\{\s*path:[^\]]+label:\s*'Кабинет'/s);
  assert.match(appShell, /label:\s*t\('profile'\)/);
  assert.ok(appRoutes.includes("if (session?.partner?.role === 'organizer')"));
  assert.ok(appRoutes.includes('/admin'));
});

test('the non-functional admin Settings section is absent', () => {
  assert.doesNotMatch(adminPage, /section\s*===\s*['"]settings['"]/);
  assert.doesNotMatch(adminPage, /label:\s*['"]Настройки['"]/);
});

test('partner workspace no longer renders the bottom contact-us card', () => {
  assert.doesNotMatch(partnerPage, /contactUrl|Связаться с нами/);
});

test('calendar renders while Telegram session resolves to parallelize initial data requests', () => {
  const calendarPage = readFileSync(new URL('../src/pages/CalendarPage.tsx', import.meta.url), 'utf8');
  assert.match(appRoutes, /return <CalendarPage cityId=\{city\} \/>;/);
  assert.doesNotMatch(calendarPage, /api<UserSession>\('\/api\/auth\/session'/);
  assert.match(calendarPage, /api<CalendarPayload>\(\`\/api\/calendar\/\$\{cityId\}\`, cityId\)/);
});

test('non-critical notifications do not compete with the initial calendar load', () => {
  const notificationCenter = readFileSync(new URL('../src/components/NotificationCenter.tsx', import.meta.url), 'utf8');
  assert.match(notificationCenter, /setTimeout\(\(\) => void poll\(\), 5_000\)/);
});

test('Telegram bridge script loads asynchronously and does not block the app module', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /telegram-web-app\\.js\\?64" async/);
  assert.doesNotMatch(html, /telegram-web-app\\.js\\?64" defer/);
});
