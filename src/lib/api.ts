export type CityId = 'rostov' | 'krasnodar';
export type CalendarOffer = {
  id: number; door: number; title: string; description: string; terms: string; image_url: string | null;
  opens_at: string; expires_at: string | null; max_claims: number | null; active: number;
  box_type?: string | null; animation_type?: string | null;
  available: boolean; expired: boolean; coupon: { id: string; status: string } | null;
  partner_id?: number | null; partner_name?: string | null; promo_code?: string | null;
  issued?: number; redeemed?: number | null;
};
export type CalendarPayload = { city: { id: CityId; name: string }; doors: number; offers: CalendarOffer[] };
export type StaffMember = { id: number; name: string; telegram_id: string | null; role: 'partner' | 'organizer'; isSuperadmin: boolean };
export type PartnerOption = { id: number; name: string };
export type UserSession = { authenticated: boolean; kind?: 'user' | 'partner'; cityId?: string; access?: { calendar: boolean; partner: boolean; organizer: boolean; superadmin: boolean }; user?: { id: number; name: string }; partner?: { id: number; cityId: CityId; name: string; role: 'partner' | 'organizer'; isSuperadmin?: boolean } };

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

export function cityLabel(city: CityId, language: 'ru' | 'en') {
  return city === 'rostov' ? (language === 'ru' ? 'Ростов-на-Дону' : 'Rostov-on-Don') : 'Краснодар';
}
