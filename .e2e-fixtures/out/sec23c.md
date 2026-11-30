### 23.5. S5-11 — джоба чистки: `daysForSetRead`, `daysForCleanRssItems`, `cleanMinutes`

Джоба `DynamicScheduler.startCleaning` — `@Scheduled(fixedDelay = 15 мин, initialDelay = 5 мин)`,
перебирает **всех** профилей (`findConfigAll`), для каждого: `setReadStatusForExpiredItems(now −
daysForSetRead)` → `deleteForExpiredItems(now − daysForCleanRssItems)` → `cleanFeedsByMinutes`
(по `cleanMinutes` каждого фида) → `readMarkerService.purgeExpired/trim`. Конфига приложения на
момент замера: `daysForSetRead=3`, `daysForCleanRssItems=4`.

Возраст задавался `pubDate` в фикстурах (H2-консоль не включена). Фид `E2E S5-11b age`
(`feed-clean-age2.xml`): `AGE 10D`, `AGE 3.5D`, `AGE FRESH` (3 мин); фид `E2E S5-11b min`
(`feed-clean-min2.xml`, `cleanMinutes=60`): `MIN 90M`, `MIN FRESH` (3 мин).

**Поймать прогон** (поллинг ленты каждые 15 с): в первом прогоне джоба видна на +280 с
(`out/s5-11-cleaning.json`), во втором — на +496 с после 33 поллингов
(`out/s5-11-cleaning2.json`); интервал между самими прогонами 14м54с → `fixedDelay=15 мин`
подтверждён. Результат второго прогона:

| Запись | Возраст | Ожидалось | Исчезла из ленты |
|---|---|---|---|
| `AGE 10D` | 10 сут | удалена (> 4 сут) | да |
| `AGE 3.5D` | 3.5 сут | READ (> 3 сут) | да |
| `AGE FRESH` | 3 мин | осталась | нет ✅ |
| `MIN 90M` | 90 мин | удалена (> 60 мин) | да |
| `MIN FRESH` | 3 мин | осталась | **да** ❌ (DEF-62) |

Unread 49 → 37. Повторный refresh во втором прогоне дал `notModified:true` (304) и ничего не
различил, поэтому различение «удалено / READ» сделано отдельным прогоном
(`out/s5-11c-verify.json`) с перезаписью фикстур до refresh:

| Фид | Ответ refresh | Что это значит |
|---|---|---|
| `age` | `{seen:3, added:1, skipped:2}` | 1 запись добавлена заново = её **не было** в БД (удалена), 2 пропущены = строки **остались** (READ) |
| `min` | `{seen:2, added:2, skipped:0}` | обе строки удалены |
| итог по ленте | `AGE_10D_back:true`, `AGE_3_5D_back:false`, `MIN_90M_back:true`, `MIN_FRESH_back:true` | соответствует таблице выше |

**Вывод: ⚠️.** Механика `daysForSetRead` (READ вместо удаления) и `daysForCleanRssItems` /
`cleanMinutes` (удаление) работает, но с двумя дефектами:

- **DEF-62** — `MIN FRESH` (3 минуты) удалена при `cleanMinutes=60`: `pubDate` сохраняется из
  ленты без пересчёта зоны. Прямой замер: фикстура отдаёт `Mon, 30 Nov 2026 16:20:29 GMT`,
  в БД `pubDate=2026-11-30T16:20:29`, `fetchedAt=2026-11-30T17:20:29`, `lastCheckedAt` —
  `17:20:36` → возраст «только что» опубликованной записи = **60.1 мин**. Отсюда же: в UI время
  публикации показывается на час раньше фактического, а пороги `daysForSetRead` /
  `daysForCleanRssItems` съезжают на смещение зоны сервера;
- **DEF-64** — записи, удалённые джобой, при ближайшем refresh возвращаются в ленту как
  непрочитанные (`added=1` / `added=2`, unread 37 → 42): джоба удаляет строки, не создавая
  read-маркеров, а `saveIfNew` пропускает запись только при наличии маркера или строки.
  Цикл повторяется, пока лента отдаёт эти записи.

### 23.6. S5-12 — read-маркеры и «Забыть прочитанное»

Объект замера — запись `S510B A` (`out/s5-scheduler2.json → s512_*`):

| Шаг | Ответ | Запись в `GET /rss/list/41` |
|---|---|---|
| `POST /rss/rss/{id}/mark-read` | `{status:"READ"}` | нет ✅ |
| `POST /rss/refresh/...` | `{ok:true, seen:2, skipped:2}` | нет ✅ (маркер/строка удержали) |
| `DELETE /read-markers/41` | 200 `Read markers forgotten` | — |
| `POST /rss/refresh/...` | `{ok:true, seen:2, skipped:2}` | **нет** ❌ |
| `POST /rss/rss/{id}/mark-unread` | `{status:"NEW"}` | есть ✅ |
| `POST /rss/refresh/...` | `{ok:true, seen:2, skipped:2}` | есть ✅ |

**Вывод: ⚠️.** Маркеры работают в обе стороны, но ожидание плана «после `forget` ранее
прочитанное возвращается в ленту» выполняется только для записей, которых в БД уже нет: у
`S510B A` строка осталась в статусе `READ`, а `saveIfNew` (`RssLoaderService:237-251`) пропускает
запись по любому из двух условий — есть маркер **или** есть строка. Отдельно: `purgeExpired`
удаляет маркеры старше `readTtlDays` (по умолчанию = `daysForSetRead`), поэтому «забыть
прочитанное» частично делает и сама джоба. UI-копия при этом размыта: «ранее прочитанные статьи
**могут** появиться снова» (`settings.feeds.forget*`) — что точно описывает фактическое
поведение, но не объясняет пользователю, почему не появились его статьи.

### 23.7. S8-6 — каскад удаления профиля

Создан временный профиль `POST /user/create {userName:"E2E S8-6 cascade"}` → id **88**
(сид-группа `DEFAULT`, `defaultCronExpression="0 */15 * ? * *"`), к нему добавлен фид с двумя
записями и read-маркером, затем `DELETE /user-config/delete/88` → 200 `Deleted Successfully`
(`out/s8-6-cascade.json`):

| Проверка после удаления | Результат |
|---|---|
| `GET /user/find` | профиля 88 нет |
| `GET /user-config/find/88` | **200 с пустой строкой** (не 404) |
| `GET /user-config/88/settings` | **200 с пустой строкой** |
| `GET /feeds/88` | `[]` |
| `GET /rss/list/88` | `[]` |
| `GET /rss/unread-count/88` | `{unread:0}` |
| профиль 41 (текущий) | не затронут: unread 41, 8 фидов |
| `DELETE /user-config/delete/41` (текущий) | **500** `RssReaderException: You can't delete this config, this is current user!` + полный Java-stacktrace в поле `trace` |

**Вывод: ✅** — каскад (`UserFacadeService.deleteConfigById:44-53`: записи, фиды, read-маркеры,
сам профиль) чистит всё наблюдаемое; удаление текущего профиля корректно отклонено (защита
есть), но ответ — 500 со stacktrace в теле, что уже зарегистрировано как DEF-27. Пустой-200
вместо 404 на `find/{id}` и `{id}/settings` — тот же стиль ответов, что DEF-58. Побочное
наблюдение: `POST /user/create` с телом без `userName` создаёт профиль с `userName=null` —
валидации обязательного имени на бэкенде нет (UI её делает).

### 23.8. Состояние данных после раздела

Харнесы удалили свои фиды (`dropFeeds` по префиксу `E2E S5-`) и осиротевшие записи
(`DELETE /rss/rss/{id}` → 6× `status:"READ"`; удалось удалить только то, что отдаёт
`GET /rss/list`, READ-строки API не показывает). Фиды 41 на конец раздела: `E2E Broken`,
`E2E Unreachable`, `E2E XSS`, `E2E BadLinks`, `E2E Huge`, `E2E OK renamed`; unread 36.
Настройки 41 и `defaultUserId=41` восстановлены. Остатки для финального cleanup: записи
`S57*`, `S58*`, `S510*`, `S511*` (READ-строки, недоступны из API) и профили 52/53.
