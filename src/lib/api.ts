export type CityId = 'rostov' | 'krasnodar';
export type CalendarOffer = {
  id: number; door: number; title: string; description: string; terms: string; image_url: string | null;
  opens_at: string; expires_at: string | null; max_claims: number | null; active: number;
  box_type?: string | null; animation_type?: string | null; redemption_format?: 'qr' | 'text'; redemption_code?: string | null;
  available: boolean; expired: boolean; coupon: { id: string; status: string } | null;
  holidayTask?: { id: number; type: 'wish' | 'photo'; title: string; description: string; maxPhotos: number } | null;
  partner_id?: number | null; partner_name?: string | null; promo_code?: string | null;
  issued?: number; redeemed?: number | null;
};
export type CalendarPayload = { city: { id: CityId; name: string }; doors: number; offers: CalendarOffer[]; holidayTasks?: { id: number; door: number; type: 'wish' | 'photo'; title: string; description: string; max_photos: number }[] };
export type HolidayMe = { photos: { id: number; task_id: number; telegram_file_id: string; width: number; height: number; caption: string | null; created_at: string; door: number; title: string }[]; wishes: { id: number; message: string; status: string; delivery_status: string; created_at: string; delivered_at: string | null }[]; wishesEnabled: boolean };
export type StaffMember = { id: number; name: string; telegram_id: string | null; role: 'partner' | 'organizer'; isSuperadmin: boolean };
export type PartnerOption = { id: number; name: string };
export type UserSession = { authenticated: boolean; kind?: 'user' | 'partner'; cityId?: string; access?: { calendar: boolean; partner: boolean; organizer: boolean; superadmin: boolean }; user?: { id: number; name: string; photoUrl?: string | null }; partner?: { id: number; cityId: CityId; name: string; role: 'partner' | 'organizer'; isSuperadmin?: boolean; photoUrl?: string | null } };

export function telegramInitData() { return window.Telegram?.WebApp?.initData ?? ''; }

export async function api<T>(url: string, cityId: CityId, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      'X-Advent-City': cityId,
      'X-Telegram-Init-Data': telegramInitData(),
      ...init.headers,
    },
  });
  const contentType = response.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await response.json() as T & { error?: string } : null;
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data as T;
}


export async function apiBlob(url: string, cityId: CityId): Promise<Blob> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'X-Advent-City': cityId,
      'X-Telegram-Init-Data': telegramInitData(),
    },
  });
  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    const data = contentType.includes('application/json')
      ? await response.json() as { error?: string }
      : null;
    throw new Error(data?.error || `Не удалось открыть файл (${response.status}).`);
  }
  return response.blob();
}

export function cityLabel(city: CityId, language: 'ru' | 'en') {
  return city === 'rostov' ? (language === 'ru' ? 'Ростов-на-Дону' : 'Rostov-on-Don') : 'Краснодар';
}
