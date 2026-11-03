export function isTelegramWebApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.Telegram?.WebApp?.initData);
}

declare global {
  interface Window {
    Telegram?: { WebApp?: {
      initData?: string;
      colorScheme?: 'light' | 'dark';
      setHeaderColor?: (color: string) => void;
      setBackgroundColor?: (color: string) => void;
      onEvent?: (eventType: string, handler: () => void) => void;
      offEvent?: (eventType: string, handler: () => void) => void;
    } };
  }
}
