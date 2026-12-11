import { db, ensureUser } from './db.js';

export type NotificationTarget = 'camera' | 'mail' | 'calendar' | 'admin-mail' | 'admin-photos';
export type NotificationInput = {
  userId: number;
  cityId: string;
  eventKey: string;
  type: 'photo_task' | 'wish_received' | 'moderation_wish' | 'moderation_photo' | string;
  title: string;
  message: string;
  target: NotificationTarget;
};

export function createUserNotification(input: NotificationInput) {
  const result = db.prepare(`INSERT OR IGNORE INTO notifications
    (user_id, city_id, event_key, type, title, message, target)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(input.userId, input.cityId, input.eventKey, input.type, input.title.slice(0, 120), input.message.slice(0, 1000), input.target);
  return result.changes === 1;
}

/** Participant announcements never go to active staff accounts. */
export function createCityNotification(input: Omit<NotificationInput, 'userId'>) {
  const users = db.prepare(`SELECT u.id FROM users u
    WHERE u.telegram_id LIKE ? AND NOT EXISTS (
      SELECT 1 FROM partners p WHERE p.city_id = ? AND p.telegram_id = substr(u.telegram_id, instr(u.telegram_id, ':') + 1)
        AND p.active = 1 AND COALESCE(p.status, 'active') = 'active'
    )`).all(`${input.cityId}:%`, input.cityId) as { id: number }[];
  let created = 0;
  for (const user of users) if (createUserNotification({ ...input, userId: user.id })) created++;
  return created;
}

/** Send moderation alerts to every active city administrator. */
export function createStaffModerationNotification(input: {
  cityId: string;
  eventKey: string;
  type: 'moderation_wish' | 'moderation_photo';
  title: string;
  message: string;
  target: 'admin-mail' | 'admin-photos';
}) {
  const admins = db.prepare(`SELECT id, telegram_id, name FROM partners
    WHERE city_id = ? AND role = 'organizer' AND active = 1
      AND COALESCE(status, 'active') = 'active' AND telegram_id IS NOT NULL`).all(input.cityId) as { id: number; telegram_id: string; name: string }[];
  let created = 0;
  for (const admin of admins) {
    const staffUser = ensureUser(`${input.cityId}:${admin.telegram_id}`, admin.name);
    if (createUserNotification({ ...input, userId: staffUser.id })) created++;
  }
  return created;
}

export function createNotificationsForOpenedOffers() {
  const offers = db.prepare(`SELECT id, city_id, door, title FROM offers
    WHERE active = 1 AND notify_on_open = 1 AND datetime(opens_at) <= datetime('now')
    ORDER BY city_id, door`).all() as { id: number; city_id: string; door: number; title: string }[];
  let created = 0;
  for (const offer of offers) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const claimed = db.prepare('UPDATE offers SET notify_on_open = 0 WHERE id = ? AND notify_on_open = 1 AND active = 1').run(offer.id);
      if (claimed.changes === 1) created += createCityNotification({ cityId: offer.city_id, eventKey: `offer-opened:${offer.id}`, type: 'offer_opened', title: '🎁 Открылось новое окошко!', message: `В календаре доступен подарок №${offer.door}: ${offer.title}. Загляни посмотреть!`, target: 'calendar' });
      db.exec('COMMIT');
    } catch (error) { try { db.exec('ROLLBACK'); } catch { /* transaction already closed */ } throw error; }
  }
  return created;
}

export function createNotificationsForOpenHolidayTasks() {
  const tasks = db.prepare(`SELECT id, city_id, door, type, title FROM advent_tasks
    WHERE type IN ('photo','wish') AND active = 1 AND datetime(opens_at) <= datetime('now')
      AND (closes_at IS NULL OR datetime(closes_at) >= datetime('now'))`).all() as { id: number; city_id: string; door: number; type: 'photo' | 'wish'; title: string }[];
  let created = 0;
  for (const task of tasks) {
    const isPhoto = task.type === 'photo';
    created += createCityNotification({
      cityId: task.city_id,
      eventKey: `${task.type}-task:${task.id}`,
      type: isPhoto ? 'photo_task' : 'wish_task',
      title: isPhoto ? '📸 Новое фотозадание!' : '💌 Открыто почтовое задание!',
      message: isPhoto
        ? `${task.title} — загляни в «Декабрь в кадре» и сохрани момент своего декабря.`
        : `${task.title} — загляни в «Почту новогодних чудес» и оставь своё пожелание.`,
      target: isPhoto ? 'camera' : 'mail',
    });
  }
  return created;
}

// Backwards-compatible export for existing tests/integrations.
export const createNotificationsForOpenPhotoTasks = createNotificationsForOpenHolidayTasks;

export function getUserNotifications(userId: number, cityId: string) {
  const notifications = db.prepare(`SELECT id, type, title, message, target, read_at, telegram_status, created_at
    FROM notifications n WHERE n.user_id = ? AND n.city_id = ? AND n.read_at IS NULL
      AND NOT (n.type IN ('wish_received', 'editorial_wish_received') AND EXISTS (SELECT 1 FROM partners p WHERE p.city_id = n.city_id AND p.telegram_id = substr((SELECT telegram_id FROM users WHERE id = n.user_id), instr((SELECT telegram_id FROM users WHERE id = n.user_id), ':') + 1) AND p.active = 1 AND COALESCE(p.status, 'active') = 'active' AND p.role IN ('partner','organizer')))
    ORDER BY created_at DESC, id DESC LIMIT 30`).all(userId, cityId) as {
      id: number; type: string; title: string; message: string; target: NotificationTarget;
      read_at: string | null; telegram_status: string; created_at: string;
    }[];
  const counts = db.prepare(`SELECT target, COUNT(*) AS count FROM notifications n
    WHERE user_id = ? AND city_id = ? AND read_at IS NULL
      AND NOT (n.type IN ('wish_received', 'editorial_wish_received') AND EXISTS (
        SELECT 1 FROM partners p WHERE p.city_id = n.city_id
          AND p.telegram_id = substr((SELECT telegram_id FROM users WHERE id = n.user_id),
            instr((SELECT telegram_id FROM users WHERE id = n.user_id), ':') + 1)
          AND p.active = 1 AND COALESCE(p.status, 'active') = 'active'
          AND p.role IN ('partner', 'organizer')
      )) GROUP BY target`).all(userId, cityId) as { target: NotificationTarget; count: number }[];
  return {
    notifications,
    unread: counts.reduce((sum, row) => sum + row.count, 0),
    unreadByTarget: { camera: counts.find((row) => row.target === 'camera')?.count ?? 0, mail: counts.find((row) => row.target === 'mail')?.count ?? 0 },
  };
}

export function markUserNotificationRead(userId: number, cityId: string, notificationId: number) {
  return db.prepare(`UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
    WHERE id = ? AND user_id = ? AND city_id = ?`).run(notificationId, userId, cityId).changes === 1;
}
