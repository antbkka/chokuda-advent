function telegramLaunchParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  const search = new URLSearchParams(window.location?.search ?? '');
  const hash = new URLSearchParams((window.location?.hash ?? '').replace(/^#/, ''));
  // Telegram has used the URL fragment for launch parameters; check both
  // locations to remain compatible with WebView and browser entry points.
  for (const [key, value] of hash) if (!search.has(key)) search.set(key, value);
  return search;
}

function hasTelegramLaunchContext(): boolean {
  const params = telegramLaunchParams();
  return Boolean(window.Telegram?.WebApp)
    || params.has('tgWebAppData')
    || params.has('tgWebAppPlatform')
    || params.has('tgWebAppVersion');
}

export function isTelegramWebApp(): boolean {
  // Do not depend on the external telegram.org bridge script arriving first.
  return typeof window !== 'undefined' && hasTelegramLaunchContext();
}

export function telegramInitData(): string {
  if (typeof window === 'undefined') return '';
  return window.Telegram?.WebApp?.initData || telegramLaunchParams().get('tgWebAppData') || '';
}

/** Wait briefly for signed Telegram launch data; never authorize with an empty value. */
export async function waitForTelegramInitData(timeoutMs = 5_000, signal?: AbortSignal): Promise<string> {
  if (typeof window === 'undefined' || !hasTelegramLaunchContext()) return '';
  const current = telegramInitData();
  if (current) return current;
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');

  return new Promise<string>((resolve, reject) => {
    let timer: number | undefined;
    let finished = false;
    const startedAt = Date.now();
    const cleanup = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (value: string) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(value);
    };
    const onAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    const check = () => {
      const initData = telegramInitData();
      if (initData) return finish(initData);
      if (Date.now() - startedAt >= timeoutMs) return finish('');
      timer = window.setTimeout(check, 100);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = window.setTimeout(check, 100);
  });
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
      try { webApp.downloadFile!({ url, file_name: fileName }, finish); }
      catch { finish(false); }
    });
    if (accepted) return 'telegram';
  }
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
  } finally { window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000); }
  return 'browser';
}

export function downloadBlobFromMiniApp(blob: Blob, fileName: string): void {
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error('Файл коллажа пустой или недоступен.');
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try { link.click(); }
  finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
}
