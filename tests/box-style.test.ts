import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boxDesigns, openingAnimations, safeBoxType, safeOpeningAnimation } from '../src/lib/advent-style.js';

const boxCss = readFileSync(new URL('../src/styles/boxes.css', import.meta.url), 'utf8');
const pageCss = readFileSync(new URL('../src/styles/pages.css', import.meta.url), 'utf8');
const brandCss = readFileSync(new URL('../src/styles/brand.css', import.meta.url), 'utf8');
const tokensCss = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
const dbSource = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');

test('every persisted box and animation ID has a visual implementation and safe fallbacks', () => {
  for (const item of boxDesigns) assert.ok(boxCss.includes(`.advent-box--${item.id}`), `missing box design: ${item.id}`);
  for (const item of openingAnimations) assert.ok(boxCss.includes(`.advent-box--opening.advent-box--${item.id}`), `missing animation: ${item.id}`);
  assert.ok(boxCss.includes('@keyframes box-lid-swing'));
  assert.ok(boxCss.includes('@keyframes cardboard-fold'));
  assert.ok(boxCss.includes('@keyframes lid-lift'));
  assert.ok(boxCss.includes('@keyframes box-glow'));
  assert.ok(boxCss.includes('prefers-reduced-motion'));
  assert.equal(safeBoxType('unknown'), 'classic');
  assert.equal(safeOpeningAnimation(undefined), 'gift_lid');
});

test('calendar uses a six-column desktop grid and a three-column mobile grid without extra layout libraries', () => {
  assert.match(pageCss, /\.day-grid\s*\{[^}]*grid-template-columns:\s*repeat\(6,/);
  assert.match(pageCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.day-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,/);
});

test('brand identity uses the required light/dark palette, local Cyrillic fonts and accessible style galleries', () => {
  assert.match(tokensCss, /--bg-primary:\s*#FFF8EE/);
  assert.match(tokensCss, /--accent:\s*#D6F34A/);
  assert.match(tokensCss, /--accent-pink:\s*#F2A0E5/);
  assert.match(tokensCss, /--bg-primary:\s*#171717/);
  assert.match(tokensCss, /--bg-secondary:\s*#242424/);
  assert.match(tokensCss, /font-family:\s*Manrope/);
  assert.match(tokensCss, /font-family:\s*Unbounded/);
  assert.match(brandCss, /box-style-gallery/);
  assert.match(brandCss, /animation-gallery/);
  assert.match(brandCss, /prefers-reduced-motion/);
  assert.match(dbSource, /'cardboard','contrast'\)/);
  for (const font of ['manrope-cyrillic.woff2', 'unbounded-cyrillic.woff2']) {
    assert.ok(readFileSync(new URL(`../public/fonts/${font}`, import.meta.url)).length > 1000, `missing local font: ${font}`);
  }
});

function contrastRatio(foreground: string, background: string) {
  const luminance = (hex: string) => {
    const channels = hex.match(/[\da-f]{2}/gi)!.map((part) => parseInt(part, 16) / 255).map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2);
    return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
  };
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + .05) / (darker + .05);
}

test('accent and dark-theme text pairs meet WCAG AA and use the dark-on-bright token', () => {
  const darkTheme = tokensCss.split(':root[data-theme="dark"] {')[1];
  const token = (source: string, name: string) => source.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
  const textOnAccent = token(tokensCss, '--text-on-accent')!;
  assert.equal(textOnAccent.toLowerCase(), '#171717');
  assert.ok(contrastRatio(textOnAccent, token(tokensCss, '--accent')!) >= 4.5);
  assert.ok(contrastRatio(textOnAccent, token(tokensCss, '--accent-pink')!) >= 4.5);
  assert.ok(contrastRatio(token(darkTheme, '--text-primary')!, token(darkTheme, '--bg-secondary')!) >= 4.5);
  assert.ok(contrastRatio(token(darkTheme, '--text-secondary')!, token(darkTheme, '--bg-elevated')!) >= 4.5);
  assert.match(brandCss, /\.ui-button--primary[^}]*color:\s*var\(--text-on-accent\)/);
  assert.match(brandCss, /\.ui-chip--accent[^}]*color:\s*var\(--text-on-accent\)/);
  assert.match(brandCss, /\.partner-hero \{[^}]*background:\s*var\(--bg-secondary\)/);
});


test('calendar hides partner names before opening and provides an accessible animated gift reveal', () => {
  const dayCard = readFileSync(new URL('../src/components/calendar/DayCard.tsx', import.meta.url), 'utf8');
  const calendar = readFileSync(new URL('../src/pages/CalendarPage.tsx', import.meta.url), 'utf8');
  assert.match(dayCard, /title && viewed/);
  assert.match(dayCard, /Окошко/);
  assert.match(calendar, /gift-reveal/);
  assert.match(boxCss, /\.gift-reveal__box/);
  assert.match(boxCss, /prefers-reduced-motion/);
});


test('mobile calendar titles keep complete words and load the final responsive layout overrides', () => {
  const entry = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  const adaptiveCss = readFileSync(new URL('../src/styles/adaptive-fixes.css', import.meta.url), 'utf8');
  assert.match(entry, /import '\.\/styles\/adaptive-fixes\.css';/);
  assert.match(adaptiveCss, /\.day-tile__title\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  assert.match(adaptiveCss, /\.day-tile__title\s*\{[^}]*overflow-wrap:\s*normal/);
  assert.match(adaptiveCss, /\.day-tile__title\s*\{[^}]*word-break:\s*normal/);
});
