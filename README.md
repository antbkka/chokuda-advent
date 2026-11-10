# CHOKUDA — городской адвент-календарь

CHOKUDA объединяет Telegram Mini App и два городских бота — Ростов-на-Дону и Краснодар — в одном Node.js-сервисе. Общая SQLite-база хранит данные с изоляцией по `city_id`; пользовательские фото и итоговые коллажи хранятся отдельными файлами в `PHOTO_STORAGE_PATH`, а в базе находятся только метаданные и относительные пути.

Для резервного копирования сохраняйте SQLite-файл и каталог фотографий вместе. В Docker они находятся в постоянном volume `chokuda_data`, который монтируется в `/app/data`. Не удаляйте этот volume при обычном обновлении приложения.

## Run locally

Requirements: Node.js 22.20 or newer.

1. Install locked dependencies: `npm ci`
2. Copy `.env.example` to `.env` and configure the Telegram bot tokens and the four superadmin Telegram IDs.
3. Start the frontend and API: `npm run dev`
4. Open `http://127.0.0.1:5173/rostov` or `http://127.0.0.1:5173/krasnodar`.

The screens require Telegram `initData` for real user and staff access. Participant photos are captured in the Mini App camera (Telegram chat-photo upload is intentionally not a second upload path). Photo upload supports up to 10 MB; the API and reverse proxy request-body limits are sized for base64 JSON transport. For a visual walkthrough without Telegram, open the development-only preview routes:

- `/preview/calendar`
- `/preview/admin`
- `/preview/partner`

Preview fixtures (24 offers, 3 partners and 20 users) are served only by the frontend development build. They are not written to SQLite and are not included in production routes. Use `/preview/calendar`, `/preview/admin` and `/preview/partner` for the clearly labelled visual walkthrough; no real Telegram IDs or tokens are used.

To test inside Telegram without purchasing a domain, run `npm run dev`. It starts/reuses the local API and Vite app, then exposes Vite through a temporary HTTPS tunnel and prints the city links. Keep that terminal open while testing. `npm run dev:telegram` is an equivalent explicit command. See `.env.example` for city bot tokens and required IDs. Do not share a temporary tunnel address or use real coupon data while it is active.

For an opt-in local SQLite dataset, run `npm run seed:demo`. The command sets `DEMO_SEED=1`, creates only `demo:*` users and `demo_` partners, and never runs during API startup. Use it only with a disposable local database; it does not delete existing records.

## Docker (local and VPS preparation)

The Docker setup runs the existing monolithic Node service (Mini App static files, API, Rostov bot and Krasnodar bot) behind Nginx. SQLite and uploaded photos are persisted together in the named `chokuda_data` volume. The bundled Nginx configuration is an HTTP reverse proxy for local use; it is **not** a public HTTPS/TLS setup. Telegram Mini Apps and Web App buttons require a public HTTPS URL.

1. Copy `.env.example` to `.env`.
2. Set `BOT_TOKEN_ROSTOV`, `BOT_TOKEN_KRASNODAR`, and `SUPER_ADMIN_TELEGRAM_IDS_ROSTOV` and `SUPER_ADMIN_TELEGRAM_IDS_KRASNODAR`. Keep tokens private.
3. Build and start: `docker compose up --build -d`.
4. Check logs: `docker compose logs -f chokuda`.
5. Open the local app at `http://127.0.0.1:8080/rostov` or `http://127.0.0.1:8080/krasnodar` for browser-level checks.

For a temporary Telegram test, expose the local Nginx port with an HTTPS tunnel (for example, `cloudflared tunnel --url http://127.0.0.1:8080`), put the resulting HTTPS origin in `PUBLIC_APP_URL`, restart the app container (`docker compose up -d --force-recreate chokuda`), and configure the same city-specific paths in BotFather. A tunnel URL is temporary and must not be used as the customer's permanent production URL. For the VPS, place TLS termination in front of this stack (or extend the Nginx configuration with managed certificates) before configuring Telegram.

`docker compose down` stops the stack but preserves `chokuda_data`. **Do not use `docker compose down -v` on a database containing customer data**: it deletes the persistent volume. Back up the SQLite database and photo files together.

The compose file expects `.env` to exist. It is intentionally not included in source archives; create it from `.env.example`.

## Telegram administrator access

Put up to four numeric Telegram user IDs in `SUPER_ADMIN_TELEGRAM_IDS_ROSTOV` and `SUPER_ADMIN_TELEGRAM_IDS_KRASNODAR`, separated by commas. The parser also tolerates whitespace, semicolons, pipes and quoted list entries. Get your Telegram ID with `/id` in the appropriate city bot, then restart the API (`npm run dev` or `npm run dev:api`). The API verifies Telegram `initData` with the token for the city in the request and provisions the organizer record automatically. It never sends the ID list to the frontend.

Required runtime settings are documented in [`.env.example`](.env.example): both bot tokens, public HTTPS Mini App origin, database path, `PHOTO_STORAGE_PATH`, wish scheduler/retry controls, and notification delivery controls. New open photo/mail tasks create idempotent participant notifications; wish submissions and photo uploads create moderation alerts for active city administrators; the app displays unread popups/badges and each city bot attempts an inline Web App message. A user must have opened the relevant bot before Telegram can message them. Delivery failures are stored separately; permanent blocked/chat-not-found responses are marked skipped while in-app notifications remain available. In a test deployment, persist the complete `/app/data` directory (the supplied Compose file does this with `chokuda_data`) and verify write permissions before starting the API. Start the API and frontend with `npm run dev`; configure each bot's Mini App URL to the same public origin, using the city-specific paths generated by the application.

Both `BOT_TOKEN_ROSTOV` and `BOT_TOKEN_KRASNODAR` are required for Telegram authentication in their respective cities. If a city token is missing, its Mini App cannot verify Telegram signatures and will not grant admin access.

## Screens

- Calendar: `/rostov` or `/krasnodar`
- Organizer workspace: `/:city/admin`
- Partner workspace: `/:city/partner`

The admin workspace supports offer editing, image uploads (PNG, JPEG or WebP up to 2 MB), publishing, JSON export, partner/team management and day reordering. Mail and photo tasks are created in their own admin sections. Submitted wishes and photos start in moderation; photos stay hidden from participant albums and collages until approved. Moderation alerts are sent to active city administrators. The partner workspace shows assigned promo codes and redemption statistics. Partner access is assigned through single-use Telegram deep-link invitations generated in the admin workspace. Invitations expire after 24 hours. City administrators can invite partners. Additional administrators are configured only through the city-specific environment variables.

## Theme tokens

The interface uses CSS custom properties in `src/styles/tokens.css`. Components consume the tokens rather than embedding color values.

| Token | Light | Dark |
| --- | --- | --- |
| `--bg-primary` | `#FFF8EE` | `#171717` |
| `--bg-secondary` | `#FFFFFF` | `#242424` |
| `--bg-elevated` | `#FFFFFF` | `#303030` |
| `--text-primary` | `#111111` | `#FFF8EE` |
| `--text-secondary` | `#655E57` | `#C4BDB4` |
| `--accent` | `#D6F34A` | `#D6F34A` |
| `--accent-pink` | `#F2A0E5` | `#F2A0E5` |
| `--accent-warm` | `#EADCCB` | `#594D40` |
| `--border-subtle` | `#EADCCB` | `#3B3835` |

Headings use local Unbounded variable fonts; interface text uses local Manrope variable fonts. Cyrillic and Latin subsets ship with the app to avoid a third-party font request. Both fonts are licensed under SIL Open Font License; license files are in `public/fonts`.

Theme follows Telegram Mini Apps `colorScheme` and updates on Telegram's `themeChanged` event; regular browsers use `prefers-color-scheme` as a fallback. The seasonal switch controls snowfall; motion and snow honor `prefers-reduced-motion`.

## UI preview placeholders

Capture the preview routes at mobile and desktop widths when adding product screenshots:

- Calendar — `/preview/calendar`
- Admin — `/preview/admin`
- Partner — `/preview/partner`

## Useful commands

- `npm run build` — TypeScript checks and optimized production build
- `npm run seed:demo` — explicitly seed disposable local SQLite with demo users, partners, offers and coupons
- `npm run preview` — serve the production frontend locally
- `npm run dev` — API, Vite and temporary HTTPS tunnel for Telegram testing
- `npm run dev:telegram` — same tunnel workflow explicitly

The production build serves the frontend and API from the same origin. Configure a public HTTPS URL and Telegram bot Mini App settings only when you are ready to deploy; deployment is intentionally not part of the local setup.


## Staff invitations and holiday moderation

Open **Admin → Партнёры**, enter the invited person's display name, choose **Партнёр** or (senior admins only) **Младший администратор**, and create an invitation. Use **Отправить в Telegram** to open Telegram's share chooser with the link ready to send. The invitation is city-scoped, expires after 24 hours and can be redeemed once by opening the receiving city's bot. A Telegram ID or manually created password is not needed.

The admin workspace separates partners from administrators. Only the four Telegram IDs configured for a city receive administrator privileges; all invited team members are partners. Mail and photo tasks are configured in the corresponding admin sections rather than inside gift editing. New wishes and photos are held for manual moderation; moderation notifications are routed to active city administrators, not delivered as participant messages. A photo is available to the participant album and final collage only after approval.


### Коллажи: скачивание из Telegram Mini App

Итоговый фотоколлаж формируется 31 декабря в 12:00 по московскому времени как один PDF на участника; каждая принятая фотография становится отдельной страницей 100×150 мм (300 dpi). Исходные фотографии удаляются только после успешного сохранения PDF, а PDF автоматически удаляется через 30 дней. Для рендера в Docker используются ImageMagick + librsvg и встроенные шрифты CHOKUDA.

Для штатного скачивания используется `Telegram.WebApp.downloadFile` (Bot API 8.0+). Сервер отдаёт временную подписанную HTTPS-ссылку со сроком действия 5 минут и заголовками `Content-Disposition` и `Access-Control-Allow-Origin`. Для подписи можно задать отдельный `COLLAGE_DOWNLOAD_SECRET`; если он не задан, используется токен соответствующего городского бота. В production обязательно задайте `PUBLIC_APP_URL` с HTTPS.

## Collage PDF export

The final artifact is one multi-page PDF per participant. Every accepted photo becomes a separate 100×150 mm page rendered at 300 dpi from the city-specific SVG template. ImageMagick + librsvg rasterize the SVG pages, and the server assembles the JPEG pages into a print-sized PDF.

- Delivery is scheduled for December 31 at 12:00 in each city's configured timezone.
- Original uploads are deleted only after the PDF is rendered and its database record is saved.
- Failed Telegram deliveries are retried from the saved PDF; source photos are not needed for retries.
- PDFs are retained for 30 days and then automatically removed.
- The participant and organizer Mini App views preview and download the PDF through short-lived signed URLs.

