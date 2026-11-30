
---

## 25. S11-7 — «пустая БД» (30.11.2026, 23:55–00:05)

Харнес `.e2e-fixtures/s11-7-empty.js`, данные `out/s11-7-empty.json`.

Настоящую БД (`%USERPROFILE%/data/rssreader`, H2 file, `AUTO_SERVER`) не пересоздавали — это
рабочие данные разработки. Вместо этого два прогона, дающие приложению ровно те же ответы,
какие дала бы пустая БД:

- **A — живой бэкенд, `defaultUserId = 999999`** (профиля нет): реальные HTTP-ответы;
- **B — мок**: `GET /app-config/get` → `defaultUserId: null`, `GET /user/find` → `[]`,
  `/user-config/*` → 404 (патч по п.7 §14.7, без CDP Fetch).

Стартовый набор запросов приложения (замер тем же харнесом): `GET /app-config/get`,
`GET /user/find`, `GET /rss/unread-count/{id}`, `GET /user-config/{id}/settings`,
`GET /rss/list/{id}`, `GET /user-config/find/{id}`, `GET /rss/rss/{itemId}`.

### 25.1. B — приложение реально «пусто»: ожидание плана выполняется

Текст страницы: `Фиды · Все фиды · 0 ? · 0 показано / 0 непрочитано · RSS не выбран`.
Ни одного запроса к `/rss/list` и `/feeds`, `uncaught = 0`, ошибок в консоли нет,
error-границы нет. Хоткей `R` → тост **«Пользователь не выбран.»** = `common.noUser` ✅.
Страница настроек открывается штатно (профили пустые, «Настроено фидов: 0»).

**S11-7: PASS** — на пустом состоянии UI показывает пустые счётчики и `common.noUser`,
не падает и не уходит в бесконечные запросы.

### 25.2. A — конфиг указывает на несуществующий профиль: падение всего UI

`defaultUserId = 999999` (реальный бэкенд). Все четыре запроса по этому id возвращают
**200 с пустым телом** (`/rss/unread-count/999999`, `/user-config/999999/settings`,
`/rss/list/999999`, `/user-config/find/999999` — семейство DEF-58), и приложение
**полностью разваливается** в error-границу роутера:

```
Что-то пошло не так
Cannot read properties of undefined (reading 'groups')
[Повторить]
```

`console.error`: `The above error occurred in the <RssListPage> component` +
`React Router caught the following error during render`. Повторная попытка (хоткей `R`)
бесполезна — страницы уже нет, запросов не уходит.

Причина — `rss-list.page.tsx:203`:

```ts
const list = userConfig?.userConfigPayload.groups.flatMap((group) => group.rssConfigs) ?? [];
```

Опциональная цепочка обрывается на `userConfig`, а тело пустого ответа — `""`, поэтому
`userConfig?.userConfigPayload` даёт `undefined` и `.groups` бросает `TypeError`.
Сценарий жизненный: профиль удаляют (S8-4…S8-6), а `defaultUserId` продолжает на него
указывать (сам по себе он не сбрасывается — см. DEF-27). → **DEF-70**.

**Итог по S11-7: ⚠️** — пустое состояние обработано корректно (PASS), но «висячая» ссылка на
удалённый профиль роняет приложение (FAIL, DEF-70).
