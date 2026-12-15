import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { choosePrimaryRearCamera } from '../src/lib/camera.js';

const device = (deviceId: string, label: string) => ({ kind: 'videoinput' as const, deviceId, label });

test('prefers an explicitly labelled primary rear camera over auxiliary lenses', () => {
  const selected = choosePrimaryRearCamera([
    device('front', 'camera2 1, facing front'),
    device('ultra', 'camera2 2, facing back 0.5x ultra wide'),
    device('tele', 'camera2 3, facing back telephoto'),
    device('main', 'camera2 0, facing back 1x main'),
  ]);
  assert.equal(selected, 'main');
});

test('explicitly labelled 0.5x/ultrawide camera is not selected when a normal rear camera exists', () => {
  const selected = choosePrimaryRearCamera([
    device('ultra', 'Rear camera 0.5x ultra wide'),
    device('main', 'Rear camera 1x main'),
  ]);
  assert.equal(selected, 'main');
});

test('does not infer the primary lens from Camera2 numeric IDs', () => {
  assert.equal(choosePrimaryRearCamera([
    device('front', 'camera2 1, facing front'),
    device('back', 'camera2 0, facing back'),
  ]), undefined);
});

test('does not guess between rear cameras with ambiguous labels', () => {
  assert.equal(choosePrimaryRearCamera([
    device('rear-a', 'Back camera'),
    device('rear-b', 'Back camera'),
  ]), undefined);
});

test('does not select an ultra-wide camera when no positively identified 1x camera exists', () => {
  assert.equal(choosePrimaryRearCamera([device('ultra', 'camera2 2, facing back 0.5x ultra wide')]), undefined);
});

test('returns no exact device ID when several cameras claim to be primary', () => {
  assert.equal(choosePrimaryRearCamera([
    device('main-a', 'Rear camera 1x main'),
    device('main-b', 'Rear camera 1x wide'),
  ]), undefined);
});

test('starts camera streams with minimal constraints for mobile WebView compatibility', () => {
  const camera = readFileSync(new URL('../src/lib/camera.ts', import.meta.url), 'utf8');
  assert.match(camera, /video:\s*\{\s*facingMode:\s*\{\s*ideal:\s*'environment'\s*\}\s*\}/);
  assert.doesNotMatch(camera, /width:\s*\{\s*ideal:/);
  assert.doesNotMatch(camera, /aspectRatio:\s*\{\s*ideal:/);
});

test('restores 1x zoom when the active camera exposes a compatible zoom range', () => {
  const camera = readFileSync(new URL('../src/lib/camera.ts', import.meta.url), 'utf8');
  assert.match(camera, /capabilities\.zoom\.min > 1 \|\| capabilities\.zoom\.max < 1/);
  assert.match(camera, /advanced:\s*\[\{\s*zoom:\s*1\s*\}/);
  assert.match(camera, /await setOneTimesZoom\(baseTrack\)/);
});

test('holiday camera capture encodes new submissions as WebP', () => {
  const page = readFileSync(new URL('../src/pages/HolidayPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /canvas\.toDataURL\('image\/webp',\s*0\.86\)/);
  assert.match(page, /dataUrl\.startsWith\('data:image\/webp;base64,'\)/);
});
