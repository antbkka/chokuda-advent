const FRONT_HINTS = ['front', 'user', 'selfie'];
const ULTRAWIDE_HINTS = ['ultra', 'ultrawide', 'ultra-wide', '0.5x', '0,5x', '0.6x', '0,6x', 'super wide', 'superwide'];
const TELE_HINTS = ['telephoto', 'tele', '3x', '2x', '5x', 'periscope', 'macro'];
const PRIMARY_HINTS = ['main', 'primary', '1x', 'wide'];

export type CameraMode = 'user' | 'environment';

type CameraDevice = Pick<MediaDeviceInfo, 'deviceId' | 'label' | 'kind'>;

/**
 * Select only a positively identified main rear camera.
 * Samsung Camera2 exposes the primary rear sensor as camera2 0;
 * auxiliary lenses have other IDs and may include the 0.5x ultra-wide.
 * Ambiguous generic labels fail closed instead of silently choosing 0.5x.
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
    if (/camera2\s*0\b|camera\s*0\b/.test(label)) return 100;
    if (label.includes('facing back') || label.includes('rear') || label.includes('environment')) return 40;
    return 0;
  };

  const ranked = rear.map((device, index) => ({ device, score: score(device.label), index }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const best = ranked[0];
  return best && best.score > 40 ? best.device.deviceId : undefined;
}


/**
 * Compatibility helper used by QR scanners: briefly request camera permission,
 * enumerate devices, and return the identified primary rear camera ID.
 */
export async function selectPrimaryRearCamera(): Promise<string | undefined> {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices.enumerateDevices) return undefined;
  let permissionStream: MediaStream | undefined;
  try {
    permissionStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    const devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === 'videoinput');
    return choosePrimaryRearCamera(devices);
  } catch {
    return undefined;
  } finally {
    permissionStream?.getTracks().forEach((track) => track.stop());
  }
}

const HIGH_QUALITY_VIDEO: MediaTrackConstraints = {
  width: { ideal: 2560 },
  height: { ideal: 1920 },
  aspectRatio: { ideal: 4 / 3 },
  frameRate: { ideal: 30, max: 30 },
};

/**
 * Open the requested camera. For the rear camera, first obtain permission,
 * enumerate labelled devices, then reopen only the positively identified 1x
 * main sensor using an exact deviceId. Never fall back to facingMode=environment
 * when the rear lens is ambiguous: that can silently select Samsung 0.5x.
 */
export async function requestCameraStream(mode: CameraMode): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('CAMERA_UNSUPPORTED');

  if (mode === 'user') {
    return navigator.mediaDevices.getUserMedia({ video: { ...HIGH_QUALITY_VIDEO, facingMode: 'user' }, audio: false });
  }

  const mainCameraId = await selectPrimaryRearCamera();
  if (!mainCameraId) throw new Error('MAIN_CAMERA_NOT_IDENTIFIED');

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { ...HIGH_QUALITY_VIDEO, deviceId: { exact: mainCameraId } },
    audio: false,
  });

  const actualDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId;
  if (actualDeviceId && actualDeviceId !== mainCameraId) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('MAIN_CAMERA_SELECTION_MISMATCH');
  }
  return stream;
}
