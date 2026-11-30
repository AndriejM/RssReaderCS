
---

## 22. Хвост S4-13: гонка при загрузке полного текста (30.11.2026, 18:40…18:50)

### 22.1. Мешающий фактор и как его убрали

Первый прогон кейса оказался невоспроизводимым: при `isSetClickedRssToRead = true` (базовая
конфигурация стенда) клик по заголовку сразу помечает запись прочитанной, она уходит из
«непрочитанного» списка, и выбор соскакивает на соседнюю строку — в `duringA` уже выбран
следующий элемент. Это само по себе поведение из S3/S4 (ожидаемое), но оно ломает сценарий S4-13.

Поэтому на время прогона флаг глобально выключался через `POST /app-config/save` и возвращался
в `finally` (`appConfigRestored: true`, `restoreStatus: 200`). Конфигурация стенда не изменена.

### 22.2. Методика

`.e2e-fixtures/s4-13-fulltext.js` (CDP, тот же harness, что и §18/§19):

- мок `POST /rss/rss/{id}/full-text` отвечает не реальным текстом, а маркером
  `FULLTEXT_MARKER_A` / `FULLTEXT_MARKER_B` по порядку запроса;
- задержки расставлены так, чтобы **ответ A приходил ПОСЛЕ ответа B**: A — 6000 мс, B — 800 мс;
- сценарий: выбрать запись 11 → «Полный текст» → через ~700 мс выбрать запись 12 → «Полный текст»
  → дождаться обоих ответов, затем ещё два снимка панели;
- панель читается из `main.innerText` по маркерам, выбор — по `aria-selected="true"`.

Прогон выполнен дважды, результат идентичен (детерминированный мок).

### 22.3. Результаты

| Шаг | Выбрано | В панели | `loading` | Вывод |
|---|---|---|---|---|
| `duringA` (A грузится) | item 11 | пусто | `true` | ок |
| `afterSwitch` (сразу после выбора B) | item 12 | пусто | `true` | ок — `select()` сбрасывает `fullText` (`rss-list.page.tsx:257-260`) |
| `duringB` (B грузится) | item 12 | пусто | `true` | ок |
| `afterBoth` (оба ответа пришли) | **item 12** | **`FULLTEXT_MARKER_A`** | `false` | **FAIL** — текст чужой записи |
| `settled` (+2 с) | **item 12** | **`FULLTEXT_MARKER_A`** | `false` | залило окончательно, само не проходит |

Заголовки панели при этом принадлежат записи B: `head` =
`http://localhost:8081/article-1.html?i=12 FULLTEXT_MARKER_A …`, т.е. ссылка/шапка от одной
записи, а текст тела — от другой. `hasB: false` — ответ B был перезаписан.

**S4-13 → ❌ FAIL → DEF-61.**

### 22.4. DEF-61 — причина в коде

`rss-frontend/src/features/rss-list/rss-list.page.tsx:363-381`:

```ts
const loadFullText = useCallback(async (item: RssItem) => {
    if (item.id === null) return;
    setFullTextLoading(true);
    setFullTextError(null);
    try {
        const result = await getRssFullText(item.id);
        setFullText(result);          // ← нет проверки, что item.id всё ещё выбран
        if (result.error) setFullTextError(result.error);
    } catch {
        setFullText(null);
        setFullTextError(t("reader.fullTextError"));
    } finally {
        setFullTextLoading(false);    // ← и здесь: гасит индикатор чужого запроса
    }
}, [t]);
```

- `AbortController` в файле нет (`rg AbortController|abort` — 0 совпадений), запрос не отменяется;
- в `then` нет сравнения `item.id` с текущим `rssId` — поздний ответ «побеждает»;
- `setFullTextLoading(false)` в `finally` выполняется для любого ответа, поэтому индикатор
  загрузки снимается раньше времени (видно на `afterBoth`: `loading: false`, хотя панель уже
  показывает неверный текст).

Минимальное исправление — снимок `const id = item.id` и `if (rssIdRef.current !== id) return;`
перед `setFullText`/`setFullTextError`/`setFullTextLoading`, либо `AbortController` с
`signal` в `getRssFullText`. Тот же путь используется клавиатурой (`:477`) и кнопкой (`:587`),
так что правка покрывает оба входа.

### 22.5. Побочное наблюдение (в дефект не оформлено)

Сброс `fullText` в `select()` работает корректно: между выбором B и приходом любого ответа в
панели пусто, «залипшего» текста предыдущей записи нет. Проблема только в порядке ответов.

### 22.6. Состояние стенда после кейса

`isSetClickedRssToRead` восстановлен в `true` (проверено `GET /app-config/get`), записей не
создавалось и не удалялось, мок жил только в закрытой вкладке harness'а.
