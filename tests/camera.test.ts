import assert from 'node:assert/strict';
import test from 'node:test';
import { choosePrimaryRearCamera } from '../src/lib/camera.js';

const device = (deviceId: string, label: string) => ({ kind: 'videoinput' as const, deviceId, label });

test('prefers Samsung Camera2 primary rear camera over secondary rear lenses', () => {
  const selected = choosePrimaryRearCamera([
    device('front', 'camera2 1, facing front'),
    device('ultra', 'camera2 2, facing back'),
    device('tele', 'camera2 3, facing back'),
    device('main', 'camera2 0, facing back'),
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

test('falls back to the only rear camera and never selects the selfie camera', () => {
  assert.equal(choosePrimaryRearCamera([device('front', 'camera2 1, facing front'), device('back', 'camera2 0, facing back')]), 'back');
  assert.equal(choosePrimaryRearCamera([device('front', 'camera2 1, facing front')]), undefined);
});

test('prefers explicit 1x/main lens label even when its Camera2 ID is higher', () => {
  const selected = choosePrimaryRearCamera([
    device('camera0', 'camera2 0, facing back'),
    device('camera3', 'camera2 3, facing back 1x Main'),
    device('wide', 'camera2 2, facing back 0.5x ultra wide'),
  ]);
  assert.equal(selected, 'camera3');
});
