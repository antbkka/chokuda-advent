import { telegramInitData as readTelegramInitData } from './telegram';

export type CityId = 'rostov' | 'krasnodar';
export type CalendarOffer = {
  id: number; door: number; title: string; description: string; terms: string; image_url: string | null;
  opens_at: string; expires_at: string | null; max_claims: number | null; active: number;
  box_type?: string | null; animation_type?: string | null; redemption_format?: 'qr' | 'text'; redemption_mode?: 'individual' | 'shared'; redemption_code?: string | null;
  available: boolean; expired: boolean; coupon: { id: string; status: string } | null;
  holidayTask?: { id: number; type: 'wish' | 'photo'; title: string; description: string; maxPhotos: number } | null;
  partner_id?: number | null; partner_name?: string | null; partner_description?: string | null; partner_logo_url?: string | null; partner_address?: string | null; partner_phone?: string | null; partner_website_url?: string | null; partner_social_url?: string | null; partner_booking_url?: string | null; action_url?: string | null; action_label?: string | null; promo_code?: string | null;
  issued?: number; redeemed?: number | null;
};
export type CalendarPayload = { city: { id: CityId; name: string }; doors: number; offers: CalendarOffer[]; holidayTasks?: { id: number; door: number; type: 'wish' | 'photo'; title: string; description: string; max_photos: number }[] };
export type HolidayMe = { photos: { id: number; task_id: number; telegram_file_id: string; width: number; height: number; caption: string | null; created_at: string; door: number; title: string }[]; wishes: { id: number; message: string; status: string; delivery_status: string; created_at: string; delivered_at: string | null }[]; wishesEnabled: boolean };
export type StaffMember = { id: number; name: string; telegram_id: string | null; role: 'partner' | 'organizer'; isSuperadmin: boolean; short_code?: string | null };
export type PartnerOption = { id: number; name: string };
export type UserSession = { authenticated: boolean; kind?: 'user' | 'partner'; cityId?: string; access?: { calendar: boolean; partner: boolean; organizer: boolean; superadmin: boolean }; user?: { id: number; name: string; photoUrl?: string | null }; partner?: { id: number; cityId: CityId; name: string; role: 'partner' | 'organizer' | 'staff'; isSuperadmin?: boolean; organizationId?: number | null; organizationName?: string | null; photoUrl?: string | null } };

export function telegramInitData() { return readTelegramInitData(); }

export const GENERIC_ERROR = 'Не удалось выполнить действие. Попробуйте ещё раз.';
const NETWORK_ERROR = 'Нет соединения с сервером. Проверьте интернет и попробуйте ещё раз.';

/** Error whose message is safe to show to a person (Russian, no technical details). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'ApiError'; }
}

/** Human-friendly fallback when the server did not return its own explanation. */
function messageForStatus(status: number) {
  if (status === 401) return 'Сессия устарела. Закройте и снова откройте приложение из Telegram.';
  if (status === 403) return 'У вас нет доступа к этому действию.';
  if (status === 404) return 'Данные не найдены. Обновите страницу и попробуйте ещё раз.';
  if (status === 409) return 'Действие уже выполнено или конфликтует с другими данными. Обновите страницу.';
  if (status === 413) return 'Файл слишком большой. Выберите файл меньшего размера.';
  if (status === 429) return 'Слишком много запросов. Подождите немного и попробуйте снова.';
  if (status >= 500) return 'На сервере произошла ошибка. Попробуйте ещё раз через минуту.';
  return GENERIC_ERROR;
}

/** Server messages are shown only when they are human-readable Russian text. */
function isReadable(message: unknown): message is string {
  return typeof message === 'string' && message.trim().length > 0 && message.length <= 300 && /[А-Яа-яЁё]/.test(message) && !/[A-Z]{3,}_[A-Z_]+|stack|Error:/.test(message);
}

/**
 * Returns a message that can be shown to the user. Raw exceptions (TypeError,
 * HTTP codes, English technical strings) are replaced by the given fallback.
 */
export function errorText(error: unknown, fallback = GENERIC_ERROR) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && isReadable(error.message)) return error.message;
  return fallback;
}

export async function api<T>(url: string, cityId: CityId, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
  const abortFromCaller = () => controller.abort();
  init.signal?.addEventListener('abort', abortFromCaller, { once: true });
  let phase: 'request' | 'response-body' = 'request';

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      credentials: 'same-origin',
      headers: {
        ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        'X-Advent-City': cityId,
        'X-Telegram-Init-Data': telegramInitData(),
        ...init.headers,
      },
    });

    // Keep the timeout active until the complete response body has arrived.
    // Some VPN routes deliver headers but stall while streaming the body.
    phase = 'response-body';
    const contentType = response.headers.get('content-type') ?? '';
    const body = await response.text();
    let data: (T & { error?: string }) | null = null;

    if (contentType.includes('application/json') && body.length > 0) {
      try {
        data = JSON.parse(body) as T & { error?: string };
      } catch {
        if (response.ok) throw new ApiError(GENERIC_ERROR, response.status);
      }
    }

    if (!response.ok) {
      throw new ApiError(
        isReadable(data?.error) ? data!.error! : messageForStatus(response.status),
        response.status,
      );
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (init.signal?.aborted) throw error;
    if (controller.signal.aborted) {
      throw new ApiError('Сервер долго не отвечает. Проверьте интернет и нажмите «Повторить».', 0);
    }

    console.error('[API NETWORK FAILURE]', {
      url,
      phase,
      error: error instanceof Error ? error.message : String(error),
      online: navigator.onLine,
      origin: window.location.origin,
    });
    throw new ApiError(NETWORK_ERROR, 0);
  } finally {
    window.clearTimeout(timeoutId);
    init.signal?.removeEventListener('abort', abortFromCaller);
  }
}

export async function apiBlob(url: string, cityId: CityId): Promise<Blob> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'same-origin',
      headers: {
        'X-Advent-City': cityId,
        'X-Telegram-Init-Data': telegramInitData(),
      },
    });

    const contentType = response.headers.get('content-type') ?? '';
    const body = await response.blob();
    if (!response.ok) {
      let data: { error?: string } | null = null;
      if (contentType.includes('application/json')) {
        try { data = JSON.parse(await body.text()) as { error?: string }; } catch { /* Use the safe fallback below. */ }
      }
      throw new ApiError(isReadable(data?.error) ? data!.error! : 'Не удалось открыть файл. Попробуйте ещё раз.', response.status);
    }
    return body;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted) {
      throw new ApiError('Сервер долго не отвечает. Проверьте интернет и попробуйте снова.', 0);
    }
    console.error('[API BLOB NETWORK FAILURE]', {
      url,
      error: error instanceof Error ? error.message : String(error),
      online: navigator.onLine,
      origin: window.location.origin,
    });
    throw new ApiError(NETWORK_ERROR, 0);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function cityLabel(city: CityId, language: 'ru' | 'en') {
  return city === 'rostov' ? (language === 'ru' ? 'Ростов-на-Дону' : 'Rostov-on-Don') : 'Краснодар';
}
