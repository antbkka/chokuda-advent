const FRONT_HINTS = ['front', 'user', 'selfie'];
const ULTRAWIDE_HINTS = ['ultra', 'ultrawide', 'ultra-wide', '0.5x', '0,5x', '0.6x', '0,6x', 'super wide', 'superwide'];
const TELE_HINTS = ['telephoto', 'tele', '3x', '2x', '5x', 'periscope', 'macro'];
const PRIMARY_HINTS = ['main', 'primary', '1x', 'wide'];

export type CameraMode = 'user' | 'environment';
export type CameraCapabilities = { ultrawide: boolean };

/**
 * Rank rear cameras using labels exposed by Android/Chromium after permission.
 * Samsung commonly exposes Camera2 labels such as "camera2 0, facing back"
 * for the primary sensor and higher Camera2 IDs for auxiliary lenses.
 */
export function choosePrimaryRearCamera<T extends { deviceId: string; label: string; kind?: string }>(devices: T[]): string | undefined {
  const rear = devices.filter((device) => {
    if (device.kind && device.kind !== 'videoinput') return false;
    const label = device.label.toLocaleLowerCase();
    return !FRONT_HINTS.some((hint) => label.includes(hint));
  });
  if (!rear.length) return undefined;

  const score = (labelValue: string): number => {
    const label = labelValue.toLocaleLowerCase();
    if (ULTRAWIDE_HINTS.some((hint) => label.includes(hint))) return -100;
    if (TELE_HINTS.some((hint) => label.includes(hint))) return -80;
    if (PRIMARY_HINTS.some((hint) => label.includes(hint))) return 120;
    // Android Camera2 usually exposes the main rear sensor as camera2 0.
    if (/camera2\s*0\b|camera\s*0\b/.test(label)) return 100;
    if (label.includes('facing back') || label.includes('rear') || label.includes('environment')) return 40;
    return 0;
  };

  const ranked = rear.map((device, index) => ({ device, score: score(device.label), index }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const best = ranked[0];
  // If labels are hidden/generic, do not guess: let facingMode=environment
  // choose the rear camera. The first enumerated device can be the selfie camera.
  return best && best.score > 0 ? best.device.deviceId : undefined;
}

export function supportsUltrawide(track: MediaStreamTrack | undefined): boolean {
  const capabilities = track?.getCapabilities?.() as MediaTrackCapabilities & { zoom?: { min?: number; max?: number } } | undefined;
  return Boolean(capabilities?.zoom && typeof capabilities.zoom.min === 'number' && capabilities.zoom.min < 1);
}

/**
 * Requests temporary rear-camera permission so Android exposes device labels,
 * then returns the best candidate for the normal 1x main lens.
 */
export async function selectPrimaryRearCamera(): Promise<string | undefined> {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices.enumerateDevices) return undefined;
  let permissionStream: MediaStream | undefined;
  try {
    permissionStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');
    return choosePrimaryRearCamera(cameras);
  } catch {
    return undefined;
  } finally {
    permissionStream?.getTracks().forEach((track) => track.stop());
  }
}
