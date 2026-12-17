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
  assert.equal(choosePrimaryRearCamera([
    device('ultra', 'Rear camera 0.5x ultra wide'),
    device('main', 'Rear camera 1x main'),
  ]), 'main');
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

test('returns no exact device ID when several cameras claim to be primary', () => {
  assert.equal(choosePrimaryRearCamera([
    device('main-a', 'Rear camera 1x main'),
    device('main-b', 'Rear camera 1x wide'),
  ]), undefined);
});

test('keeps initial getUserMedia constraints minimal for iOS WebView', () => {
  const camera = readFileSync(new URL('../src/lib/camera.ts', import.meta.url), 'utf8');
  assert.match(camera, /getUserMedia\(\{\s*video:\s*\{\s*facingMode:\s*\{\s*ideal:\s*'environment'\s*\}\s*\}/);
  assert.match(camera, /width:\s*\{\s*ideal:\s*Math\.min\(maxWidth,\s*3840\)\s*\}/);
  assert.match(camera, /height:\s*\{\s*ideal:\s*Math\.min\(maxHeight,\s*2160\)\s*\}/);
});

test('requests higher capture quality after both front and rear camera streams open', () => {
  const camera = readFileSync(new URL('../src/lib/camera.ts', import.meta.url), 'utf8');
  assert.match(camera, /async function requestHighResolution/);
  assert.match(camera, /await requestHighResolution\(baseTrack\)/);
  assert.match(camera, /await requestHighResolution\(primaryTrack\)/);
  assert.match(camera, /const stream = await navigator\.mediaDevices\.getUserMedia\(\{\s*video: \{ facingMode: \{ ideal: 'user' \} \}/);
  assert.match(camera, /const track = stream\.getVideoTracks\(\)\[0\];\s*if \(track\) await requestHighResolution\(track\);/);
  assert.match(camera, /capabilities\.width\?\.max/);
  assert.match(camera, /capabilities\.height\?\.max/);
});

test('restores 1x zoom when the active camera exposes a compatible zoom range', () => {
  const camera = readFileSync(new URL('../src/lib/camera.ts', import.meta.url), 'utf8');
  assert.match(camera, /capabilities\.zoom\.min > 1 \|\| capabilities\.zoom\.max < 1/);
  assert.match(camera, /advanced:\s*\[\{\s*zoom:\s*1\s*\}/);
});

test('holiday photo capture preserves up to 4K source dimensions and uses compatible JPEG before server conversion', () => {
  const page = readFileSync(new URL('../src/pages/HolidayPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /3840 \/ Math\.max\(video\.videoWidth, video\.videoHeight\)/);
  assert.match(page, /canvas\.toDataURL\('image\/jpeg',\s*0\.92\)/);
  assert.match(page, /dataUrl\.startsWith\('data:image\/jpeg;base64,'\)/);
});


test('camera startup failures expose stable diagnostic codes and environment details', () => {
  const page = readFileSync(new URL('../src/pages/HolidayPage.tsx', import.meta.url), 'utf8');
  for (const [name, code] of [
    ['NotAllowedError', 'CAM-001'],
    ['SecurityError', 'CAM-002'],
    ['NotFoundError', 'CAM-003'],
    ['NotReadableError', 'CAM-004'],
    ['OverconstrainedError', 'CAM-005'],
    ['AbortError', 'CAM-006'],
    ['TypeError', 'CAM-007'],
  ]) {
    assert.match(page, new RegExp(name + ": '" + code + "'"));
  }
  assert.match(page, /secureContext: window\.isSecureContext/);
  assert.match(page, /telegramVersion: telegram\?\.version/);
  assert.match(page, /cameraDiagnostic\(error, cameraStage\)/);
  assert.match(page, /Скопировать код ошибки/);
});

test('standalone camera diagnostic page reports getUserMedia success and failures without uploading video', () => {
  const page = readFileSync(new URL('../public/camera-diagnostic.html', import.meta.url), 'utf8');
  assert.match(page, /getUserMedia\(\{/);
  assert.match(page, /facingMode:\s*\{\s*ideal:\s*'environment'\s*\}/);
  assert.match(page, /CAM-001/);
  assert.match(page, /NotAllowedError/);
  assert.match(page, /enumerateDevices/);
  assert.match(page, /track\.stop\(\)/);
  assert.match(page, /Скопировать диагностику/);
  assert.doesNotMatch(page, /fetch\(|XMLHttpRequest|sendBeacon/);
});
