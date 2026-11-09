import { createHash } from 'node:crypto';
import { db } from '../server/db.ts';

/**
 * Explicitly opt-in demo seed. This script never runs from the server startup
 * and uses demo-prefixed identifiers so it cannot impersonate Telegram users.
 */
if (process.env.DEMO_SEED !== '1') {
  throw new Error('Demo seed is disabled. Run with DEMO_SEED=1 npm run seed:demo');
}

const demoUsers = [
  'Алина Белова', 'Марк Иванов', 'Вера Петрова', 'Миша Соколов', 'Лена Орлова',
  'Саша Миронов', 'Ира Кузнецова', 'Даня Фёдоров', 'Ника Волкова', 'Лёша Смирнов',
  'Полина Морозова', 'Роман Крылов', 'Катя Лебедева', 'Илья Назаров', 'Оля Власова',
  'Тимур Абрамов', 'Соня Громова', 'Пётр Белов', 'Женя Комарова', 'Кирилл Осин',
];
const partners = [
  ['rostov', 'Демо · Кофейня «Сосна»'],
  ['rostov', 'Демо · Книжная «Лист»'],
  ['krasnodar', 'Демо · Студия «Тихо»'],
] as const;
const titles = ['Кофе для зимнего утра', 'История для тихого вечера', 'Время на себя', 'Сладкая пауза', 'Тёплая встреча', 'Новая глава'];

const cityIds = new Set((db.prepare('SELECT id FROM cities').all() as { id: string }[]).map(({ id }) => id));
const partnerIds: number[] = [];
const userIds: number[] = [];

try {
  db.exec('BEGIN IMMEDIATE');
  for (const [cityId, name] of partners) {
    if (!cityIds.has(cityId)) continue;
    const existing = db.prepare('SELECT id FROM partners WHERE city_id = ? AND username = ?').get(cityId, `demo_${cityId}_${name.length}`) as { id: number } | undefined;
    const id = existing?.id ?? Number(db.prepare("INSERT INTO partners(city_id,name,username,password_hash,role,active) VALUES(?,?,?,'demo-only','partner',1) RETURNING id").get(cityId, name, `demo_${cityId}_${name.length}`)?.id);
    if (id) partnerIds.push(id);
  }
  for (let index = 0; index < demoUsers.length; index += 1) {
    const result = db.prepare('INSERT INTO users(telegram_id, first_name) VALUES (?, ?) ON CONFLICT(telegram_id) DO UPDATE SET first_name = excluded.first_name RETURNING id')
      .get(`demo:${index + 1}`, demoUsers[index]) as { id: number };
    userIds.push(result.id);
  }
  const insertOffer = db.prepare(`INSERT OR IGNORE INTO offers(city_id,door,title,description,terms,partner_id,opens_at,expires_at,max_claims,promo_code,active,box_type,animation_type)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertCoupon = db.prepare('INSERT OR IGNORE INTO coupons(public_id,secret_hash,offer_id,user_id,status,claimed_at,redeemed_at,redeemed_by) VALUES(?,?,?,?,?,?,?,?)');
  for (let index = 0; index < 24; index += 1) {
    const cityId = index % 2 === 0 ? 'rostov' : 'krasnodar';
    const partnerId = partnerIds[index % partnerIds.length];
    const door = (index % 12) + 1;
    const publicId = `demo-coupon-${cityId}-${door}`;
    const offer = db.prepare('SELECT id FROM offers WHERE city_id = ? AND door = ?').get(cityId, door) as { id: number } | undefined;
    const offerId = offer?.id ?? Number(insertOffer.run(cityId, door, titles[index % titles.length], 'Демонстрационное предложение для проверки интерфейса.', 'Действует один раз. Только для демонстрационного режима.', partnerId, new Date(Date.now() - 86400000).toISOString(), new Date(Date.now() + 30 * 86400000).toISOString(), 100, `DEMO-${cityId}-${door}`, 1, ['classic', 'red', 'green', 'gold', 'cardboard', 'contrast'][index % 6], ['gift_lid', 'cardboard_fold', 'lid_lift', 'festive_glow'][index % 4]).lastInsertRowid);
    if (!offerId || index >= userIds.length) continue;
    const status = index % 4 === 0 ? 'redeemed' : 'active';
    const claimedAt = new Date(Date.now() - (index + 1) * 86400000).toISOString();
    const redeemedAt = status === 'redeemed' ? new Date(Date.now() - index * 3600000).toISOString() : null;
    insertCoupon.run(publicId, createHash('sha256').update(`demo-secret-${cityId}-${door}`).digest('hex'), offerId, userIds[index], status, claimedAt, redeemedAt, status === 'redeemed' ? partnerId : null);
  }
  db.exec('COMMIT');
  console.info(`Demo seed complete: ${userIds.length} users, ${partnerIds.length} partners.`);
} catch (error) {
  try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ }
  throw error;
}
