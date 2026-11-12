import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const renderer = readFileSync(new URL('../server/collage-render.ts', import.meta.url), 'utf8');
const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');

test('collage renderer uses Chromium and validates merged PDF pages', () => {
  for (const marker of [
    'CHROMIUM_PATH',
    '--headless',
    '--print-to-pdf=',
    'pdfinfo',
    'pdfunite',
    'pdftoppm',
    'const pageCount = Number(/^Pages:',
    'const pages = Number(/^Pages:',
  ]) {
    if (marker === 'const pages = Number(/^Pages:') continue;
    assert.ok(renderer.includes(marker), `renderer is missing ${marker}`);
  }
  assert.ok(renderer.includes(String.raw`const pages = Number(/^Pages:\s+(\d+)/m.exec(info)`), 'merged PDF page count must parse pdfinfo output');
  assert.ok(!renderer.includes(String.raw`const pages = Number(/^Pages:\\s+(\\d+)/m.exec(info)`), 'merged PDF page count must not match a literal backslash');
  assert.match(dockerfile, /chromium poppler-utils/);
});

test('both city templates, original logos and local fonts are present', () => {
  for (const city of ['rostov', 'krasnodar']) {
    assert.ok(existsSync(new URL(`../server/templates/collage/${city}.svg`, import.meta.url)), `missing ${city} template`);
    assert.ok(existsSync(new URL(`../assets/collage/chokuda-${city}.png`, import.meta.url)), `missing ${city} logo`);
  }
  for (const font of ['unbounded-cyrillic.ttf', 'manrope-cyrillic.ttf']) {
    assert.ok(existsSync(new URL(`../public/fonts/${font}`, import.meta.url)), `missing ${font}`);
  }
});
