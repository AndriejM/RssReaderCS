# E2E-харнесы браузерного прогона

Отчёт прогона: `../docs/testing/test-results-29-11-2026.md` (план кейсов — `../docs/planning/browser-test-plan.md`).
Здесь же — фикстуры, скрипты прогонов и их JSON-результаты (`out/`).

## Стенд

- бэкенд: `:8080`, фронт: `:5173` (запускаются как обычно);
- фикстуры раздаются отдельным сервером: `python -m http.server 8081 --directory .e2e-fixtures`
  (в харнесах URL фикстур — `http://localhost:8081/feed-ok.xml` и т. п.);
- Chrome пользователя с CDP `:9222` — харнесы подключаются к нему и открывают **свою** вкладку,
  которую закрывают в `finally`; чужие вкладки не трогать.

## Запуск харнеса

```
npm install      # playwright-core локально, в .e2e-fixtures/node_modules (в .gitignore)
node s15-perf.js # любой харнес; имя файла = имя отчёта в out/<name>.json
```

`harness.js` — библиотека (`run`, `installPatch`, `initEnv`, `api`, `DIAG`, `keep`), а не скрипт:
харнес подключает её через `require("./harness")`.

Результат всегда пишется целиком в `out/<name>.json` — stdout только для прогресса.

## Правила (выработаны на DEF-45 и дальше по §14.7 отчёта)

1. **Никаких `page.route` / CDP Fetch.** Непотверждённые перехваты остаются в памяти браузера и
   съедают гигабайты хипа. Мок — патч `XMLHttpRequest`/`fetch` внутри страницы через
   `addInitScript`, конфиг в `sessionStorage.__mock` (поддерживает `statuses`, `body`, `delays`,
   `hang`, `abort`, `logOnly`).
2. `addInitScript` не видит переменные Node — конфиг передаётся вторым аргументом.
3. Мок-бэкенды для расширения — отдельные слушатели на `:8082…:8084`; расширение тестировать в
   **отдельном** Chrome (`--remote-debugging-port=9223 --user-data-dir=%TEMP%/opencode/rss-ext-profile`),
   не в браузере пользователя.
4. `browser.close()` поверх CDP только отключается от браузера — сам браузер не убивать.
5. ETag-ловушка: `POST /feeds/import` сразу грузит фид и запоминает `Last-Modified`, поэтому
   последующая ручная проверка отдаёт `notModified: true`. Для различающих проверок фикстуру нужно
   перезаписать (или менять query), чтобы сервер ответил 200.
6. Состояние бэкенда замерять только по наблюдаемым side effects API (`nextRunAt`,
   `added/seen/skipped/notModified/busy`, `lastCheckedAt/lastOkAt`, счётчики непрочитанного) —
   файлов логов и H2-консоли в стенде нет.
7. Харнес, который что-то меняет, обязан снять состояние до и вернуть его в `finally`:
   профиль — `GET /user-config/{id}/settings` → `PUT`/`POST /user-config/save`, конфигурация
   приложения — `GET /app-config/get` → `POST /app-config/save`. Примеры: `a11y-survey.js`
   (ширины колонок), `def20-keyboard-scroll.js` (`isSetClickedRssToRead`).
8. CDP-сессия допустима **только на чтение**: `def52-ax-tree.js` снимает
   `Accessibility.getFullAXTree`, потому что имена контролов эвристика по DOM считает неверно
   (§32.4 отчёта). Перехват трафика (`Fetch`) по-прежнему запрещён пунктом 1.

## Уборка после прогонов

`cleanup-probe.js` — снимок состояния (только чтение), `cleanup-final.js` — удаление тестовых
профилей (`DELETE /user-config/delete/{id}`, текущего пользователя сначала переключить через
`GET /app-config/set-current-user/1`), чистка `localStorage`/`sessionStorage`, `post-clean-check.js`
— проверка вкладок и портов. Валидаторы отчёта: `out/check.js`, `out/check91.js`.
