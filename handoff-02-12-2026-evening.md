# Передача следующей сессии (02.12.2026, вечер)

Предыстория — `handoff-02-12-2026.md` (состояние на `8506a95`, план §4). Этот файл — что
произошло 02.12 дальше и на чём именно всё остановилось. Журнал — `test-results-29-11-2026.md`
(последний блок **§34**), харнесы — `.e2e-fixtures/`, правила — `.e2e-fixtures/README.md`.

Перед началом: сущности **`RssReader E2E Resume Point`** и **`RssReader E2E Harness Rules`**
в постоянной памяти — там детали по каждому дефекту и Radix-грабли §34.

## 1. Что закрыто 02.12

| Блок | Дефекты | Коммиты |
|---|---|---|
| §33 — перепроверка после §32 + правки | **DEF-9** (P2), **DEF-10**, **DEF-21**, **DEF-53** (все P3) | `6c53581` fix · `4cfbc23` test(e2e) · `a0d4f12` docs |
| §34 — DEF-48 | **DEF-48** (P2, модальность диалогов + возврат фокуса) | **НЕ ЗАКОММИЧЕНО** (см. §2) |

Счётчики после §34: заведено 70 (DEF-1…DEF-72 без DEF-4 и DEF-14) — **FIXED 34, OPEN 0,
FAIL 31 (P2 14 / P3 17), не воспроизводится 4, кандидат 1**. Активных **32, P1 среди них нет**.
Следующий свободный ID — **DEF-73**.

## 2. Незаконченное: DEF-48 ждёт коммита

Код готов, ворота зелёные, отчёт написан, рабочее дерево:

```
 M rss-frontend/src/features/rss-list/rss-list.page.tsx     диалог «?» → настоящая <table> + DialogDescription
 M rss-frontend/src/shared/i18n/i18n.ts                     reader.shortcutsDesc × 7 словарей
 M rss-frontend/src/shared/ui/kit/alert-dialog.tsx          aria-modal + хук
 M rss-frontend/src/shared/ui/kit/dialog.tsx                aria-modal + хук
 M test-results-29-11-2026.md                               §34 + §20 (шапка/таблица/разбивка/§20.4/§20.5)
?? rss-frontend/src/shared/lib/use-opener-focus.ts          новый хук
?? rss-frontend/src/shared/ui/kit/dialog.test.tsx           6 тестов
?? .e2e-fixtures/def48-dialogs.js                           харнес
?? .e2e-fixtures/out/def48-dialogs.json, out/def48-baseline.txt  замеры до/после
```

Предложенное разбиение (коммитить **только по явной просьбе**):

1. `fix(frontend): make kit dialogs modal and return focus to their opener` — 4 правки + хук + i18n;
2. `test(e2e): add the dialog modality and focus-return harness` — харнес + `dialog.test.tsx` + JSON;
3. `docs: record the fix of DEF-48` — отчёт.

Перед коммитом — `git ls-files --eol --modified` (ловушка с CRLF из §5 прошлого хендоффа).

Суть правки: `aria-modal="true"` + возврат фокуса на открывающий контрол через
`useOpenerFocusRestore({ onOpenAutoFocus, onCloseAutoFocus })`. Правка в ките, поэтому её
получают все 7 диалогов. Замер (`.e2e-fixtures/def48-dialogs.js` → `out/def48-dialogs.json`):
8/8 диалогов `aria-modal="true"`; после `Esc`/«Отмена»/оверлея фокус на открывающей кнопке
(202…218 мс); диалог «?» — `table=1 tr=13 th=13` + описание; ловушка фокуса 0 выходов
(регрессии нет); `uncaughtShown: 0`. У 2 AlertDialog клик по оверлею закрытия не делает —
семантика Radix `alertdialog`, зафиксировано как ожидаемое, не дефект.

## 3. Незаконченное: замер по DEF-73 (кандидат, ID ещё не заведён)

Находка описана в отчёте, **§34.5**, но отдельной пробой не проверялась и в §20 не внесена.

Корень (`rss-frontend/src/features/settings/user-config-settings.tsx:101`):

```tsx
<Accordion type='single' collapsible className='w-full space-y-2' defaultValue='item-1'>
  {userConfig?.userConfigPayload.groups.map((group, index) => (
    <AccordionItem value={group.uuid} key={index} className='rounded-md border!'>
```

`defaultValue='item-1'` не совпадает ни с одним `value={group.uuid}` → ни одна группа не
развёрнута по умолчанию, а `GroupView` целиком лежит внутри `AccordionContent`
(`group-view.tsx`), то есть в свёрнутом состоянии его **нет в DOM**. Практический смысл: на
`/settings` при заходе пользователь видит только названия групп; чтобы добраться до
«Добавить rss-ленту» / строк фида, надо сначала кликнуть заголовок группы. Харнесу `def48-dialogs.js`
пришлось разворачивать первую аккордеон-кнопку (см. комментарий у `[data-slot="accordion-trigger"]`),
иначе эти два диалога не измерить.

Что должен померить харнес (только чтение, ничего не сохраняет — переключение аккордеона API
не дёргает):

1. на `/settings`: число `[data-slot="accordion-item"]`, у каждого `data-value` и `data-state`,
   у триггера `aria-expanded` / `aria-controls` / `aria-labelledby`;
2. есть ли `[data-slot="accordion-content"]` и таблица фидов в DOM в исходном состоянии;
3. число контролов `GroupView` по `aria-label` до и после клика по триггеру: `group.addRss`
   («Добавить rss-ленту»), `group.loadNow` («Загрузить сейчас»), `group.modifyRss`,
   `group.removeRss`, `group.modifyGroup` («Изменить группу»), `group.removeGroup` — ключи
   взяты из `group-view.tsx`, `rss-delete.tsx`, `group-delete.tsx`;
4. клавиатурная достижимость: от триггера N нажатий Tab — попадают ли контролы `GroupView`
   в порядок обхода в свёрнутом состоянии;
5. состояние после перезагрузки (Radix uncontrolled → снова свёрнуто) и сохраняется ли выбор
   пользователя между визитами на `/settings`.

Ожидаемое поведение надо **спросить у пользователя**: разворачивать ли первую группу по
умолчанию (`defaultValue={groups[0]?.uuid}`) или свёрнутый вид — норма (тогда правка — убрать
мёртвый `defaultValue='item-1'`, который ни на что не влияет). Только после ответа заводить
DEF-73 и нести строку в §20.1 + разбивку §20.2.

## 4. Ворота качества (зелёные на текущем рабочем дереве)

| Проверка | Команда | Результат |
|---|---|---|
| типы | `rtk npx tsc -b --pretty false` (в `rss-frontend`) | ошибок нет |
| линт | `rtk npx eslint .` | замечаний нет |
| юнит-тесты | `rtk npx vitest run` | **89 тестов, 10 файлов** (было 83/9) |
| сборка | `rtk npm run build` | успешно (warning про чанк — норма) |
| бэкенд | `cd rss-backend; rtk mvn test` | 146 тестов — **не запускался 02.12, бэкенд не тронут** |
| расширение | `cd rss-chrome; rtk npm test` | 29 тестов — не запускался |
| валидаторы отчёта | `rtk node .e2e-fixtures/out/check.js`, `out/check91.js` | чисто, кроме 2 ложных `row-count mismatch` (стр. 13 и ~1352) |

## 5. Стенд

Оставлен **работающим** (проверить перед прогоном): бэкенд `:8080`, Vite `:5173` (только
`[::1]`), фикстуры `:8081`, Chrome пользователя с CDP `127.0.0.1:9222`.

БД: профиль `DEFAULT` id 1, язык `ru`, 1 группа с 3 фидами, `columnWidths` 376/420,
`rowHeights` 72/474, `isSetClickedRssToRead: true` — харнесы §33/§34 ничего не меняли.

## 6. План дальше (порядок из §4 прошлого хендоффа, хвост a11y почти исчерпан)

1. **DEF-73** — снять замер (§3 этого файла), спросить ожидаемое поведение, завести дефект.
2. **DEF-56** (P2) — контраст палитры ниже WCAG (`--border` 1,26:1, meta выбранной строки
   4,01…4,35:1, 9px-аватар). Последняя a11y-правка и самая дорогая: токены Tailwind v4.
3. **DEF-25** (P3) — i18n: тост об успехе на предыдущей локали; инфраструктура
   `def49-54-i18n-a11y.js`.
4. **Бэкенд-блок (9)** — DEF-19, DEF-27, DEF-29, DEF-30, DEF-33, DEF-44, DEF-62, DEF-63,
   DEF-64; по харнесу на каждый, ворота `mvn test`.
5. Остальной P2-фронтенд (DEF-3, DEF-7, DEF-11, DEF-15, DEF-16, DEF-24, DEF-26), затем
   P3-группы — перечни в §4 `handoff-02-12-2026.md`.

**Не трогать:** DEF-47 (баг `leo-query`, guard уже стоит), DEF-46 (дубль DEF-30), DEF-4 и
DEF-14 (не заводить, §20.3); DEF-13 — только перепроверять, не закрывать.

## 7. Ловушки, найденные 02.12

- **Radix `@radix-ui/react-dialog` 1.3.1, три вещи, на которые ушла почти вся работа по DEF-48:**
  1. `DialogContent` кита живёт в DOM с первой строки страницы (Root рендерит детей всегда, а не
     только при `open`), поэтому `document.activeElement` в его хуках/эффектах — элемент страницы,
     а не открывающий контрол; в jsdom `focusin` приходит **после** монтирования контента, так что
     глобальный `focusin`-трекер тоже не годится;
  2. единственный надёжный момент захвата открывающего — `onOpenAutoFocus` (FocusScope зовёт его
     при монтировании контента, до `focusFirst`);
  3. Radix сам делает `focus(previouslyFocusedElement ?? body)` **после** нашего `onCloseAutoFocus`
     — без `event.preventDefault()` возврат фокуса затирается. Собственный возврат Radix идёт
     через `context.triggerRef`, а он пуст у всех управляемых диалогов (триггер есть только в
     `user-creator.tsx`).
- Radix держит диалог в DOM во время анимации выхода: элемент с `data-state="closed"` нельзя
  считать открытым; фокус усаживается после удаления (~200 мс) — ждать исчезновения элемента и
  двух одинаковых снимков фокуса.
- `aria-modal` Radix не навешивает вовсе; изоляция фона — `hideOthers` → массовый `aria-hidden`
  (26…29 элементов).
- eslint `react-refresh/only-export-components`: файл не может экспортировать компонент и
  не-компонент вместе — хук держим в `use-opener-focus.ts` без компонентов.
- `page.viewportSize()` на CDP-подключённой странице → `null`; размеры мерить внутри страницы
  (`window.innerWidth/innerHeight`).
- `rtk` режет длинные однострочные выводы и портит кириллицу: сводки — в файл через
  `Out-File -Encoding utf8`, читать встроенным `read`.
