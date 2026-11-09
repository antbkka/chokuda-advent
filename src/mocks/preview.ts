import type { CityId, CalendarOffer } from '../lib/api';

export const previewPartners = [
  { id: 101, name: 'Кофейня «Сосна»', category: 'Кофейня', email: 'hello@sosna.example', telegram_id: '184025116', status: 'active' as const, description: 'Кофе, выпечка и немного времени для себя.', promo_code: 'SNEZHNO', logo: null },
  { id: 102, name: 'Книжная «Лист»', category: 'Книжный магазин', email: 'hi@list.example', telegram_id: '390571284', status: 'active' as const, description: 'Место, где легко найти историю по душе.', promo_code: 'LIST24', logo: null },
  { id: 103, name: 'Студия «Тихо»', category: 'Студия ухода', email: 'team@tiho.example', telegram_id: '572819403', status: 'paused' as const, description: 'Спокойные ритуалы и забота о себе.', promo_code: 'TEPLO', logo: null },
];

export const previewUsers = [
  'Алина Белова', 'Марк Иванов', 'Вера Петрова', 'Миша Соколов', 'Лена Орлова',
  'Саша Миронов', 'Ира Кузнецова', 'Даня Фёдоров', 'Ника Волкова', 'Лёша Смирнов',
  'Полина Морозова', 'Роман Крылов', 'Катя Лебедева', 'Илья Назаров', 'Оля Власова',
  'Тимур Абрамов', 'Соня Громова', 'Пётр Белов', 'Женя Комарова', 'Кирилл Осин',
];

const previewGiftTitles = [
  'Кофе для зимнего утра', 'История для тихого вечера', 'Тёплый ритуал для себя',
  'Сладкая пауза', 'Книга на выходные', 'Капучино и круассан', 'Час спокойствия',
  'Завтрак без спешки', 'Открытка с пожеланием', 'Небольшой подарок рядом',
  'Чай и свежая выпечка', 'Новая глава', 'Зимнее настроение', 'Время на себя',
  'Тёплая встреча', 'Кофе с собой', 'Выбор книжного', 'Сюрприз от партнёра',
  'Маленький повод выйти', 'Уютная пауза', 'Подарок для друга', 'Спокойный вечер',
  'Светлое утро', 'Финальный сюрприз',
];

export const previewOffers: CalendarOffer[] = Array.from({ length: 24 }, (_, index) => {
  const day = index + 1;
  const partner = previewPartners[index % previewPartners.length];
  const open = day <= 7;
  const expired = day < 4;
  return {
    id: 1000 + day,
    door: day,
    title: previewGiftTitles[index],
    description: `${partner.description} Покажите промокод при заказе.`,
    terms: 'Предложение действует один раз на одного участника. Не суммируется с другими скидками.',
    image_url: null,
    opens_at: new Date(2025, 11, day).toISOString(),
    expires_at: new Date(2026, 0, 5, 23, 59).toISOString(),
    max_claims: 120,
    active: 1,
    available: open && !expired,
    expired,
    coupon: day === 2 ? { id: 'PZ-24-02', status: 'redeemed' } : day === 5 ? { id: 'PZ-24-05', status: 'active' } : null,
    partner_id: partner.id,
    partner_name: partner.name,
    promo_code: `${partner.promo_code}-${String(day).padStart(2, '0')}`,
    box_type: (['classic', 'red', 'green', 'gold', 'cardboard', 'contrast'] as const)[index % 6],
    animation_type: (['gift_lid', 'cardboard_fold', 'lid_lift', 'festive_glow'] as const)[index % 4],
    issued: [48, 39, 34, 26, 21, 15, 9][index] ?? 0,
    redeemed: [31, 28, 19, 14, 0, 0, 0][index] ?? 0,
  };
});

export const previewCity = (id: CityId) => ({ id, name: id === 'rostov' ? 'Ростов-на-Дону' : 'Краснодар' });
