export function isTelegramWebApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.Telegram?.WebApp?.initData);
}

declare global {
  interface Window {
    Telegram?: { WebApp?: {
      initData?: string;
      version?: string;
      isVersionAtLeast?: (version: string) => boolean;
      downloadFile?: (params: { url: string; file_name: string }, callback?: (accepted: boolean) => void) => void;
      colorScheme?: 'light' | 'dark';
      setHeaderColor?: (color: string) => void;
      setBackgroundColor?: (color: string) => void;
      openTelegramLink?: (url: string) => void;
      onEvent?: (eventType: string, handler: () => void) => void;
      offEvent?: (eventType: string, handler: () => void) => void;
    } };
  }
}

/** Starts a download and falls back to a same-origin Blob link when Telegram declines it. */
export async function downloadFileFromMiniApp(url: string, fileName: string): Promise<'telegram' | 'browser'> {
  const webApp = typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
  const supportsNativeDownload = typeof webApp?.downloadFile === 'function'
    && (!webApp.isVersionAtLeast || webApp.isVersionAtLeast('8.0'));

  if (supportsNativeDownload && webApp?.downloadFile) {
    const accepted = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        resolve(value);
      };
      const fallbackTimer = window.setTimeout(() => finish(false), 8000);
      try {
        webApp.downloadFile!({ url, file_name: fileName }, finish);
      } catch {
        finish(false);
      }
    });
    if (accepted) return 'telegram';
  }

  // Fetch the signed URL into a Blob so the browser's download attribute also works
  // when the original URL is cross-origin or served with inline content disposition.
  const response = await fetch(url, { credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error(`Не удалось скачать коллаж (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (!blob.size) throw new Error('Сервер вернул пустой файл коллажа.');
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
  }
  return 'browser';
}


/**
 * Downloads a file that has already been fetched through the authenticated same-origin API.
 * This avoids a second cross-origin fetch of a short-lived signed URL from Telegram WebView.
 */
export function downloadBlobFromMiniApp(blob: Blob, fileName: string): void {
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error('Файл коллажа пустой или недоступен.');
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
}
