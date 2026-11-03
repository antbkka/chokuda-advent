# Advent calendar

Separate Rostov and Krasnodar Telegram Mini Apps with a shared API and SQLite database. Each city has its own bot token, URL path, users, staff, offers and coupons.

## Run locally

Requirements: Node.js 22.20 or newer.

1. Install packages: `npm install`
2. Copy `.env.example` to `.env` and configure the Telegram bot tokens and the four superadmin Telegram IDs.
3. Start the frontend and API: `npm run dev`
4. Open `http://127.0.0.1:5173/rostov` or `http://127.0.0.1:5173/krasnodar`.

The screens require Telegram `initData` for real user and staff access. For a visual walkthrough without Telegram, open the development-only preview routes:

- `/preview/calendar`
- `/preview/admin`
- `/preview/partner`

Preview fixtures (24 offers, 3 partners and 10 users) are served only by the frontend development build. They are not written to SQLite and are not included in production routes.

To test inside Telegram without purchasing a domain, run `npm run dev`. It starts/reuses the local API and Vite app, then exposes Vite through a temporary HTTPS tunnel and prints the city links. Keep that terminal open while testing. `npm run dev:telegram` is an equivalent explicit command. See `.env.example` for city bot tokens and required IDs. Do not share a temporary tunnel address or use real coupon data while it is active.

## Telegram administrator access

Put up to four numeric Telegram user IDs in `SUPER_ADMIN_TELEGRAM_IDS`, separated by commas. The parser also tolerates whitespace, semicolons, pipes and quoted list entries. Get an ID with `/id` in the appropriate city bot, then restart the API (`npm run dev` or `npm run dev:api`). The API verifies Telegram `initData` with the token for the city in the request and provisions the organizer record automatically. It never sends the ID list to the frontend.

Both `BOT_TOKEN_ROSTOV` and `BOT_TOKEN_KRASNODAR` are required for Telegram authentication in their respective cities. If a city token is missing, its Mini App cannot verify Telegram signatures and will not grant admin access.

## Screens

- Calendar: `/rostov` or `/krasnodar`
- Organizer workspace: `/:city/admin`
- Partner workspace: `/:city/partner`

The admin workspace supports offer editing, image uploads (PNG, JPEG or WebP up to 2 MB), publishing, JSON export, partner/team management and day reordering. The partner workspace shows assigned promo codes and redemption statistics. Partner and organizer access is assigned using Telegram IDs; no guest registration form is needed.

## Theme tokens

The interface uses CSS custom properties in `src/styles/tokens.css`. Components consume the tokens rather than embedding color values.

| Token | Light | Dark |
| --- | --- | --- |
| `--bg-primary` | `#F7F8FA` | `#0B0B0F` |
| `--bg-secondary` | `#FFFFFF` | `#14141A` |
| `--bg-elevated` | `#FFFFFF` | `#1C1C24` |
| `--text-primary` | `#1C1C1E` | `#F5F5F7` |
| `--text-secondary` | `#6E6E73` | `#A1A1A6` |
| `--accent` | `#5B8DEF` | `#7AA2FF` |
| `--accent-warm` | `#E8B98A` | `#F0C9A3` |
| `--accent-mint` | `#A8D5C5` | `#B8E0D2` |
| `--border-subtle` | `rgba(0, 0, 0, .06)` | `rgba(255, 255, 255, .08)` |

Theme follows the operating system by default. The header menu switches between system, light and dark appearance and toggles the winter accent/snow. Snow and motion effects honor `prefers-reduced-motion`.

The selected text/accent combinations were checked against WCAG AA contrast ratios: the secondary text is 5.07:1 on white and 7.13:1 on the dark surface; primary button text is at least 5.27:1 against the blue accent. Contrast can vary for translucent decorative surfaces; decorative elements do not carry meaning by color alone.

## UI preview placeholders

Capture the preview routes at mobile and desktop widths when adding product screenshots:

- Calendar — `/preview/calendar`
- Admin — `/preview/admin`
- Partner — `/preview/partner`

## Useful commands

- `npm run dev` — Vite and local API
- `npm run build` — TypeScript checks and optimized production build
- `npm run preview` — serve the production frontend locally
- `npm run dev` — API, Vite and temporary HTTPS tunnel for Telegram testing
- `npm run dev:telegram` — same tunnel workflow explicitly

The production build serves the frontend and API from the same origin. Configure a public HTTPS URL and Telegram bot Mini App settings only when you are ready to deploy; deployment is intentionally not part of the local setup.
