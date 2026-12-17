import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';

const root = mkdtempSync(resolve(tmpdir(), 'chokuda-notifications-'));
process.env.DATABASE_PATH = resolve(root, 'notifications.sqlite');
process.env.PUBLIC_APP_URL = 'https://chokuda.example';
process.env.NOTIFICATION_RETRY_MINUTES = '1';
process.env.NOTIFICATION_MAX_ATTEMPTS = '3';
process.env.DISABLE_TELEGRAM_BOTS = '1';

const { db, ensureUser } = await import('../server/db.js');
const { createCityNotification, createUserNotification, createStaffModerationNotification, createNotificationsForOpenPhotoTasks, createNotificationsForOpenedOffers, getUserNotifications, markUserNotificationRead } = await import('../server/notifications.js');
const { deliverApprovedWishes, deliverPendingNotifications, registerDeliveryBot } = await import('../server/bots.js');

const rostovUser = ensureUser('rostov:501', 'Rostov');
const secondRostovUser = ensureUser('rostov:502', 'Rostov 2');
const krasnodarUser = ensureUser('krasnodar:601', 'Krasnodar');
const delivered: { city: string; chatId: string; message: string; extra?: Record<string, unknown> }[] = [];

function mockBot(city: string, fail = false) {
  return { telegram: {
    sendMessage: async (chatId: string, message: string, extra?: Record<string, unknown>) => {
      if (fail) throw new Error('MOCK_SEND_FAILED');
      delivered.push({ city, chatId, message, extra });
      return { message_id: delivered.length };
    },
    sendPhoto: async () => ({ message_id: 1 }),
  } };
}

 test('notification events are idempotent and isolated by user and city', () => {
  assert.equal(createUserNotification({ userId: rostovUser.id, cityId: 'rostov', eventKey: 'manual-photo-task:1', type: 'photo_task', title: 'Новое фотозадание', message: 'Сделай фото', target: 'camera' }), true);
  assert.equal(createUserNotification({ userId: rostovUser.id, cityId: 'rostov', eventKey: 'manual-photo-task:1', type: 'photo_task', title: 'Новое фотозадание', message: 'Сделай фото', target: 'camera' }), false);
  assert.equal(createCityNotification({ cityId: 'krasnodar', eventKey: 'new-wish:1', type: 'wish_received', title: 'Новое письмо', message: 'Привет', target: 'mail' }), 1);
  assert.equal(getUserNotifications(rostovUser.id, 'rostov').unreadByTarget.camera, 1);
  assert.equal(getUserNotifications(secondRostovUser.id, 'rostov').unread, 0);
  assert.equal(getUserNotifications(krasnodarUser.id, 'krasnodar').unreadByTarget.mail, 1);
  assert.equal(getUserNotifications(krasnodarUser.id, 'rostov').unread, 0);
});

test('newly opened photo tasks create one notification for registered users in that city', () => {
  db.prepare("INSERT INTO advent_tasks(city_id, door, type, title, description, active, opens_at) VALUES ('rostov', 22, 'photo', 'Первый кадр', '', 1, '2020-12-01T00:00:00Z')").run();
  const created = createNotificationsForOpenPhotoTasks();
  assert.equal(created, 2);
  assert.equal(createNotificationsForOpenPhotoTasks(), 0);
  assert.equal(getUserNotifications(rostovUser.id, 'rostov').unreadByTarget.camera, 2);
  assert.equal(getUserNotifications(krasnodarUser.id, 'krasnodar').unread, 1);
});

test('newly opened scheduled offers notify city participants once', () => {
  const offer = db.prepare("INSERT INTO offers(city_id, door, title, description, opens_at, active, notify_on_open) VALUES ('rostov', 25, 'Секретный подарок', 'Описание', '2020-12-01T00:00:00Z', 1, 1) RETURNING id").get() as { id: number };
  assert.equal(createNotificationsForOpenedOffers(), 2);
  assert.equal(createNotificationsForOpenedOffers(), 0);
  const row = db.prepare("SELECT type, target, title, message FROM notifications WHERE event_key = ? AND city_id = 'rostov'").get(`offer-opened:${offer.id}`) as { type: string; target: string; title: string; message: string };
  assert.equal(row.type, 'offer_opened'); assert.equal(row.target, 'calendar');
  assert.match(row.title, /Открылось новое окошко/); assert.match(row.message, /Секретный подарок/);
  assert.equal((db.prepare('SELECT notify_on_open FROM offers WHERE id = ?').get(offer.id) as { notify_on_open: number }).notify_on_open, 0);
});

test('Telegram notification delivery uses the correct city bot and Web App destination', async () => {
  createUserNotification({ userId: rostovUser.id, cityId: 'rostov', eventKey: 'mail:new:501', type: 'wish_received', title: 'Тебе пришло письмо', message: 'Новогоднее пожелание', target: 'mail' });
  createUserNotification({ userId: krasnodarUser.id, cityId: 'krasnodar', eventKey: 'camera:new:601', type: 'photo_task', title: 'Новое фотозадание', message: 'Сделай фото', target: 'camera' });
  registerDeliveryBot('rostov', mockBot('rostov'));
  registerDeliveryBot('krasnodar', mockBot('krasnodar'));
  const result = await deliverPendingNotifications();
  assert.equal(result.sent, 8);
  assert.equal(result.failed, 0);
  assert.ok(delivered.some((item) => item.city === 'rostov' && item.chatId === '501' && item.message.includes('Новогоднее пожелание')));
  assert.ok(delivered.some((item) => item.city === 'krasnodar' && item.chatId === '601'));
  const serialized = JSON.stringify(delivered.map((item) => item.extra));
  assert.match(serialized, /rostov\/holiday/);
  assert.match(serialized, /krasnodar\/camera/);
  assert.equal((await deliverPendingNotifications()).sent, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE telegram_status = 'sent'").get() as { count: number }).count, 8);
});

test('moderation alerts go to active city administrators, while participant wishes never go to staff', async () => {
  db.prepare("INSERT INTO partners(city_id, name, username, password_hash, telegram_id, role, active, status) VALUES ('rostov', 'Senior admin', 'senior-admin-test', 'telegram-only', '5901', 'organizer', 1, 'active')").run();
  db.prepare("INSERT INTO partners(city_id, name, username, password_hash, telegram_id, role, active, status) VALUES ('rostov', 'Second city admin', 'second-city-admin-test', 'telegram-only', '5902', 'organizer', 1, 'active')").run();
  const senior = ensureUser('rostov:5901', 'Senior admin');
  const secondAdmin = ensureUser('rostov:5902', 'Second city admin');

  assert.equal(createCityNotification({ cityId: 'rostov', eventKey: 'participant-mail-not-for-staff', type: 'wish_received', title: 'Тебе пришло письмо', message: 'Участник', target: 'mail' }), 2);
  db.prepare("UPDATE notifications SET telegram_status = 'sent' WHERE event_key = 'participant-mail-not-for-staff'").run();
  assert.equal(createStaffModerationNotification({ cityId: 'rostov', eventKey: 'moderate-wish:test-1', type: 'moderation_wish', title: 'Новое пожелание — нужна модерация', message: 'Проверьте текст', target: 'admin-mail' }), 2);
  assert.equal(createStaffModerationNotification({ cityId: 'rostov', eventKey: 'moderate-photo:test-1', type: 'moderation_photo', title: 'Новая фотография — нужна модерация', message: 'Проверьте снимок', target: 'admin-photos' }), 2);

  createUserNotification({ userId: senior.id, cityId: 'rostov', eventKey: 'legacy-participant-wish', type: 'wish_received', title: 'Тебе пришло письмо', message: 'Старое уведомление', target: 'mail' });
  assert.equal(getUserNotifications(senior.id, 'rostov').notifications.some((item) => item.type === 'wish_received'), false);
  assert.equal(getUserNotifications(senior.id, 'rostov').unread, 2, 'hidden participant mail must not inflate the unread counter');
  assert.equal(getUserNotifications(secondAdmin.id, 'rostov').notifications.every((item) => item.target.startsWith('admin-')), true);

  registerDeliveryBot('rostov', mockBot('rostov'));
  const result = await deliverPendingNotifications();
  assert.equal(result.sent, 4);
  const adminMessages = delivered.filter((item) => item.chatId === '5901' || item.chatId === '5902');
  assert.equal(adminMessages.length, 4);
  assert.ok(adminMessages.every((item) => item.message.includes('нужна модерация')));
  assert.match(JSON.stringify(adminMessages.map((item) => item.extra)), /rostov\/admin\?section=holiday-(mail|photos)/);
});

test('mark-as-read is scoped to the notification owner and city', () => {
  const unread = getUserNotifications(rostovUser.id, 'rostov').notifications;
  const notification = unread.find((item) => item.type === 'photo_task');
  assert.ok(notification);
  assert.equal(markUserNotificationRead(secondRostovUser.id, 'rostov', notification.id), false);
  assert.equal(markUserNotificationRead(rostovUser.id, 'krasnodar', notification.id), false);
  assert.equal(markUserNotificationRead(rostovUser.id, 'rostov', notification.id), true);
  assert.equal(getUserNotifications(rostovUser.id, 'rostov').unreadByTarget.camera, 1);
});

test('approved wish delivery creates a private anonymous inbox item and retries are not blocked by the daily run ledger', async () => {
  const author = ensureUser('krasnodar:602', 'Sender');
  const task = db.prepare("INSERT INTO advent_tasks(city_id, door, type, title, description, active, opens_at) VALUES ('krasnodar', 23, 'wish', 'Пожелание', '', 1, '2020-12-01T00:00:00Z') RETURNING id").get() as { id: number };
  const wish = db.prepare("INSERT INTO wishes(city_id, task_id, author_user_id, message, status, delivery_status) VALUES ('krasnodar', ?, ?, 'Пусть сбудется самое важное!', 'approved', 'pending') RETURNING id").get(task.id, author.id) as { id: number };
  const result = await deliverApprovedWishes(new Date('2026-11-08T12:00:00.000Z'));
  assert.equal(result.sent, 1);
  const assignment = db.prepare('SELECT recipient_user_id FROM wish_assignments WHERE wish_id = ?').get(wish.id) as { recipient_user_id: number };
  assert.notEqual(assignment.recipient_user_id, author.id);
  assert.equal(assignment.recipient_user_id, krasnodarUser.id);
  const received = db.prepare("SELECT message FROM wishes WHERE id = ? AND recipient_user_id = ? AND status = 'delivered'").get(wish.id, krasnodarUser.id) as { message: string };
  assert.equal(received.message, 'Пусть сбудется самое важное!');
  assert.equal(getUserNotifications(krasnodarUser.id, 'krasnodar').notifications.some((item) => item.type === 'wish_received'), true);
  assert.equal((await deliverApprovedWishes(new Date('2026-11-08T12:05:00.000Z'))).sent, 0);
});

test('multiple approved wishes are independently assigned at random and may reach the same participant', async () => {
  const author = secondRostovUser;
  const task = db.prepare("INSERT INTO advent_tasks(city_id, door, type, title, description, active, opens_at) VALUES ('rostov', 24, 'wish', 'Несколько пожеланий', '', 1, '2020-12-01T00:00:00Z') RETURNING id").get() as { id: number };
  const wishIds = ['Первое пожелание для участника', 'Второе пожелание для участника', 'Третье пожелание для участника'].map((message) =>
    (db.prepare("INSERT INTO wishes(city_id, task_id, author_user_id, message, status, delivery_status) VALUES ('rostov', ?, ?, ?, 'approved', 'pending') RETURNING id").get(task.id, author.id, message) as { id: number }).id
  );

  const result = await deliverApprovedWishes(new Date('2026-11-09T12:00:00.000Z'));
  assert.equal(result.sent, 3);
  const assignments = db.prepare(`SELECT wish_id, recipient_user_id FROM wish_assignments WHERE wish_id IN (?, ?, ?)`).all(...wishIds) as { wish_id: number; recipient_user_id: number }[];
  assert.equal(assignments.length, 3);
  assert.ok(assignments.every((item) => item.recipient_user_id === rostovUser.id));
  assert.ok(assignments.every((item) => item.recipient_user_id !== author.id));
  assert.equal((db.prepare("SELECT COUNT(*) AS count FROM wishes WHERE id IN (?, ?, ?) AND status = 'delivered'").get(...wishIds) as { count: number }).count, 3);
  assert.equal((await deliverApprovedWishes(new Date('2026-11-09T12:05:00.000Z'))).sent, 0);
});

test('transient Telegram notification failure remains queued for a later retry', async () => {
  // Drain pending wish notifications created by earlier tests so this test
  // measures only the notification created below.
  registerDeliveryBot('rostov', mockBot('rostov'));
  registerDeliveryBot('krasnodar', mockBot('krasnodar'));
  await deliverPendingNotifications();

  const user = ensureUser('rostov:777', 'Retry');
  createUserNotification({ userId: user.id, cityId: 'rostov', eventKey: 'retry:1', type: 'photo_task', title: 'Новое фотозадание', message: 'Сделай кадр', target: 'camera' });
  registerDeliveryBot('rostov', mockBot('rostov', true));
  const first = await deliverPendingNotifications();
  assert.equal(first.failed, 1);
  const row = db.prepare("SELECT telegram_status, telegram_attempts FROM notifications WHERE user_id = ? AND event_key = 'retry:1'").get(user.id) as { telegram_status: string; telegram_attempts: number };
  assert.equal(row.telegram_status, 'failed');
  assert.equal(row.telegram_attempts, 1);
  db.prepare("UPDATE notifications SET telegram_last_attempt_at = '2000-01-01 00:00:00' WHERE user_id = ? AND event_key = 'retry:1'").run(user.id);
  registerDeliveryBot('rostov', mockBot('rostov'));
  const retry = await deliverPendingNotifications();
  assert.equal(retry.sent, 1);
  assert.equal((db.prepare("SELECT telegram_status FROM notifications WHERE user_id = ? AND event_key = 'retry:1'").get(user.id) as { telegram_status: string }).telegram_status, 'sent');
});

test.after(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});
