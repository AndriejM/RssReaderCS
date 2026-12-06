# Архитектура

## Компоненты

```
┌──────────────────────────────────────────────────────────────────┐
│                          Browser                                 │
│  ┌────────────────────────┐        ┌────────────────────────┐    │
│  │ rss-frontend (SPA)     │        │ rss-chrome (extension) │    │
│  │ React + Vite           │        │ MV3 service worker     │    │
│  └───────────┬────────────┘        └───────────┬────────────┘    │
└──────────────┼─────────────────────────────────┼─────────────────┘
               │ REST (JSON)                     │ poll unread count
               ▼                                 ▼
┌──────────────────────────────────────────────────────────────────┐
│                       rss-backend (Spring Boot)                  │
│  controllers → services → repositories (JPA)                     │
│  dynamic scheduler (per-feed cron) → feed loader → HTTP          │
└──────────────────────────────┬───────────────────────────────────┘
                               │ JDBC
                               ▼
                  ┌─────────────────────────┐
                  │ Database                │
                  │ H2 (default) /          │
                  │ PostgreSQL / others     │
                  └─────────────────────────┘
```

- **rss-frontend** обращается к REST API бэкенда напрямую из браузера.
  Серверного рендеринга и шлюза нет.
- **rss-chrome** только читает счётчик непрочитанных (`GET /rss/unread-count/{userId}`)
  по таймеру; данные он никогда не изменяет.
- **rss-backend** владеет всем доступом к данным. База данных достигается только
  через JPA.

## Конвейер фидов

Основной рантайм-процесс — загрузка фидов. Его запускает динамический планировщик;
вручную его можно вызвать и из UI.

```
DynamicScheduler (per-feed cron job, default every 15 min)
   │
   ▼
RssRefreshService.refreshOne / refreshAll
   │  checks FeedLockService (one fetch per feed at a time; concurrent
   │  requests get a "busy" result instead of a duplicate fetch)
   ▼
RssLoaderService.loadRss
   │  1. HTTP GET with conditional headers (If-None-Match / If-Modified-Since)
   │     - JDK HttpClient, 10 s connect timeout, 20 s request timeout,
   │       redirects followed
   │  2. 304 → result "notModified", nothing else happens
   │  3. body larger than 5 MB → rejected
   │  4. parse RSS 2.0 or Atom (apptastic rssreader library)
   │  5. character encoding detection (EncodingService)
   │  6. per item: identity = SHA-256 hash of guid | link | id | url
   │     (SourceIdHasher, 64 hex chars) — items with a known sourceId
   │     are skipped (deduplication)
   │  7. feed icon: stored icon is reused; a stale legacy fallback is
   │     refetched, otherwise the site icon or a scheme://host/favicon.ico
   │     fallback is stored (FaviconService)
   ▼
rss_item rows (status NEW) + counters added / seen / skipped
```

Сбои никогда не прерывают весь прогон: каждое исключение классифицируется в код
`FeedFailure` (см. [backend.md](backend.md#коды-ошибок-фидов)), а `FeedHealthService`
записывает для каждого фида время последней проверки, время последнего успеха и
ошибку. UI показывает состояние в подсказке фида.

### Планирование

- Каждый фид несёт расписание обновления в теле пользовательской конфигурации:
  cron-выражение (по умолчанию `0 */15 * ? * *`, каждые 15 минут) или, если
  валидного cron нет, фиксированный интервал в минутах (`refreshMinutes`).
  `DynamicScheduler` регистрирует по одной задаче на фид и перепланирует при
  изменении конфигурации.
- Конфигурация фида также хранит поля состояния: `lastCheckedAt`, `lastOkAt`,
  `lastErrorAt`, `lastErrorCode` / `lastErrorMessage`, `fetchFailureCount`,
  `nextRunAt` и `nextRetryAt`.
- Отдельная задача очистки работает каждые 15 минут (через 5 минут после старта)
  и для каждого профиля:
  - помечает записи прочитанными через `daysForSetRead` дней и удаляет записи
    старше `daysForCleanRssItems` дней (оба значения — из конфигурации приложения),
  - удаляет записи фидов, у которых задано собственное хранение (`cleanMinutes`),
  - очищает отметки о прочитанном старше TTL профиля (`settings.readTtlDays`,
    с откатом на `daysForSetRead`).

### Жизненный цикл чтения

У записей два статуса: `NEW` и `READ`.

- Списочные эндпоинты возвращают только записи `NEW`.
- Отметка о прочитанном или удаление записи переводит статус в `READ` **и** пишет
  строку в `read_marker`. Отметка — это память, переживающая очистку: когда задача
  очистки удаляет запись `READ`, следующая загрузка всё равно видит отметку и не
  воскрешает запись как непрочитанную.
- Восстановление записи возвращает её в `NEW` и удаляет отметку.
- Поэтому «удаление» — мягкое; эндпоинта жёсткого удаления нет.

## Модель данных

Четыре таблицы (JPA-сущности в `rss-backend/src/main/java/.../entity/`):

| Таблица        | Сущность           | Назначение                                                                                     |
|----------------|--------------------|-------------------------------------------------------------------------------------------------|
| `app_config`   | `AppConfigEntity`  | Единственная конфигурация приложения; хранит `defaultUserId` (текущий профиль) и сроки хранения |
| `user_config`  | `UserConfigEntity` | Строка на профиль: имя пользователя + JSON-тело                                                 |
| `rss_item`     | `RssItem`          | Загруженные записи фидов: идентификатор, статус, заголовок, ссылка, даты + JSON-тело (описание, медиа) |
| `read_marker`  | `ReadMarker`       | Память о прочитанном: пользователь, фид, ссылка, хэш sourceId, время отметки                    |

Заметки по дизайну:

- **JSON-тела.** `user_config` и `rss_item` хранят большинство содержимого в
  JSON-колонках, конвертируемых JPA-`AttributeConverter`'ами (`UserConfigPayload`,
  `AppConfigPayload`, `RssItemPayload`). Это держит схему стабильной, пока доменная
  модель эволюционирует; плата за то, что содержимое тел нельзя запрашивать через SQL.
- **Структура профиля** (внутри `UserConfigPayload`): cron-выражение по умолчанию,
  список `Group` и `settings` профиля (настройки читалки: TTL отметок о прочитанном,
  высоты строк, размеры шрифтов). Каждая `Group` содержит список `RssConfig`
  (фид: URL, имя, иконка, расписание обновления, собственное хранение записей,
  ETag / Last-Modified, поля состояния).
- **Идентификатор записи.** `rss_item.source_id` — всегда 64-символьный SHA-256
  хэш GUID, ссылки, id или URL элемента фида (`SourceIdHasher`). Фиксированная
  длина позволяет индексировать колонку в любой поддерживаемой СУБД (прежний дизайн
  хранил сырую ссылку и упирался в лимит индекса MySQL/InnoDB в 3072 байта).
- **Последовательности.** ID берутся из переносимой стратегии последовательностей;
  в базах без последовательностей (MySQL, SQLite) используется запасная таблица.

### Миграции схемы

Changelog'и Liquibase лежат в `rss-backend/src/main/resources/db/changelog/`
(файлы `000`–`003`, `010`, `011`, подключены через `liquibase-changeLog.xml`).
Схема переносима: проверено корректное создание на H2, PostgreSQL, Oracle, MySQL,
MS SQL Server и SQLite. Миграции применяются автоматически при старте бэкенда.
Чтобы переключиться на другой движок, см.
[backend.md](backend.md#другие-субд).

## Кэширование

Кэш Caffeine с именем `config` (максимум 5 записей, истечение через 60 минут)
хранит текущую пользовательскую конфигурацию. Он сбрасывается при каждом изменении
конфигурации (создание/переименование/удаление профиля, изменения фидов, сохранение
настроек), поэтому читалка всегда видит свежие данные после записи.

## Безопасность

У бэкенда сейчас **нет аутентификации**:

- Spring Security присутствует в classpath, но настроен разрешать все запросы;
  CSRF и HTTP Basic отключены (`WebConfig`).
- CORS разрешает любой origin, любой метод и любой заголовок.

Это осознанно для локального инструмента домашнего использования, но означает,
что бэкенд нельзя выставлять в недоверенные сети как есть. См. предупреждения в
[deployment.md](deployment.md#заметки-для-продакшена).

## Структура фронтенда

Фронтенд соблюдает строгую структуру слоёв через `eslint-plugin-boundaries`
(конфигурация в `rss-frontend/eslint.boundaries.js`):

```
src/
├── app/        # shell: router, error boundaries, bootstrap, theme
├── features/   # pages: rss-list, settings, header
└── shared/     # api, stores, i18n, ui kit, lib, models
```

Разрешённые зависимости:

- `shared` → `shared`
- `features` → `shared`
- `features` → другой `feature` только через его публичную точку входа
  (`index.tsx` или `*.page.tsx`)
- `app` → `features` (только файлы-входы) и `shared`

Управление состоянием сочетает **zustand** (создание store) с **leo-query**
(запросы и эффекты поверх store). Каждый store экспортирует suspense-хук и
non-suspense-хук; страницы используют non-suspense-варианты, чтобы один сбойный
эндпоинт не оставлял всю читалку пустой. Подробнее: [frontend.md](frontend.md).

## Раскладка тестов

- Тесты бэкенда: `rss-backend/src/test/java` (стандартная раскладка Maven).
- Тесты фронтенда: `rss-frontend/test/`, зеркалят структуру `src/`; они вне
  продакшен-бандла по построению.
- Тесты расширения: `rss-chrome/test/` (node:test).
- Harness-сценарии уровня браузера: `.e2e-fixtures/` в корне репозитория.

Подробнее: [testing.md](testing.md).