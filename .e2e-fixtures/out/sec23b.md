### 23.2. S5-8 — приоритет cron над `refreshMinutes` (по `nextRunAt`)

Пять фидов на разных фикстурах (`feed-cron.xml`, `feed-cron2.xml`, `feed-ok.xml`,
`feed-clean-age.xml`, `feed-clean-min.xml`), замеры сразу после импорта
(`out/s5-scheduler2.json → s58`):

| `refreshCronExpression` | `refreshMinutes` | `nextRunAt` | Отсчёт |
|---|---|---|---|
| `0 * * * * *` (каждую минуту) | 59 | `17:07:19` | **+0.3 мин** → cron победил |
| `""` | 59 | `18:06:20` | +59 мин → минуты |
| `0 */15 * ? * *` (Quartz) | 59 | `17:15:00` | +7.7 мин → cron, формат принят |
| `не крон` | 59 | `18:06:20` | +59 мин → тихий откат на минуты |
| `0 0 32 * *` (5 полей) | `null` | **`null`** | **задача не поставлена** |

`DynamicScheduler.update:151-161`: если cron валиден — `CronTrigger`; иначе при
`refreshMinutes > 0` — `scheduleWithFixedDelay(job, interval)` с `initialDelay = 0`; **финальной
else-ветки нет**, поэтому комбинация «битый cron + `refreshMinutes=null`» не планирует ничего,
`nextRunAt` остаётся `null`, ответ импорта — `ok:true`, в UI бейдж `OK`. Это **DEF-63**.

Второе наблюдение (в дефект не оформлено): Quartz-формы (`?`) Spring `CronExpression` принимает,
а вот 5-полевой unix-cron — нет; UI (`feeds-settings.tsx`) не подсказывает ни формат, ни зону.

### 23.3. S5-9 — смена текущего профиля переставляет задачи

Фид профиля 52 (`E2E S5-7b user52`, `refreshMinutes=1`) до переключения: `nextRunAt=null`,
лента пуста. `GET /app-config/set-current-user/52` → 200:

| | до | после |
|---|---|---|
| профиль 52, `nextRunAt` | `null` | `17:02:27` |
| профиль 52, `lastCheckedAt` | `null` | `17:02:27` (задача отработала) |
| профиль 52, запись `S57 V2 NEW` в ленте | `false` | `true` |
| профиль 41, `nextRunAt` | `17:02:04` | `17:02:04` (просрочен и не трогается) |
| профиль 41, `lastCheckedAt` | `17:01:04` | `17:01:04` (не изменился) |

**Вывод: PASS.** `UserFacadeService.setCurrentUser` → `dynamicScheduler.startSchedulersForCurrentUser()`,
которая для каждой задачи вызывает `cancelIfExists(id)`; задачи прежнего профиля снимаются,
задача нового ставится и сразу стартует (`initialDelay = 0`).

### 23.4. S5-10 — параллельные refresh одного фида (лок)

Фид `E2E S5-10b slow` (`http://localhost:8082/feed-slow.xml`, 2 записи) — отдельный сервер
фикстур внутри харнеса, отвечающий с задержкой 5 с и ведущий счётчик хитов. Разогрет до
стабильного `ok` (6 попыток, 3 хита), затем три `POST /rss/refresh/41/{uuid}` одновременно
(`Promise.all`, `out/s5-scheduler2.json → s510`):

| Запрос | Ответ |
|---|---|
| #1 | `{ok:true, busy:false, seen:2, skipped:2, added:0}` |
| #2 | HTTP 200 `{ok:false, busy:true, error:"Feed is busy", seen:0, skipped:0}` |
| #3 | HTTP 200 `{ok:false, busy:true, error:"Feed is busy", seen:0, skipped:0}` |
| все три завершились | за 5013 мс (это общее время `Promise.all`, а не задержка каждого ответа — харнес не замерял latency по отдельности) |
| через 6.5 с | `{ok:true, busy:false, seen:2, skipped:2}` — лок отпущен |

Хиты к серверу фикстур: `3 → 4` после трёх запросов (**ровно +1**) → `5` после контрольного
refresh. Дублей в ленте нет: `["S510B A","S510B B"]`, по одной копии каждой записи.
**Вывод: PASS** — `FeedLockService.tryLock` работает, параллельная загрузка и дубли невозможны,
лок освобождается после завершения. Замечание по стилю: «занято» — это HTTP 200 с `ok:false`,
а не 409/429, поэтому клиент обязан читать тело (ср. DEF-58).
