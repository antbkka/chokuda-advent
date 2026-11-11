import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const renderer = readFileSync(new URL('../server/collage-render.ts', import.meta.url), 'utf8');
const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');

test('collage renderer uses Chromium and keeps PDF page validation and preview tools wired', () => {
  assert.match(renderer, /CHROMIUM_PATH/);
  assert.match(renderer, /--headless/);
  assert.match(renderer, /--print-to-pdf=/);
  assert.match(renderer, /pdfinfo/);
  assert.match(renderer, /pdfunite/);
  assert.match(renderer, /pdftoppm/);
  assert.ok(renderer.includes(String.raw`const pages = Number(/^Pages:\s+(\d+)/m`), 'final PDF page-count regex must match pdfinfo output');
  assert.match(dockerfile, /chromium poppler-utils/);
});

test('both city collage templates, original logos and local Cyrillic fonts are present', () => {
  for (const city of ['rostov', 'krasnodar']) {
    assert.ok(existsSync(new URL(`../server/templates/collage/${city}.svg`, import.meta.url)), `missing ${city} template`);
    assert.ok(existsSync(new URL(`../assets/collage/chokuda-${city}.png`, import.meta.url)), `missing ${city} logo`);
  }
  for (const font of ['unbounded-cyrillic.ttf', 'manrope-cyrillic.ttf']) {
    assert.ok(existsSync(new URL(`../public/fonts/${font}`, import.meta.url)), `missing font ${font}`);
  }
});
