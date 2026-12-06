# Тестирование

RssReader использует несколько слоёв тестов. У каждого слоя одна команда, и
команды вместе образуют ворота релиза.

## Ворота: обзор

| Слой              | Команда                                     | Требуется        |
|-------------------|----------------------------------------------|-------------------|
| Юнит-тесты бэкенда | `cd rss-backend && mvn test`                | JDK 25           |
| IT бэкенда (PG)   | `cd rss-backend && mvn verify -Ppostgres-it` | Docker           |
| Типы фронтенда    | `cd rss-frontend && npx tsc -b`              | Node 24+         |
| Линт фронтенда    | `cd rss-frontend && npx eslint .`            | Node 24+         |
| Тесты фронтенда   | `cd rss-frontend && npm test`                | Node 24+         |
| Тесты расширения  | `cd rss-chrome && npm test`                  | Node 24+         |
| Harness-сценарии  | см. [Harness-сценарии уровня браузера](#harness-сценарии-уровня-браузера) | Docker-стек + Chrome с CDP |

## Бэкенд (rss-backend)

- **Юнит-тесты** — `src/test/java`, стандартная раскладка Maven. JUnit 5, Mockito,
  AssertJ. Запускаются командой `mvn test`. Покрывают сервисы (загрузка фидов,
  дедупликация, отметки о прочитанном, обновление, планирование, экспорт/импорт),
  контроллеры (MockMvc, standalone-настройка) и утилиты (`SourceIdHasher`,
  `XmlFeedProbe`, `FeedFailure`).
- **Интеграционный тест на PostgreSQL** — `RssreaderPostgresIT` поднимает контейнер
  `postgres:17-alpine` через Testcontainers (та же версия образа, что в
  `docker-compose.yml`) и прогоняет Liquibase + основные запросы против него.
  Он **opt-in**, потому что Docker доступен не всегда:
  `mvn verify -Ppostgres-it`. Обычные `mvn test` / `mvn verify` его не запускают.

## Фронтенд (rss-frontend)

- **Расположение**: `test/` в корне проекта, зеркалит структуру `src/`
  (`test/app/`, `test/features/`, `test/shared/`). Тесты находятся вне `src/`,
  поэтому они никогда не могут попасть в продакшен-бандл.
- **Runner**: Vitest с jsdom (`vitest.config.ts`), setup в `test/setup.ts`
  (jsdom-шимы для `scrollIntoView`, `ResizeObserver`, pointer capture; очистка
  DOM, title и localStorage после каждого теста).
- **Проверка типов**: `tsconfig.test.json` входит в граф проектов `tsc -b`,
  поэтому `npx tsc -b` проверяет типы тестов вместе с приложением.
- **Линт**: `npx eslint .` покрывает и `test/`; правила границ слоёв
  (`eslint.boundaries.js`) применяются только к `src/`.
- Заметные инвариантные тесты:
  - `test/app/theme-contrast.test.ts` — читает `src/app/index.css` и проверяет
    контрастность по WCAG для токенов палитры (светлой и тёмной).
  - `test/shared/i18n/i18n.test.ts` — у каждого словаря языка ровно те же ключи,
    что у английского, без пустых значений.
  - `test/shared/config.test.ts` — базовый URL API откатывается на
    `http://localhost:8080`, когда `VITE_API_BASE_URL` не задан, и использует
    переменную, когда она задана.

## Расширение (rss-chrome)

- **Runner**: встроенный тестовый раннер Node — `npm test` выполняет
  `node --test test/`.
- `test/mocks/chrome-mock.js` мокает ту поверхность `chrome.*` API, которой
  пользуются модули, поэтому логика `settings`, `badge`, `notification` и `tabs`
  тестируется в обычном Node без браузера.

## Harness-сценарии уровня браузера

End-to-end проверки лежат в `.e2e-fixtures/` в корне репозитория. Это автономные
скрипты (не часть ворот раннеров), которыми проверяют поведение в настоящем
браузере против работающего стека.

- **Стек**: бэкенд на `:8080`, dev-сервер фронтенда на `:5173`, fixtures отдаются
  командой `python -m http.server 8081 --directory .e2e-fixtures`, и экземпляр
  Chrome с удалённой отладкой на `:9222`.
- **Драйвер**: `playwright-core` поверх CDP; каждый harness-сценарий открывает
  свою вкладку и закрывает её в `finally`.
- **Библиотека**: `harness.js` (`run`, `installPatch`, `initEnv`, `api`, ...);
  каждый сценарий пишет полный результат в `out/<имя>.json`.
- **Правила** (выучены тяжким опытом, см. `.e2e-fixtures/README.md`): никаких
  `page.route`/перехвата CDP Fetch (вместо этого мокайте через `addInitScript`-патчи
  `XMLHttpRequest`/`fetch`), сценарии, меняющие состояние, обязаны восстанавливать
  состояние, CDP — только чтение.
- **Отчёты**: журнал прогонов с историей дефектов —
  `docs/testing/test-results-29-11-2026.md`; план кейсов —
  `docs/planning/browser-test-plan.md`.

## Работа с дефектами

Проект отслеживает дефекты со стабильными id (`DEF-NN`) в журнале тестов
(`docs/testing/test-results-29-11-2026.md`). Рабочий ритм для дефекта:

1. Воспроизвести и измерить (юнит-тест или harness-сценарий).
2. Написать **падающий** тест, фиксирующий дефект (red).
3. Починить код (green).
4. Прогнать ворота каждого задетого слоя.
5. Закоммитить по слоям (`fix` / `test(...)` / `docs`) и записать результат
   в журнал.

Заметки передачи сессий (`docs/handoffs/`) суммируют, что сделано и что осталось;
это рабочие документы, а не спецификации.