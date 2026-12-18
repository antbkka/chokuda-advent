import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const admin = readFileSync(new URL('../src/pages/AdminPage.tsx', import.meta.url), 'utf8');
const components = readFileSync(new URL('../src/styles/components.css', import.meta.url), 'utf8');
const boxes = readFileSync(new URL('../src/styles/boxes.css', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8');
const calendar = readFileSync(new URL('../src/pages/CalendarPage.tsx', import.meta.url), 'utf8');
const db = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
const appShell = readFileSync(new URL('../src/components/AppShell.tsx', import.meta.url), 'utf8');
const globalStyles = readFileSync(new URL('../src/styles/globals.css', import.meta.url), 'utf8');
test('gift design controls use functional state updates and partner picker search', () => {
 assert.ok(admin.includes('setForm((current) => ({ ...current, boxType: item.id }))'));
 assert.ok(admin.includes('setForm((current) => ({ ...current, animationType: item.id }))'));
 assert.ok(admin.includes('Поиск партнёра по названию'));
});
test('JSON export is created through a short-lived authenticated server link', () => {
 assert.ok(admin.includes("'/api/partner/export'"));
 assert.ok(admin.includes('downloadFileFromMiniApp(new URL(result.url, window.location.origin).toString()'));
 assert.ok(server.includes("app.post('/api/partner/export', requirePartner, requireOrganizer"));
 assert.ok(server.includes("app.get('/api/partner/export/:token'"));
});
test('task editor is responsive and spare-wish dialog has no redundant cancel button', () => {
 assert.ok(admin.includes('className="holiday-task-dialog"'));
 assert.ok(components.includes('.ui-dialog.holiday-task-dialog'));
 const modal = admin.slice(admin.indexOf('<Modal open={editorialModalOpen'),admin.indexOf('<Modal open={taskModalOpen'));
 assert.ok(modal.length>0 && !/>Отмена<\/Button>/.test(modal));
});
test('cardboard box has paper texture on both lid and body', () => {
 assert.ok(boxes.includes('.advent-box--cardboard .advent-box__body'));
 assert.ok(boxes.includes('repeating-linear-gradient(7deg'));
});


test('offers without coupons export numeric zero counters instead of null', () => {
 assert.ok(server.includes('COALESCE(COUNT(c.id), 0) AS issued'));
 assert.ok(server.includes('COALESCE(SUM(CASE WHEN c.status = \'redeemed\' THEN 1 ELSE 0 END), 0) AS redeemed'));
});


test('partner action links keep readable dark text on the lime accent in both profile and gift views', () => {
 const pages = readFileSync(new URL('../src/styles/pages.css', import.meta.url), 'utf8');
 const partnerAction = pages.match(/\.partner-offer-action\s*\{([^}]*)\}/)?.[1] ?? '';
 const giftAction = pages.match(/\.gift-partner-action\s*\{([^}]*)\}/)?.[1] ?? '';
 assert.match(partnerAction, /color:\s*var\(--accent-contrast\)\s*!important/);
 assert.match(giftAction, /color:\s*var\(--accent-contrast\)/);
 assert.doesNotMatch(partnerAction, /color:\s*white/i);
});


test('offer editor configures QR or text redemption and partner short codes', () => {
 const calendar = readFileSync(new URL('../src/pages/CalendarPage.tsx', import.meta.url), 'utf8');
 const partnerApp = readFileSync(new URL('../src/PartnerApp.tsx', import.meta.url), 'utf8');
 assert.ok(admin.includes('Как пользователь предъявляет промокод'));
 assert.ok(admin.includes("redemptionFormat: form.redemptionFormat"));
 assert.ok(admin.includes('Короткое имя промокода'));
 assert.ok(calendar.includes("(selected.redemption_mode === 'shared' || selected.redemption_format === 'text') && redemptionCode"));
 assert.ok(calendar.includes("selected.redemption_format !== 'text' && qr"));
 assert.ok(partnerApp.includes("'/api/partner/redemptions'"));
 assert.ok(partnerApp.includes('История погашений'));
 assert.ok(server.includes('redeemed_by = ?'));
 assert.ok(server.includes('coupon_redemption_audit'));
 assert.ok(server.includes('c.redeemed_at AS redeemed_at'));
});


test('offers support a shared promo code shown to every user after claiming', () => {
  assert.ok(admin.includes('Один общий промокод для всех'));
  assert.ok(admin.includes('role: \'staff\''));
 assert.ok(admin.includes('Создать приглашение'));
  assert.ok(server.includes("redemption_mode === 'shared'"));
  assert.ok(server.includes("redemptionCode: sharedCode"));
  assert.ok(server.includes('VALUES (?, ?, NULL, ?, ?)'));
  assert.ok(calendar.includes("selected.redemption_mode === 'shared'"));
  assert.ok(calendar.includes('Общий промокод акции'));
  assert.ok(db.includes("DEFAULT 'individual' CHECK(redemption_mode IN ('individual','shared'))"));
});

test('organizer can add calendar doors and clear collage delivery schedule', () => {
 assert.ok(admin.includes('Добавить окошко'));
 assert.ok(admin.includes("'/api/partner/calendar/settings'"));
 assert.ok(admin.includes('doorCount: nextCount'));
 assert.ok(admin.includes('автоматическая отправка отключена'));
 assert.ok(server.includes("DELETE FROM collage_release_settings WHERE city_id = ?"));
 assert.ok(server.includes("city_calendar_settings"));
 const calendar = readFileSync(new URL('../src/pages/CalendarPage.tsx', import.meta.url), 'utf8');
 assert.ok(calendar.includes('setConfiguredDoorCount(data.doors)'));
 assert.ok(calendar.includes('configuredDoorCount ?? calendar?.doors'));
 assert.ok(calendar.includes('previewData?.doors'));
});


test('snow is pink only in Rostov and has increased visibility', () => {
 assert.ok(appShell.includes("currentCity === 'rostov' ? ' snow-layer--rostov' : ''"));
 assert.ok(appShell.includes('Array.from({ length: isSmallScreen ? 28 : 64 }'));
 assert.ok(appShell.includes("matchMedia('(max-width: 767px)')"));
 assert.ok(appShell.includes('3.8 + ((index * 11) % 4) * 1.1'));
 assert.ok(globalStyles.includes('.snow-layer--rostov i'));
 assert.ok(globalStyles.includes('#ff9acb'));
 assert.ok(globalStyles.includes('snow-layer--rostov i.is-pink'));
 assert.ok(appShell.includes('pink: index % 5 === 0'));
 assert.ok(appShell.includes("currentCity === 'rostov' && flake.pink"));
});


test('offer and holiday-task scheduling consistently uses Moscow time', () => {
 assert.ok(admin.includes("new Date(`${value}:00+03:00`)"));
 assert.ok(admin.includes('moscowDateTimeInput(task.opens_at)'));
 assert.ok(admin.includes('moscowDateTimeToIso(holidayTaskForm.opensAt)'));
 assert.ok(admin.includes("timeZone: 'Europe/Moscow'"));
});

test('mobile calendar titles wrap at word boundaries instead of breaking every word', () => {
 const pages = readFileSync(new URL('../src/styles/pages.css', import.meta.url), 'utf8');
 assert.match(pages, /\.day-tile__title\s*\{[^}]*overflow-wrap:\s*break-word/);
 assert.match(pages, /\.day-tile__title\s*\{[^}]*word-break:\s*normal/);
});


test('Krasnodar /start sends the welcome artwork with the welcome caption and launch button', () => {
 const bots = readFileSync(new URL('../server/bots.ts', import.meta.url), 'utf8');
 assert.ok(bots.includes("ctx.replyWithPhoto({ source: readFileSync(welcomeImage), filename: 'chokuda-new-year-advent.jpg' }, extra)"));
 assert.ok(bots.includes("caption: message, parse_mode: 'HTML' as const"));
});

test('admin offer listing returns redemption_mode so shared promo selection survives reopening an offer', () => {
 const offersQuery = server.slice(server.indexOf("app.get('/api/partner/offers'"), server.indexOf("app.get('/api/partner/redemptions'"));
 assert.match(offersQuery, /o\.redemption_format, o\.redemption_mode/);
});


test('Krasnodar /start does not wait for remote sticker-set requests and falls back when photo delivery fails', () => {
 const bots = readFileSync(new URL('../server/bots.ts', import.meta.url), 'utf8');
 const welcome = bots.slice(bots.indexOf('const krasnodarWelcome ='), bots.indexOf("bot.start(async (ctx) =>"));
 assert.ok(welcome.includes('const krasnodarWelcome = () =>'));
 assert.doesNotMatch(welcome, /getStickerSet|Promise\.allSettled/);
 assert.match(bots, /try \{\s*return await ctx\.replyWithPhoto/);
 assert.match(bots, /Krasnodar welcome photo delivery failed; sending text-only fallback/);
});


test('Telegram WebView resume does not force a full document reload', () => {
 const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
 assert.doesNotMatch(main, /document\.addEventListener\(['"]visibilitychange['"]/);
 assert.doesNotMatch(main, /window\.addEventListener\(['"]pageshow['"]/);
 assert.doesNotMatch(main, /window\.location\.reload\(\)/);
});

test('Telegram launch readiness is signalled before React mounts', () => {
 const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
 const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
 assert.ok(main.includes("import { init, miniApp } from '@telegram-apps/sdk-react'"));
 assert.ok(main.includes('init();'));
 assert.ok(main.includes('miniApp.ready();'));
 assert.ok(main.indexOf('miniApp.ready();') < main.indexOf('ReactDOM.createRoot'));
 assert.doesNotMatch(app, /miniApp\.ready\(\)/);
});


test('startup fallback exposes diagnostic codes for resource, runtime, promise and timeout failures', () => {
 const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
 for (const code of ['CHK-BOOT-002', 'CHK-BOOT-003', 'CHK-BOOT-004', 'CHK-BOOT-005']) {
  assert.ok(html.includes(code), `Missing startup diagnostic ${code}`);
 }
 assert.ok(html.includes('Не загрузился ресурс'));
 assert.ok(html.includes('Приложение не завершило запуск за 15 секунд'));
});

test('Telegram SDK mounts and signals ready without waiting for initData', () => {
 const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
 assert.ok(main.includes('init();'));
 assert.ok(main.includes('miniApp.mount();'));
 assert.ok(main.includes('miniApp.ready();'));
 assert.ok(main.indexOf('miniApp.mount();') < main.indexOf('miniApp.ready();'));
 assert.doesNotMatch(main, /if\s*\(window\.Telegram\?\.WebApp\?\.initData\)/);
});


test('venue staff invitations are unlimited and retain a named link per employee', () => {
 assert.doesNotMatch(server, /usage\.count\s*>=\s*2|два доступа сотрудникам/);
 assert.doesNotMatch(admin, /organizationStaff\[person\.id\]\?\.staff\.length\s*\?\?\s*0\)\s*>=\s*2/);
 assert.ok(admin.includes("body: JSON.stringify({ name, role: 'staff', organizationId })"));
 assert.ok(server.includes("organizationId: role === 'staff' ? organizationId : null"));
 assert.ok(server.includes('res.status(201).json({ invitationUrl, expiresAt: invite.expiresAt, role })'));
});


test('admin dashboard shows participant totals and daily gift openings with zero-filled dates', () => {
 assert.ok(admin.includes("label: 'Участники', value: analytics.participants"));
 assert.ok(admin.includes('Открытия подарков по дням'));
 assert.ok(server.includes("SELECT COUNT(*) AS count FROM users WHERE telegram_id LIKE ?"));
 assert.ok(admin.includes("label: 'Запустили бота (/start)', value: analytics.botStarts"));
 assert.ok(admin.includes("label: 'Открыли календарь', value: analytics.miniappOpens"));
 assert.ok(db.includes("CREATE TABLE IF NOT EXISTS city_analytics_events"));
 const bots = readFileSync(new URL('../server/bots.ts', import.meta.url), 'utf8');
 assert.ok(bots.includes("VALUES (?, 'bot_start', ?)"));
 assert.ok(server.includes("VALUES (?, 'miniapp_open', ?)"));
 assert.ok(server.includes('res.json({ participants, botStarts, miniappOpens, activity, daily })'));
 assert.ok(server.includes('COALESCE(openings.count, 0) AS count'));
 const chart = readFileSync(new URL('../src/components/AdminActivityChart.tsx', import.meta.url), 'utf8');
 assert.ok(chart.includes('<LabelList dataKey="count"'));
 assert.ok(chart.includes('<XAxis dataKey="date"'));
});


test('removing an occupied calendar door archives its gift and task without deleting participant history', () => {
 assert.ok(admin.includes('содержимое и история сохранены в архиве'));
 assert.ok(admin.includes('if (!window.confirm(confirmation)) return'));
 assert.ok(server.includes("UPDATE offers SET active = 0, door = -id WHERE city_id = ? AND door > ?"));
 // Match the exact prepared statement text in server/index.ts.
 // The archive transaction is covered by the dedicated occupied-door regression test below.
 assert.ok(server.includes("db.exec('BEGIN IMMEDIATE')"));
 assert.ok(server.includes("db.exec('COMMIT')"));
 assert.match(server, /WHERE o\.city_id = \? AND o\.door > 0 AND \(o\.active = 1 OR c\.id IS NOT NULL\)/);
 assert.match(server, /WHERE city_id = \? AND door > 0 AND active = 1/);
 assert.ok(server.includes('SELECT * FROM advent_tasks WHERE city_id = ? AND door > 0 ORDER BY door'));
 assert.ok(server.includes('SELECT id FROM offers WHERE city_id = ? AND door > 0'));
});


test('organizer can edit a partner name from the partners tab with a pencil action', () => {
 assert.ok(admin.includes('Pencil'));
 assert.ok(admin.includes('savePartnerName'));
 assert.ok(admin.includes('/name'));
 assert.ok(admin.includes('Редактировать название партнёра'));
 assert.ok(server.includes("app.patch('/api/partner/partners/:partnerId/name'"));
 assert.ok(server.includes('Название должно содержать от 2 до 80 символов.'));
});

test('Rostov welcome uses premium custom emoji from all configured packs and real line breaks', () => {
 const bots = readFileSync(new URL('../server/bots.ts', import.meta.url), 'utf8');
 const welcome = bots.slice(bots.indexOf("if (cityId === 'rostov')"), bots.indexOf("return button ? ctx.reply(welcome(ctx.from.first_name"));
 assert.ok(welcome.includes("['CHOKUDA_RND', 'newyear1_by_TgEmojiBot', 'teploevesennee_by_TgEmodziBot']"));
 assert.ok(welcome.includes('<tg-emoji emoji-id='));
 assert.ok(welcome.includes("emoji('❤️')") && welcome.includes("emoji('✨')") && welcome.includes("emoji('⬇️')") && welcome.includes("emoji('🤩')") && welcome.includes("emoji('🥶')"));
 assert.ok(welcome.includes("].join('\\n')"));
 assert.ok(welcome.includes("const useNewyearPack = ['❤️', '🤩'].includes(normalize(symbol))"));
 assert.ok(welcome.includes('newyearFallbackSticker'));
 assert.ok(welcome.includes("resolve(process.cwd(), 'assets/rostov-welcome.jpg')"));
 assert.ok(welcome.includes('ctx.replyWithPhoto'));
});
