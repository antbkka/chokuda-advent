# CHOKUDA — PDF-открытки

## Поведение

- На странице участника и в административной панели итоговый файл теперь обрабатывается как PDF.
- На каждого участника формируется один PDF; каждая принятая фотография становится отдельной страницей 100×150 мм, растр 1181×1772 px (300 dpi).
- Используются отдельные SVG-шаблоны `server/templates/collage/rostov.svg` и `server/templates/collage/krasnodar.svg`.
- Текст задания, день и дата подставляются из `advent_tasks`; дата форматируется по московскому времени.
- PDF не формируется до 31 декабря 12:00 по часовому поясу города (оба города по умолчанию `Europe/Moscow`).
- Исходные фото отвязываются от записей и удаляются только после успешного рендера PDF и сохранения записи о PDF.
- Если отправка Telegram не удалась, готовый PDF остаётся и scheduler повторяет отправку; исходные фото для повтора не нужны.
- Файлы PDF удаляются через 30 дней, запись переводится в `failed` с причиной истечения срока хранения.

## Runtime

В Docker runtime нужны `imagemagick`, `librsvg2-bin`, `fontconfig`, `fonts-liberation`, `fonts-noto-core`.
Шрифты Manrope и Unbounded для SVG-рендера лежат в `public/fonts/*-cyrillic.ttf` и устанавливаются в системный fontconfig.

В production `.env` проверьте:

```env
COLLAGE_TZ_ROSTOV=Europe/Moscow
COLLAGE_TZ_KRASNODAR=Europe/Moscow
COLLAGE_LAUNCH_HOUR=12
COLLAGE_LAUNCH_MINUTE=0
```

Не заменяйте существующий `.env` файлом `.env.example`: секреты и токены в архив не включены.

## Сборка

```bash
npm ci
npm run build
npm test
```

В Docker зависимости ставятся заново под Linux. Не копируйте локальный `node_modules` с Windows на сервер.
