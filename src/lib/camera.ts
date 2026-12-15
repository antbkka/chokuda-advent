const FRONT_HINTS = ['front', 'user', 'selfie'];
const ULTRAWIDE_HINTS = ['ultra', 'ultrawide', 'ultra-wide', '0.5x', '0,5x', '0.6x', '0,6x', 'super wide', 'superwide'];
const TELE_HINTS = ['telephoto', 'tele', '3x', '2x', '5x', 'periscope'];
const PRIMARY_HINTS = ['main', 'primary', '1x', 'wide'];

export type CameraMode = 'user' | 'environment';

type CameraDevice = { deviceId: string; label: string; kind?: string };

function isFrontCamera(labelValue: string): boolean {
  const label = labelValue.toLocaleLowerCase();
  return FRONT_HINTS.some((hint) => label.includes(hint)) || label.includes('facing front');
}

function isUltraWideCamera(labelValue: string): boolean {
  const label = labelValue.toLocaleLowerCase();
  return ULTRAWIDE_HINTS.some((hint) => label.includes(hint));
}

/**
 * Return a camera only when its label positively identifies it as the primary
 * rear lens. Generic labels and Camera2 numeric IDs are deliberately not
 * treated as proof: their meaning varies between manufacturers and browsers.
 */
export function choosePrimaryRearCamera<T extends CameraDevice>(devices: T[]): string | undefined {
  const rear = devices.filter((device) => {
    if (device.kind && device.kind !== 'videoinput') return false;
    return !isFrontCamera(device.label) && !isUltraWideCamera(device.label) &&
      !TELE_HINTS.some((hint) => device.label.toLocaleLowerCase().includes(hint));
  });
  const explicitlyPrimary = rear.filter((device) =>
    PRIMARY_HINTS.some((hint) => device.label.toLocaleLowerCase().includes(hint)),
  );
  return explicitlyPrimary.length === 1 ? explicitlyPrimary[0].deviceId : undefined;
}

/**
 * Compatibility helper used by QR scanners. The browser's environment-facing
 * default is the safest generic choice; an exact device ID is returned only
 * when a single rear camera is explicitly labelled as the primary lens.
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

async function setOneTimesZoom(track: MediaStreamTrack): Promise<void> {
  try {
    const capabilities = track.getCapabilities() as MediaTrackCapabilities & {
      zoom?: { min: number; max: number; step?: number };
    };
    if (!capabilities.zoom || capabilities.zoom.min > 1 || capabilities.zoom.max < 1) return;
    await track.applyConstraints({ advanced: [{ zoom: 1 } as MediaTrackConstraintSet] });
  } catch {
    // Zoom is optional and inconsistently implemented across mobile browsers.
    // The stream remains usable when the browser does not expose this control.
  }
}

async function openRearCameraStream(): Promise<MediaStream> {
  const baseStream = await navigator.mediaDevices.getUserMedia({
    video: { ...HIGH_QUALITY_VIDEO, facingMode: { ideal: 'environment' } },
    audio: false,
  });
  const baseTrack = baseStream.getVideoTracks()[0];
  if (!baseTrack || !navigator.mediaDevices.enumerateDevices) return baseStream;

  try {
    const settings = baseTrack.getSettings();
    const devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === 'videoinput');
    const activeDevice = devices.find((device) => device.deviceId === settings.deviceId);

    // Keep the browser-selected rear camera unless its own label explicitly
    // identifies it as ultra-wide/tele. Only switch when a unique primary
    // camera is positively identified by the OS/browser.
    if (activeDevice && isUltraWideCamera(activeDevice.label)) {
      const primaryId = choosePrimaryRearCamera(devices);
      if (primaryId && primaryId !== settings.deviceId) {
        const primaryStream = await navigator.mediaDevices.getUserMedia({
          video: { ...HIGH_QUALITY_VIDEO, deviceId: { exact: primaryId } },
          audio: false,
        });
        baseStream.getTracks().forEach((track) => track.stop());
        const primaryTrack = primaryStream.getVideoTracks()[0];
        if (primaryTrack) await setOneTimesZoom(primaryTrack);
        return primaryStream;
      }
    }
  } catch {
    // Device enumeration/labels are unavailable on some WebViews. Keep the
    // already-open environment-facing stream rather than failing the camera.
  }

  await setOneTimesZoom(baseTrack);
  return baseStream;
}

/**
 * Open a camera in the most interoperable way available to the browser.
 * Prefer facingMode=environment, which lets iOS/Android camera providers pick
 * their default rear lens. Use explicit device IDs only to escape a lens that
 * is positively labelled ultra-wide and only when a unique primary is known.
 */
export async function requestCameraStream(mode: CameraMode): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('CAMERA_UNSUPPORTED');

  if (mode === 'user') {
    return navigator.mediaDevices.getUserMedia({
      video: { ...HIGH_QUALITY_VIDEO, facingMode: 'user' },
      audio: false,
    });
  }

  return openRearCameraStream();
}
