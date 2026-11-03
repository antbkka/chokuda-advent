import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boxDesigns, openingAnimations, safeBoxType, safeOpeningAnimation } from '../src/lib/advent-style.js';

const boxCss = readFileSync(new URL('../src/styles/boxes.css', import.meta.url), 'utf8');
const pageCss = readFileSync(new URL('../src/styles/pages.css', import.meta.url), 'utf8');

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
