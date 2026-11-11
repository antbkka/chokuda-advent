import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const renderer = readFileSync(new URL('../server/collage-render.ts', import.meta.url), 'utf8');
const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');

test('collage renderer uses Chromium and validates merged PDF pages', () => {
  assert.ok(renderer.includes('CHROMIUM_PATH'));
  assert.ok(renderer.includes('--headless'));
  assert.ok(renderer.includes('--print-to-pdf='));
  assert.ok(renderer.includes('pdfinfo'));
  assert.ok(renderer.includes('pdfunite'));
  assert.match(renderer, /execFileSync\\('pdftoppm'/);
  assert.ok(renderer.includes(String.raw`const pages = Number(/^Pages:\s+(\d+)/m`));
  assert.match(dockerfile, /chromium poppler-utils/);
});

test('both city templates, original logos and local fonts are present', () => {
  for (const city of ['rostov', 'krasnodar']) {
    assert.ok(existsSync(new URL(`../server/templates/collage/${city}.svg`, import.meta.url)), `missing ${city} template`);
    assert.ok(existsSync(new URL(`../assets/collage/chokuda-${city}.png`, import.meta.url)), `missing ${city} logo`);
  }
  for (const font of ['unbounded-cyrillic.woff2', 'manrope-cyrillic.woff2']) {
    assert.ok(existsSync(new URL(`../public/fonts/${font}`, import.meta.url)), `missing ${font}`);
  }
});
