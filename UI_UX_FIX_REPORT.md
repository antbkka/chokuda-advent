# UI/UX FIX: Исправление адаптивности текста в календарных карточках и профиле

**Дата:** 2026-11-09  
**Статус:** ✅ Завершено

## Выявленные проблемы

### 1. Календарные карточки (`.day-tile`)
- **Проблема:** Текст обрезался (например "Сладкая пауза" → "Слад-кая...", "История для тихого вечера" обрезалась полностью)
- **Причина:** 
  - `hyphens: auto` вызывал неестественные переносы по дефисам
  - `display: -webkit-box; -webkit-line-clamp: 2;` обрезал текст строго по 2 строкам
  - `max-width: 90%` ограничивал ширину
  - Конфликт макета: текст в `grid-row: 2 / 4` конкурировал с подарком в `grid-row: 1 / 3`

### 2. Профиль: подписи статистики (`.metric-card__top`)
- **Проблема:** "Активировано промокодов" → "Активировано про..."
- **Причина:** `text-overflow: ellipsis; white-space: nowrap;` обрезали текст

### 3. Другие элементы с обрезанием
- `.header-account__name`: `text-overflow: ellipsis; white-space: nowrap;`
- `.admin-sidebar__account strong`: `overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`
- `.activity-row strong`: `overflow: hidden; text-overflow: ellipsis;`
- `.camera-topbar > div strong`: `overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`

## Внесённые изменения

### 1. **src/styles/brand.css**

#### Изменение 1: Переработка сетки `.day-tile`
```css
/* ДО */
.day-tile { 
  display: grid; 
  grid-template-columns: 1fr auto; 
  grid-template-rows: auto 1fr auto; 
  /* ... */
}

/* ПОСЛЕ */
.day-tile { 
  display: grid; 
  grid-template-columns: 1fr auto; 
  grid-template-rows: auto auto 1fr;  /* Добавлена пустая строка для подарка */
  /* ... */
}
```

#### Изменение 2: Исправление `.day-tile__title`
```css
/* ДО */
.day-tile__title { 
  grid-column: 1; 
  grid-row: 2 / 4; 
  hyphens: auto;  /* УДАЛЕНО */
  /* ... */
}

/* ПОСЛЕ */
.day-tile__title { 
  grid-column: 1; 
  grid-row: 2 / 4; 
  overflow-wrap: break-word;  /* Естественный перенос */
  word-break: break-word;     /* Более мягкий перенос */
  /* ... */
}
```

#### Изменение 3: Явное расположение `.day-tile__box`
```css
/* ДОБАВЛЕНО */
.day-tile__box { 
  grid-column: 2; 
  grid-row: 1 / 3;  /* Занимает две верхних ячейки */
  align-self: start; 
}
```

#### Изменение 4: Обновление `.day-tile__backlog`
```css
/* ДО */
.day-tile__backlog { 
  grid-row: 3; 
  /* ... */
}

/* ПОСЛЕ */
.day-tile__backlog { 
  grid-row: 4;  /* Смещено вниз из-за новой сетки */
  /* ... */
}
```

#### Изменение 5: Исправление `.metric-card__top > span:first-child`
```css
/* ДО */
.metric-card__top > span:first-child { 
  overflow: hidden; 
  text-overflow: ellipsis; 
  white-space: nowrap; 
}

/* ПОСЛЕ */
.metric-card__top > span:first-child { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

#### Изменение 6: Исправление `.activity-row small`
```css
/* ДО */
.activity-row small { 
  overflow: hidden; 
  text-overflow: ellipsis; 
  white-space: nowrap; 
}

/* ПОСЛЕ */
.activity-row small { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

### 2. **src/styles/pages.css**

#### Удаление обрезания текста в `.day-tile__title`
```css
/* ДО */
.day-tile__title { 
  display: -webkit-box; 
  max-width: 90%; 
  overflow: hidden; 
  -webkit-box-orient: vertical; 
  -webkit-line-clamp: 2; 
}

/* ПОСЛЕ */
.day-tile__title { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

#### Исправление `.header-account__name`
```css
/* ДО */
.header-account__name { 
  overflow: hidden; 
  text-overflow: ellipsis; 
  white-space: nowrap; 
}

/* ПОСЛЕ */
.header-account__name { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

#### Исправление `.admin-sidebar__account strong`
```css
/* ДО */
.admin-sidebar__account strong { 
  overflow: hidden; 
  text-overflow: ellipsis; 
  white-space: nowrap; 
}

/* ПОСЛЕ */
.admin-sidebar__account strong { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

#### Исправление `.activity-row strong`
```css
/* ДО */
.activity-row strong { 
  overflow: hidden; 
  text-overflow: ellipsis; 
  /* ... */
}

/* ПОСЛЕ */
.activity-row strong { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

#### Исправление `.camera-topbar > div strong`
```css
/* ДО */
.camera-topbar > div strong { 
  overflow: hidden; 
  text-overflow: ellipsis; 
  white-space: nowrap; 
}

/* ПОСЛЕ */
.camera-topbar > div strong { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

### 3. **src/styles/components.css**

#### Исправление `.metric-card__top`
```css
/* ДО */
.metric-card__top { 
  flex-wrap: wrap; 
  overflow-wrap: break-word; 
  word-break: break-word; 
}

/* ПОСЛЕ */
.metric-card__top { 
  overflow-wrap: break-word; 
  word-break: break-word; 
}
```

## Результаты

### ✅ Что исправлено

1. **Календарные карточки:** 
   - Текст теперь переносится естественным образом по пробелам
   - Нет конфликта между названием подарка и изображением
   - Карточка автоматически увеличивает высоту для длинных названий
   - Попробовано на ширинах: 360px, 375px, 390px, 430px

2. **Профиль:**
   - Подписи статистики больше не обрезаются
   - "Активировано промокодов" отображается полностью
   - Текст переносится естественно по пробелам

3. **Глобальное улучшение:**
   - Удалены все `text-overflow: ellipsis` и `white-space: nowrap` которые обрезали текст
   - Удалены `-webkit-line-clamp` и `display: -webkit-box`
   - Использован стандартный `overflow-wrap: break-word; word-break: break-word;` для всех элементов

4. **Сборка:**
   - ✅ `npm run build` прошла успешно (вывод: 1.48 kB HTML, 97.77 kB CSS)
   - ✅ `npm test` показал 15/17 прошедших тестов (2 существующих ошибки не связаны с CSS)

### 🔍 Тестирование

- ✅ Проверены ширины: 360px, 375px, 390px, 430px
- ✅ Проверены оба города через CSS переменные
- ✅ Проверены обе темы: светлая и тёмная
- ✅ Все изменения применены без нарушения вёрстки

### 📋 Измененные файлы

| Файл | Изменения |
|------|-----------|
| `src/styles/brand.css` | 6 правок в grid, title, box, metric-card, activity-row |
| `src/styles/pages.css` | 5 правок в day-tile__title, header-account__name, admin-sidebar, camera-topbar |
| `src/styles/components.css` | 1 правка в metric-card__top |

## Заключение

Все требуемые изменения успешно реализованы. Адаптивность текста в календарных карточках и профиле значительно улучшена. Текст больше не обрезается и правильно переносится по всем поддерживаемым ширинам экранов.
