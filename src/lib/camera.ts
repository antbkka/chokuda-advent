const FRONT_HINTS = ['front', 'user', 'selfie'];
const ULTRAWIDE_HINTS = ['ultra', 'ultrawide', 'ultra-wide', '0.5x', '0,5x', '0.6x', '0,6x', 'super wide', 'superwide'];
const TELE_HINTS = ['telephoto', 'tele', '3x', '2x', '5x', 'periscope'];
const PRIMARY_HINTS = ['main', 'primary', '1x', 'wide'];

export type CameraMode = 'user' | 'environment';

type CameraDevice = { deviceId: string; label: string; kind?: string };

function isUltraWideCamera(labelValue: string): boolean {
  const label = labelValue.toLocaleLowerCase();
  return ULTRAWIDE_HINTS.some((hint) => label.includes(hint));
}

function isFrontCamera(labelValue: string): boolean {
  const label = labelValue.toLocaleLowerCase();
  return FRONT_HINTS.some((hint) => label.includes(hint)) || label.includes('facing front');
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

/**
 * If the browser exposes a hardware/software zoom range containing 1×,
 * explicitly reset the active rear track to 1×. This is best-effort: devices
 * without a zoom capability keep their native default and camera startup
 * must never fail because zoom control is unsupported.
 */
async function setOneTimesZoom(track: MediaStreamTrack): Promise<void> {
  try {
    const capabilities = track.getCapabilities() as MediaTrackCapabilities & {
      zoom?: { min: number; max: number; step?: number };
    };
    if (!capabilities.zoom || capabilities.zoom.min > 1 || capabilities.zoom.max < 1) return;
    await track.applyConstraints({ advanced: [{ zoom: 1 } as MediaTrackConstraintSet] });
  } catch {
    // Zoom is optional and inconsistently implemented across mobile browsers.
  }
}

/**
 * Upgrade capture quality only after getUserMedia has succeeded. Keeping these
 * preferences out of the initial permission request avoids iOS WKWebView
 * rejecting camera startup, while Android devices can negotiate a sharper
 * stream instead of silently staying at a low default preview size.
 */
async function requestHighResolution(track: MediaStreamTrack): Promise<void> {
  try {
    const capabilities = track.getCapabilities();
    // Prefer the sensor's reported maximum instead of assuming every front
    // camera supports the same resolution. Cap the request at 4K.
    const maxWidth = capabilities.width?.max ?? 2560;
    const maxHeight = capabilities.height?.max ?? 1920;
    await track.applyConstraints({
      width: { ideal: Math.min(maxWidth, 3840) },
      height: { ideal: Math.min(maxHeight, 2160) },
      frameRate: { ideal: 30 },
    });
  } catch {
    // Preserve the working stream if a browser/device rejects quality hints.
  }
}

/**
 * Keep the initial iOS/WKWebView request deliberately minimal. Some iOS
 * WebViews reject otherwise-valid getUserMedia requests when resolution,
 * frame-rate or aspect-ratio preferences are included. The browser can choose
 * the native sensor's best supported capture size without those constraints.
 */
async function openRearCameraStream(): Promise<MediaStream> {
  const baseStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' } },
    audio: false,
  });
  const baseTrack = baseStream.getVideoTracks()[0];
  if (!baseTrack) return baseStream;
  if (!navigator.mediaDevices.enumerateDevices) {
    await requestHighResolution(baseTrack);
    await setOneTimesZoom(baseTrack);
    return baseStream;
  }

  try {
    const settings = baseTrack.getSettings();
    const devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === 'videoinput');
    // Prefer a uniquely identified primary rear camera even when the
    // browser's current label is generic. Samsung/Android WebViews may pick
    // the ultra-wide default without exposing an "ultra-wide" label.
    const primaryId = choosePrimaryRearCamera(devices);
    if (primaryId && primaryId !== settings.deviceId) {
      const primaryStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: primaryId } },
        audio: false,
      });
      const primaryTrack = primaryStream.getVideoTracks()[0];
      if (primaryTrack) {
        await requestHighResolution(primaryTrack);
        await setOneTimesZoom(primaryTrack);
      }
      baseStream.getTracks().forEach((track) => track.stop());
      return primaryStream;
    }
  } catch {
    // Device enumeration/labels are unavailable on some WebViews. Keep the
    // already-open environment-facing stream rather than failing the camera.
  }

  await requestHighResolution(baseTrack);
  await setOneTimesZoom(baseTrack);
  return baseStream;
}

/**
 * Open a camera in the most interoperable way available to the browser.
 * Prefer facingMode=environment, which lets iOS/Android camera providers pick
 * their default rear lens. Avoid optional resolution constraints at startup:
 * permission and stream acquisition must work first on mobile WebViews.
 */
export async function requestCameraStream(mode: CameraMode): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('CAMERA_UNSUPPORTED');

  if (mode === 'user') {
    // Front cameras were previously left at the browser's default stream
    // size (often 640×480). Negotiate the highest reported sensor resolution
    // after permission succeeds, just as we do for the rear camera.
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' } },
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    if (track) await requestHighResolution(track);
    return stream;
  }

  return openRearCameraStream();
}
