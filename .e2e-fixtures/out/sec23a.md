
---

## 23. S5 — хвосты планировщика и чистки + S8-6 (30.11.2026, 18:55–20:30)

Харнесы: `.e2e-fixtures/s5-scheduler.js` (S5-7, S5-7b, S5-9), `.e2e-fixtures/s5-scheduler2.js`
(S5-8, S5-10, S5-12), `s5-11-cleaning.js` → `s5-11-cleaning2.js` → `s5-11c-verify.js` (S5-11),
`s8-6-cascade.js` (S8-6). Полные JSON: `out/s5-scheduler.json`, `out/s5-scheduler2.json`,
`out/s5-11-cleaning.json`, `out/s5-11-cleaning2.json`, `out/s5-11c-verify.json`,
`out/s8-6-cascade.json`.

### 23.0. Чем мерили вместо логов бэкенда и H2-консоли

План предполагал смотреть лог (`rss-scheduled-task-`) и править `pub_date` через H2-консоль.
Ни то, ни другое недоступно: `application.properties` задаёт только `logging.level` (файлового
appender'а нет), `spring.h2.console.enabled` не включён. Перешли на наблюдаемые эффекты:

| Что | Где видно | Что доказывает |
|---|---|---|
| `RssConfig.nextRunAt` | `GET /feeds/{userId}` | каким правилом поставили задачу: cron → ближайший запуск, иначе `now+refreshMinutes`; `null` → задача не поставлена вообще |
| `lastCheckedAt` / `lastOkAt` | `GET /feeds/{userId}` | задача реально сработала без наших POST |
| `added/seen/skipped/notModified` | ответ `POST /rss/refresh/...` | запись добавили / пропустили как существующую / ленту не отдали (304) |
| наличие записи в `GET /rss/list/{userId}` | API | список отдаёт только `status=NEW` → «исчезла» = READ **или** удалена |
| `busy` | ответ refresh | лок фида занят (`FeedLockService.tryLock`) |

Три ловушки, на которых первые прогоны дали пустые измерения (все три — ошибки харнеса, не продукта):

1. `POST /feeds/import` сразу переставляет задачи, а `scheduleWithFixedDelay(job, interval)`
   вызывается с `initialDelay = 0` → планировщик грузит новый фид немедленно, и первый ручной
   refresh всегда получает `busy:true`. Нужен повтор с паузой (в харнесах — `refresh()` на
   8–10 попыток).
2. `POST /feeds/import` дедуплицирует фиды по нормализованному URL → три варианта cron/minutes
   на одном URL схлопнулись в один фид. Под каждый вариант — свой файл фикстуры.
3. **ETag/Last-Modified**: после импорта в `RssConfig` записан `lastModified` фикстуры, поэтому
   любой последующий refresh получает 304 (`notModified:true, seen:0, skipped:0`) и **ничего не
   проверяет**. «Запись не вернулась» при таких условиях ничего не доказывает. Перед
   различающим refresh харнес перезаписывает файл фикстуры → меняется mtime → python
   `http.server` отдаёт новый `Last-Modified` → 200 и полный разбор. Именно на этой ловушке
   первый прогон S5-11 (`out/s5-11-cleaning.json`) оставил вопрос «удалено или READ» открытым.

### 23.1. S5-7 — авто-refresh по `refreshMinutes` (текущий и чужой профиль)

Фид `E2E S5-7 cron` (`feed-cron.xml`) с `refreshMinutes=1`, `refreshCronExpression=""`.
Через 5 с после импорта в фикстуру добавлена запись `S57 V2 NEW`, ручных refresh не было.

| Замер | Значение |
|---|---|
| `nextRunAt` после импорта | `16:59:04` (≈ now+1 мин) |
| `lastCheckedAt` | `16:59:04` → `17:00:04` → `17:01:04` → `17:02:04` (ровно 60 с) |
| `added` при импорте / после 70 с | 1 → 2 (`S57 V2 NEW` добавил планировщик) |
| `S57 V2 NEW` в `GET /rss/list/41` | `true` |
| Профиль 52 (не текущий), фид с `refreshMinutes=1` | `nextRunAt=null`, `lastCheckedAt=null`, лента пуста, за 75 с не изменилось |

**Вывод: PASS.** Планировщик текущего профиля грузит фиды по `refreshMinutes`; чужие профили не
обслуживаются (`startSchedulersForCurrentUser` вызывается только при старте и при смене профиля).
Отдельно: в UI нет поллинга счётчика/ленты — новую запись видно только после перехода на
страницу (согласуется с S2-10, ⚠️).
