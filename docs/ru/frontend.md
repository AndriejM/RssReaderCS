# Фронтенд (rss-frontend)

React single-page приложение: UI читалки (список фидов, заголовки, панель
статьи), управление профилями и настройки.

- React 19, TypeScript 6, Vite 8
- Стили: Tailwind CSS 4 с design tokens в `src/app/index.css`
- UI-примитивы: набор на базе Radix UI в `src/shared/ui/kit`
- Состояние: zustand + leo-query (запросы и эффекты)
- Тесты: Vitest + Testing Library, в `test/` (вне `src/`)
- Разработка: `npm run dev` (http://localhost:5173) — нужен бэкенд на
  http://localhost:8080

## Скрипты

| Команда            | Что делает                                              |
|--------------------|----------------------------------------------------------|
| `npm run dev`      | Vite dev server с горячей перезагрузкой                  |
| `npm run build`    | `tsc -b` (проверка типов всех проектов) + `vite build` → `dist/` |
| `npm test`         | `vitest run` (все тесты в `test/`)                       |
| `npm run test:watch` | Vitest в режиме наблюдения                             |
| `npm run lint`     | ESLint по всему проекту                                 |
| `npm run preview`  | Локальная отдача собранного `dist/`                      |

## Раскладка каталогов

```
rss-frontend/
├── src/
│   ├── app/            # Shell: router, error views, bootstrap, theme, index.css
│   ├── features/       # Pages and their components
│   │   ├── header/     # App header, profile selector
│   │   ├── rss-list/   # Reader page: feeds, headlines, article pane
│   │   └── settings/   # Settings page: user, profiles, feeds, app config
│   └── shared/         # Everything reusable
│       ├── api/        # axios client + typed API functions
│       ├── i18n/       # Dictionaries and language switching
│       ├── lib/        # Hooks and helpers (resize, focus, unread badge)
│       ├── model/      # Types, routes, layout models
│       ├── storage/    # zustand + leo-query stores
│       └── ui/         # kit/ (Radix primitives) and components/ (composed UI)
├── test/               # Tests, mirroring the src/ structure (see below)
├── vitest.config.ts
├── vite.config.ts
└── Dockerfile / nginx.conf / .dockerignore
```

### Границы слоёв

`eslint-plugin-boundaries` (конфигурация в `eslint.boundaries.js`) соблюдает
направление зависимостей; нарушения роняют `npm run lint`:

- `shared` может импортировать только `shared`.
- `features` может импортировать `shared`, а другой feature — только через его
  публичную точку входа (`index.tsx` или `*.page.tsx`).
- `app` может импортировать входы features и `shared`.

## Тесты

Тесты лежат в `test/` в корне проекта и зеркалят структуру `src/`:

```
test/
├── setup.ts            # jsdom shims + per-test cleanup
├── app/
├── features/
└── shared/
```

- Конфигурация Vitest (`vitest.config.ts`): окружение jsdom, файл setup
  `test/setup.ts`, include-паттерн `test/**/*.test.{ts,tsx}`.
- Проверка типов: `tsconfig.test.json` (расширяет конфигурацию приложения,
  добавляет типы `vitest/globals` и `@testing-library/jest-dom`) подключён из
  корневого `tsconfig.json`, поэтому `tsc -b` проверяет типы тестов вместе с
  приложением. Тесты никогда не попадают в бандл: Vite включает только модули,
  достижимые из `index.html`.
- Тестовые файлы импортируют продакшен-код исключительно через алиас `@/`,
  поэтому перенос теста никогда не требует правок импортов.

## Маршрутизация

Задана в `src/app/router.tsx` (react-router `createBrowserRouter`):

| Путь        | Поведение                                              |
|-------------|---------------------------------------------------------|
| `/`         | Редирект на `/rss-list`                                 |
| `/rss-list` | Страница читалки (lazy loaded)                          |
| `/settings` | Страница настроек (lazy loaded)                         |
| `*`         | Редирект на `/rss-list` (оболочка приложения сохраняется) |

У каждого маршрута есть error element; сама оболочка обёрнута в error boundary,
поэтому сбойный запрос или рендер никогда не оставляет окно пустым.

## Управление состоянием

Store в `src/shared/storage/` сочетают **zustand** (контейнер store) с
**leo-query** (реактивные запросы и эффекты):

```ts
export const useUserStore = create<UserStore>(() => ({
  getUser: query(getUser, (s) => [s.createUser, s.updateUser, s.deleteUser]),
  createUser: effect(createUser),
  ...
}));
```

Каждый store экспортирует два варианта хука:

- suspense-хук — бросает исключение во время загрузки (используется там, где
  нужен fallback),
- non-suspense-хук (`hook(store, false)`) — возвращает `{ value, error, isLoading }`
  (используется страницами, чтобы один сбойный эндпоинт не ронял всю читалку).

Сбои API нормализуются в `ApiError` (`kind`: `http`, `timeout`, `network`,
`cancelled`, `unknown`), поэтому сырые ошибки Axios — которые сохраняют всё тело
ответа — никогда не просачиваются в слой store.

## Слой API

`src/shared/api/api.ts` создаёт один экземпляр axios:

- Базовый URL: `CONFIG.API_BASE_URL` из `src/shared/config.ts` — сборочная
  переменная `VITE_API_BASE_URL` с откатом на `http://localhost:8080`. Задайте
  переменную (окружение, файл `.env` или Docker `--build-arg`), чтобы направить
  фронтенд на другой бэкенд; явно пустое значение делает запросы same-origin
  относительными (схемы с reverse-proxy). См. `.env.example`.
- Таймаут запроса: 20 с (запрос без таймаута никогда не завершается и держит
  своё тело ответа в памяти).
- Пустые тела `200` конвертируются в `null` (так Spring сериализует `null`-возвраты;
  `"" ?? fallback` оставил бы пустую строку).

## Интернационализация

Собственная i18n на словарях в `src/shared/i18n/` (без рантайм-библиотеки):

- Языки: `en`, `ru`, `uk`, `pl`, `de`, `fr`, `es`.
- `dictionaries` сопоставляет каждому языку тот же набор ключей; тест
  проверяет паритет ключей и непустоту значений, поэтому новый ключ обязан быть
  переведён везде.
- Хук `useI18n()` + `t(key, params)`; язык хранится в настройках профиля и
  применяется через `setLanguage`.

## Темы и раскладка

- `ThemeProvider` (светлая / тёмная / системная, хранится в localStorage).
- Design tokens — CSS-переменные в oklch в `src/app/index.css`; юнит-тест
  (`test/app/theme-contrast.test.ts`) проверяет контрастность по WCAG для пар
  токенов, поэтому палитра не может тихо регрессировать.
- Раскладки читалки: три панели, в стиле Outlook и разделённая; ширины колонок
  и высоты строк меняются (мышью и клавиатурой) и хранятся в настройках
  пользователя.

## Сборка и контейнер

- `npm run build` запускает `tsc -b` по трём проектам TypeScript
  (`tsconfig.app.json` → `src/`, `tsconfig.node.json` → конфиги Vite/Vitest,
  `tsconfig.test.json` → `test/`), затем `vite build`.
- `Dockerfile`: два этапа — Node 24 собирает бандл, `nginx/nginx-unprivileged`
  отдаёт его на порту 8080 с SPA-fallback и immutable-кэшированием для
  хэшированных ассетов. Работает под непривилегированным пользователем.
- `.dockerignore` не пускает `node_modules` и `dist` в контекст сборки.