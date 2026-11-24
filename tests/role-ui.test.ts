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
  assert.match(appRoutes, /session\?\.partner\?\.role === 'organizer'\) return <Navigate to=\{\`\/\$\{city\}\/admin\`\} replace \/>/);
});

test('the non-functional admin Settings section is absent', () => {
  assert.doesNotMatch(adminPage, /section\s*===\s*['"]settings['"]/);
  assert.doesNotMatch(adminPage, /label:\s*['"]Настройки['"]/);
});

test('partner workspace no longer renders the bottom contact-us card', () => {
  assert.doesNotMatch(partnerPage, /contactUrl|Связаться с нами/);
});
