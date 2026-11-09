const MAIN_CAMERA_HINTS = ['back', 'rear', 'environment', 'main', 'primary'];

export type CameraMode = 'user' | 'environment';
export type CameraCapabilities = { ultrawide: boolean };

/**
 * Browser APIs do not expose a standard physical-lens identifier. Ultrawide is
 * therefore advertised only when the active track explicitly exposes a zoom
 * capability whose minimum is below 1x. Labels/counts are never treated as proof.
 */
export function supportsUltrawide(track: MediaStreamTrack | undefined): boolean {
  const capabilities = track?.getCapabilities?.() as MediaTrackCapabilities & { zoom?: { min?: number; max?: number } } | undefined;
  return Boolean(capabilities?.zoom && typeof capabilities.zoom.min === 'number' && capabilities.zoom.min < 1);
}

/**
 * Selects the most likely primary rear camera after permission exposes labels.
 */
export async function selectPrimaryRearCamera(): Promise<string | undefined> {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices.enumerateDevices) return undefined;
  let permissionStream: MediaStream | undefined;
  try {
    permissionStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');
    const scored = cameras.map((device) => {
      const label = device.label.toLocaleLowerCase();
      const rear = MAIN_CAMERA_HINTS.some((hint) => label.includes(hint));
      return { device, score: rear ? 3 : 0 };
    }).sort((a, b) => b.score - a.score);
    return scored[0]?.device.deviceId || undefined;
  } catch {
    return undefined;
  } finally {
    permissionStream?.getTracks().forEach((track) => track.stop());
  }
}
