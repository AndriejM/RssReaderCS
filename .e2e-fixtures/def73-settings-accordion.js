/**
 * DEF-73 — аккордеон групп на /settings (03.12.2026).
 *
 * Корень был в `src/features/settings/user-config-settings.tsx`: `<Accordion defaultValue='item-1'>`,
 * а элементы рендерятся как `<AccordionItem value={group.uuid}>` — совпадения нет ни у одного,
 * поэтому по умолчанию не развёрнута ни одна группа. Весь `GroupView` (таблица фидов, «Добавить
 * rss-ленту», «Загрузить сейчас», «Изменить rss-ленту», «Удалить RSS-ленту», «Изменить группу»,
 * «Удалить группу») лежит внутри `AccordionContent`, а `AccordionItem` — это обёртка над
 * `Collapsible`, где `CollapsibleContentImpl` рендерит `children: isOpen && children`
 * (@radix-ui/react-collapsible/dist/index.mjs:137). То есть свёрнутая группа отсутствует не только
 * в дереве доступности, но и в DOM вовсе.
 *
 * Что меряет харнес (всё — только чтение):
 *  1. исходное состояние: элементы, их `data-state`, `aria-expanded`/`aria-controls` триггера,
 *     смонтирован ли `AccordionContent` и есть ли в нём таблица фидов и кнопки `GroupView`;
 *  2. клавиатурная достижимость: путь Tab от триггера — попадают ли контролы `GroupView`
 *     в порядок обхода, и сколько Tab-остановок стоит триггер от начала страницы;
 *  3. переключение с клавиатуры (Enter / Space) — состояние обязано перевернуться в обе стороны;
 *  4. разворачивание кликом и число контролов `GroupView` до/после;
 *  5. состояние после перезагрузки и после ухода/возврата на /settings;
 *  6. что аккордеон не дёргает бэкенд: дельта `window.__h.reqs` на переключения = 0.
 *
 * Начальное состояние не предполагается: харнес читает `aria-expanded` перед каждым действием и
 * сверяет, что оно перевернулось, — поэтому одинаково описывает и «до» (свёрнуто), и «после»
 * (развёрнуто) и остаётся регресс-пробой на будущее.
 *
 * Правила §14.7: перехвата трафика нет, CDP только читает, своя вкладка закрывается в finally.
 * БЭкенД НЕ МУТИРУЕТСЯ: клики только по триггеру аккордеона, ни одна форма не сохраняется.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

/** Снимок аккордеона и контролов GroupView изнутри страницы. */
const STATE = () => {
    // Кнопки GroupView по aria-label (язык приложения ru, ключи i18n из group-view.tsx).
    // Внутри функции-аргумента page.evaluate: наружные константы страницы не видны (§14.7 п.2).
    const KEYS = {
        addRss: /Добавить rss-ленту|Add rss config/i,
        loadNow: /Загрузить сейчас|Load now/i,
        modifyRss: /Изменить rss-ленту|Modify rss config/i,
        removeRss: /Удалить RSS-ленту|Remove RSS config/i,
        modifyGroup: /Изменить группу|Modify group/i,
        removeGroup: /Удалить группу|Remove group/i,
    };
    const countBy = (rx) => [...document.querySelectorAll("button[aria-label]")]
        .filter((b) => rx.test(b.getAttribute("aria-label") || "")).length;
    const items = [...document.querySelectorAll('[data-slot="accordion-item"]')];
    return {
        roots: document.querySelectorAll('[data-slot="accordion"]').length,
        items: items.map((it) => {
            const tr = it.querySelector('[data-slot="accordion-trigger"]');
            const ct = it.querySelector('[data-slot="accordion-content"]');
            const header = tr ? tr.closest("h1,h2,h3,h4,h5,h6") : null;
            return {
                // data-value в DOM нет: AccordionItem выбрасывает value из атрибутов, так что
                // расхождение defaultValue и value={group.uuid} инспектору не видно.
                value: it.getAttribute("data-value"),
                itemState: it.getAttribute("data-state"),
                triggerText: String(tr && tr.textContent || "").trim().slice(0, 40),
                triggerId: tr && tr.id,
                expanded: tr && tr.getAttribute("aria-expanded"),
                controls: tr && tr.getAttribute("aria-controls"),
                labelledBy: tr && tr.getAttribute("aria-labelledby"),
                headerTag: header && header.tagName,
                headerId: header && header.id,
                contentInDom: !!ct,
                contentState: ct && ct.getAttribute("data-state"),
                contentHidden: ct ? String(ct.getAttribute("hidden")) : null,
                contentRole: ct && ct.getAttribute("role"),
                contentLabelledBy: ct && ct.getAttribute("aria-labelledby"),
                contentChildren: ct ? ct.querySelectorAll("*").length : 0,
                contentTables: ct ? ct.querySelectorAll("table").length : 0,
                contentBodyRows: ct ? ct.querySelectorAll("tbody tr").length : 0,
            };
        }),
        contents: document.querySelectorAll('[data-slot="accordion-content"]').length,
        // Что реально видит пользователь на странице целиком.
        pageTables: document.querySelectorAll("main table").length,
        pageFeedRows: document.querySelectorAll("main tbody tr").length,
        groupView: Object.fromEntries(Object.entries(KEYS).map(([k, rx]) => [k, countBy(rx)])),
        // Есть ли где-то персистентность выбора пользователя (её нет: это store id профиля).
        storageKeys: Object.keys(localStorage).sort(),
    };
};

/** Сколько групп развёрнуто по снимку. */
const opened = (s) => s.items.filter((i) => i.expanded === "true").length;
/** Сколько кнопок GroupView в DOM по снимку. */
const buttons = (s) => Object.values(s.groupView).reduce((a, b) => a + b, 0);

/** Путь Tab от текущего элемента: куда попадает фокус и попадает ли внутрь AccordionContent. */
async function tabPath(page, n) {
    const path = [];
    for (let i = 0; i < n; i++) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(40);
        path.push(await page.evaluate(() => {
            const a = document.activeElement;
            if (!a) return { tag: null };
            return {
                tag: a.tagName,
                name: String(a.getAttribute("aria-label") || a.textContent || a.type || "")
                    .trim().replace(/\s+/g, " ").slice(0, 30),
                inAccordion: !!a.closest('[data-slot="accordion"]'),
                inContent: !!a.closest('[data-slot="accordion-content"]'),
            };
        }));
    }
    return path;
}

async function main() {
    return run("def73-settings-accordion", async ({ page, snap, keep }) => {
        const res = {};
        keep(res);
        await page.addInitScript(installPatch);
        await page.addInitScript(initEnv, "ru");

        await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-slot="accordion-item"]', { timeout: 20000 });
        await page.waitForTimeout(900);

        // ── 1. исходное состояние (ничего не трогали) ────────────────────────────────────
        res.initial = await page.evaluate(STATE);
        res.initial.openCount = opened(res.initial);
        res.initial.buttons = buttons(res.initial);
        res.initial.reqsBefore = await page.evaluate(() => window.__h.reqs.length);

        const trigger = page.locator('[data-slot="accordion-trigger"]').first();
        const state = () => page.evaluate(STATE);
        /** Навести фокус на триггер и убедиться, что он не ушёл — иначе жмём не тот контрол. */
        const focusTrigger = async () => {
            await trigger.focus();
            const on = await page.evaluate(() => document.activeElement
                && document.activeElement.getAttribute("data-slot") === "accordion-trigger");
            if (!on) throw new Error("фокус ушёл с аккордеон-триггера");
        };
        /** Одно нажатие клавиши → перевернулось ли состояние. */
        const keyToggle = async (key) => {
            await focusTrigger();
            const before = opened(await state());
            await page.keyboard.press(key);
            await page.waitForTimeout(450);
            const after = await state();
            return { before, after: opened(after), toggled: opened(after) !== before };
        };

        // ── 2. сколько Tab от начала страницы стоит заголовок первой группы ───────────────
        // Замерится первым и только на свежей странице: blur() в Chrome не сбрасывает точку
        // продолжения Tab, поэтому сфокусированный ранее контрол превращает счётчик в обход
        // страницы по кругу (на этом первый замер дал 24 вместо реальных 14).
        res.tabsToTrigger = await (async () => {
            for (let i = 1; i <= 60; i++) {
                await page.keyboard.press("Tab");
                await page.waitForTimeout(30);
                if (await page.evaluate(() => document.activeElement
                    && document.activeElement.getAttribute("data-slot") === "accordion-trigger")) return i;
            }
            return -1;
        })();

        // ── 3. клавиатурная достижимость в исходном состоянии (фокус уже на триггере) ─────
        await focusTrigger();
        res.tabFromTrigger = await tabPath(page, 12);
        res.tabStopsInsideGroup = res.tabFromTrigger.filter((s) => s.inContent).length;

        // ── 4. переключение с клавиатуры: Enter и Space переворачивают в обе стороны ──────
        res.enter = await keyToggle("Enter");
        res.enterBack = await keyToggle("Enter");
        res.space = await keyToggle("Space");
        res.spaceBack = await keyToggle("Space");

        // ── 5. развёрнутое состояние: разворачиваем, только если свёрнуто ─────────────────
        const t0 = Date.now();
        if (!opened(await state())) {
            await trigger.click();
            await page.waitForSelector('[data-slot="accordion-content"] table', { timeout: 4000 })
                .catch(() => {});
        }
        res.expandMs = Date.now() - t0;
        await page.waitForTimeout(400);
        res.expanded = await state();
        res.expanded.openCount = opened(res.expanded);
        res.expanded.buttons = buttons(res.expanded);

        // ── 5b. Tab по развёрнутой группе: контролы GroupView в порядке обхода ────────────
        await focusTrigger();
        res.expandedTabPath = await tabPath(page, 12);
        res.expandedTabStopsInsideGroup = res.expandedTabPath.filter((s) => s.inContent).length;

        // ── 6. аккордеон не должен дёргать бэкенд ─────────────────────────────────────────
        res.reqsAfterToggle = await page.evaluate(() => window.__h.reqs.length);
        res.reqsDelta = res.reqsAfterToggle - res.initial.reqsBefore;
        res.reqsSinceLoad = await page.evaluate(() =>
            window.__h.reqs.slice(-12).map((r) => `${r.m} ${r.p} ${r.s}`));

        // ── 7. перезагрузка ───────────────────────────────────────────────────────────────
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-slot="accordion-item"]', { timeout: 20000 });
        await page.waitForTimeout(900);
        res.afterReload = await state();
        res.afterReload.openCount = opened(res.afterReload);
        res.afterReload.buttons = buttons(res.afterReload);

        // ── 8. уходит и возвращается: состояние между визитами на /settings ───────────────
        await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(900);
        await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-slot="accordion-item"]', { timeout: 20000 });
        await page.waitForTimeout(900);
        res.afterReturn = await state();
        res.afterReturn.openCount = opened(res.afterReturn);
        res.afterReturn.buttons = buttons(res.afterReturn);

        res.summary = {
            groups: res.initial.items.length,
            openOnLoad: res.initial.openCount,
            buttonsOnLoad: res.initial.buttons,
            feedRowsOnLoad: res.initial.pageFeedRows,
            contentNodesOnLoad: res.initial.items[0] && res.initial.items[0].contentChildren,
            tabStopsInsideGroupOnLoad: res.tabStopsInsideGroup,
            tabsToTrigger: res.tabsToTrigger,
            keyboardToggles: [res.enter, res.enterBack, res.space, res.spaceBack]
                .every((t) => t.toggled),
            buttonsWhenExpanded: res.expanded.buttons,
            feedRowsWhenExpanded: res.expanded.pageFeedRows,
            tabStopsInsideGroupExpanded: res.expandedTabStopsInsideGroup,
            openAfterReload: res.afterReload.openCount,
            buttonsAfterReload: res.afterReload.buttons,
            openAfterReturn: res.afterReturn.openCount,
            buttonsAfterReturn: res.afterReturn.buttons,
            reqsDeltaOnToggle: res.reqsDelta,
        };

        res.diag = { settings: await snap("settings") };
        res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
        res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
        return res;
    });
}

main().then((r) => {
    if (r.error) console.log("ERROR", r.error);
}).catch((e) => {
    console.error("HARNESS FAILED:", e.message);
    process.exit(1);
});
