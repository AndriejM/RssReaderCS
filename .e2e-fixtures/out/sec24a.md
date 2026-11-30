
---

## 24. S16 — расширение `rss-chrome` (MV3) (30.11.2026, 22:45–23:00)

Харнесы: `.e2e-fixtures/s16-extension.js` (S16-1…S16-7 целиком) и
`.e2e-fixtures/s16b-extension.js` (домер четырёх шагов, сфальшививших в первом прогоне);
CDP-обвязка `.e2e-fixtures/ext-cdp.js`. Данные: `out/s16-extension.json`,
`out/s16b-extension.json`.

### 24.0. Стенд и метод

Пользовательский Chrome (:9222) не использовался. Поднят **отдельный** экземпляр тем же
бинарём (`D:\Winapp\Chromium.work\chrome.exe`, Chrome 158.0.8127.89) со своим профилем:

```
chrome.exe --user-data-dir=%TEMP%\opencode\rss-ext-profile
           --load-extension=D:\work\RssReader\rss-chrome
           --remote-debugging-port=9223 --no-first-run --no-default-browser-check about:blank
```

Расширение загрузилось без сборки (MV3, `src/background.js` как module-воркер), id
`fhnfmlgegelndeffpkocindmblphfpfk`, SW виден в `/json/list` как `service_worker`.

| Задача | Чем решалось |
|---|---|
| UI options.html | Playwright `connectOverCDP('http://localhost:9223')` → `context.newPage()` → `chrome-extension://<id>/src/options.html` |
| badge / alarms / notifications / offscreen | `Runtime.evaluate` в SW через «голый» CDP-сокет (Node 26 глобальный `WebSocket`) — Playwright до SW-таргетов не доходит |
| `settings.js` / `tabs.js` | **только из страницы options**: `import()` в `ServiceWorkerGlobalScope` запрещён спецификацией (`import() is disallowed on ServiceWorkerGlobalScope`) — первая версия харнеса на этом упала |
| управляемый `unread`, HTTP 500, «бэкенд мёртв», счётчик хитов | мок-бэкенд на :8083/:8084 (`/user/find`, `/rss/unread-count/{id}`) |
| ошибки SW | `Runtime.enable` + сбор `Runtime.consoleAPICalled` / `Runtime.exceptionThrown` во время опроса |

Ловушка харнеса (важно для повторения): кнопка «Check now» вызывает `readForm()`, которая
пересохраняет **всё** из формы, включая `<select>` пользователя. Поэтому попытка «проверить без
пользователя» через `chrome.storage` + клик по кнопке ничего не измерила — значение вернулось из
селекта. Правильно: выбрать `—` в самом селекте.

### 24.1. S16-1 — форма Options: поля, список профилей, нормализация

Поля на месте: `backendUrl`/`frontendUrl` — `input type="url"`, `userId` — `<select>`,
`pollMinutes` — `input type="number" min=1 max=60`, 14 звуков в `soundFile`, строка статуса
`<p id="status" role="status" aria-live="polite">`. Список профилей грузится из `/user/find`:
`["—","1:DEFAULT","41:QA-User"]`, текущий (`userId=41`) выбран ✅.

Нормализация при сохранении (`status: "Saved."`):

| Введено | Сохранено |
|---|---|
| `http://localhost:8083///` | `http://localhost:8083` ✅ |
| `http://localhost:5173/app/` | `http://localhost:5173/app` ✅ |
| `pollMinutes=0` | `1` (клампа) ✅ |
| `pollMinutes=120` | `60` (клампа) ✅ |
| `not a url` | **`http://localhost:8080`** — подставлено встроенное значение по умолчанию, поле при этом продолжает показывать `not a url`, `checkValidity() = false` (`typeMismatch`) → **DEF-65** |
| пусто | `""` (валидатор `type=url` пустоту разрешает) |

Отдельно: при недоступном `/user/find` селект схлопывается до `—` (`status: "Users failed:
Failed to fetch"`), сохранённый `userId` ещё жив (41), но **клик «Save» обнуляет его** →
**DEF-66**. Интерфейс options полностью англоязычный, тогда как приложение русскоязычное
(в дефект не оформлено — план про язык UI расширения ничего не требует).

**Вывод: ⚠️** — загрузка списка профилей и нормализация URL работают, валидации неверного
ввода нет.
