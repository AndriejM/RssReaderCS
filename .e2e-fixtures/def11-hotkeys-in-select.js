/**
 * DEF-11 — глобальные хоткеи читалки срабатывают, когда открыт селектор пользователя
 * (03.12.2026, кейсы S1-5 / S13-7).
 *
 * Ожидалось: пока открыт поповер, хоткеи читалки подавляются — выбор в ленте не меняется,
 * новые вкладки не открываются. Фактически `Enter` открывает ссылку активной записи в новой
 * вкладке и (при isSetClickedRssToRead=true) помечает её прочитанной.
 *
 * Причина: обработчик keydown висит на `window` (rss-list.page.tsx) и отсекает только
 * INPUT/TEXTAREA/contentEditable и ctrl/meta/alt. Элементы Radix Select (role=option внутри
 * портала) под это условие не попадают. Часть клавиш уже спасает проверка
 * `event.defaultPrevented` — Radix вызывает preventDefault на стрелках и typeahead, поэтому
 * `ArrowDown` и `/` не текут, а `Home`, `End`, `PageDown`, `Enter`, `m`, `u` — текут.
 *
 * Что меряет харнес:
 *  A — контроль: при ЗАКРЫТОМ селекторе клавиши обязаны двигать выбор в ленте. Без этого
 *      блока «после» нельзя отличить починку от сломанного хоткея;
 *  B — открыт селектор: те же клавиши + `Enter`/`m`/`u`;
 *  C — `/` при открытом селекторе (Radix перехватывает typeahead сам).
 *
 * Признак сработавшего хоткея — метка на активном элементе, а не индекс и не заголовок
 * выбранной записи: лента на стенде пересобирается (приходит фоновое обновление), и по
 * индексу/заголовку шум неотличим от движения. Перед нажатием активному элементу ставится
 * уникальный `__hMark`; если после нажатия фокус остался на том же элементе — обработчик
 * читалки не сработал (move() всегда уводит roving-фокус на новую запись).
 *
 * Мутации и их откат (п.7 §14.7): `Enter` в открытом селекторе выбирает пользователя →
 * `POST /app-config/save` + `reload()`, `Enter` читалки помечает запись прочитанной, `m`
 * переключает статус. Харнес снимает `GET /app-config/get` и множество id непрочитанных до
 * прогона, а в `finally` возвращает конфигурацию, статусы (`POST /rss/rss/{id}/mark-unread`
 * и `mark-read`) и закрывает вкладки, открытые прогоном. Чужие вкладки не трогаем.
 * `f` (полный текст), `r` (обновить все фиды) и `d`/`Delete` не проверяются: они идут этим
 * же обработчиком, а цена замера — сетевой шторм или удаление данных.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

/**
 * Снимок состояния изнутри страницы. Все регулярки — внутри функции: наружные константы
 * Node в page.evaluate не видны (§14.7 п.2).
 */
const STATE = () => {
    const box = [...document.querySelectorAll('[role="listbox"]')]
        .find((b) => /Заголовки|Headlines/i.test(b.getAttribute("aria-label") || ""));
    const opts = box ? [...box.querySelectorAll('[role="option"]')] : [];
    const selIdx = opts.findIndex((o) => o.getAttribute("aria-selected") === "true");
    const pop = document.querySelector('[data-slot="select-content"]');
    const active = document.activeElement;
    return {
        readerOptions: opts.length,
        readerSelIdx: selIdx,
        selectOpen: !!pop,
        activeTag: active ? active.tagName.toLowerCase() : null,
        activeRole: active ? active.getAttribute("role") : null,
        activeInPopover: !!active && !!active.closest('[data-slot="select-content"], [data-radix-portal]'),
        dom: document.getElementsByTagName("*").length,
        uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
    };
};

/** Ставит уникальный метку на активный элемент; возвращает номер метки. */
const MARK = () => {
    window.__hSeq = (window.__hSeq || 0) + 1;
    const el = document.activeElement;
    if (el) el.__hMark = window.__hSeq;
    return window.__hSeq;
};

/** Жив ли фокус на помеченном элементе (то есть хоткей читалки не уводил выбор). */
const CHECK = (seq) => {
    const el = document.activeElement;
    return { focusKept: !!el && el.__hMark === seq };
};

/** Множество id непрочитанных записей — по нему откатываются статусы. */
const unreadIds = async () => {
    const list = await api("GET", "/rss/list/1");
    return new Set(((list.body || []).filter((i) => i.status !== "READ")).map((i) => i.id));
};

/** Клавиши читалки (Enter — последней: она выбирает пользователя и перезагружает страницу). */
const KEYS = ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "j", "k", "m", "u", "Enter"];

run("def11-hotkeys-in-select", async ({ page, context, mock, keep }) => {
    const res = {};
    keep(res);

    const appBefore = await api("GET", "/app-config/get");
    const payload = appBefore.body && appBefore.body.appConfigPayload;
    res.appConfigBefore = payload
        ? { defaultUserId: payload.defaultUserId, isSetClickedRssToRead: payload.isSetClickedRssToRead }
        : { status: appBefore.status };
    res.unreadBefore = (await api("GET", "/rss/unread-count/1")).body;
    const before = await unreadIds();
    res.unreadIdsBefore = before.size;

    // Вкладки, которые были в браузере до нас (включая нашу) — их не закрываем.
    const preexisting = new Set(context.pages());
    const extraTabs = () => context.pages().filter((p) => !preexisting.has(p)).length;
    res.tabsExtraStart = extraTabs();

    const openReader = async () => {
        await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[role="option"][data-rss-option-index]', { timeout: 20000 });
        await page.waitForTimeout(800);
    };
    const openSelect = async () => {
        await page.click('header [role="combobox"]');
        await page.waitForSelector('[data-slot="select-content"]', { timeout: 5000 });
        await page.waitForTimeout(250);
    };

    /** Одна клавиша: метка на активном элементе → нажатие → метка + счётчики. */
    const pressKey = async (key) => {
        const b = await page.evaluate(STATE);
        const seq = await page.evaluate(MARK);
        const tabs0 = extraTabs();
        await page.keyboard.press(key);
        await page.waitForTimeout(key === "Enter" ? 1800 : 300);
        const a = await page.evaluate(STATE);
        const kept = await page.evaluate(CHECK, seq);
        return {
            key,
            hotkeyFired: !kept.focusKept,
            newTabs: extraTabs() - tabs0,
            selIdx: `${b.readerSelIdx}→${a.readerSelIdx}`,
            selectStillOpen: a.selectOpen,
            activeRole: a.activeRole,
            activeInPopover: a.activeInPopover,
        };
    };

    try {
        await page.addInitScript(installPatch);
        await page.addInitScript(initEnv, "ru");
        await mock({ logOnly: true });

        // ── A: контроль — при закрытом селекторе клавиши работают ──────────────────
        await openReader();
        await page.evaluate(() => {
            const o = document.querySelector('[role="option"][data-rss-option-index="0"]');
            if (o) o.focus({ preventScroll: true });
        });
        res.A_closed_before = await page.evaluate(STATE);
        res.A_closed = [];
        for (const key of KEYS.slice(0, 7)) {
            res.A_closed.push(await pressKey(key));
        }

        // ── B: открыт селектор пользователя — те же клавиши + Enter/m/u ────────────
        await openReader();
        await openSelect();
        res.B_open_before = await page.evaluate(STATE);
        res.B_tabsBefore = extraTabs();
        res.B_unreadBefore = (await api("GET", "/rss/unread-count/1")).body;

        res.B_keys = [];
        for (const key of KEYS) {
            if (!(await page.evaluate(STATE)).selectOpen) {
                await openReader();
                await openSelect();
            }
            res.B_keys.push(await pressKey(key));
        }

        res.unreadAfterKeys = (await api("GET", "/rss/unread-count/1")).body;
        const after = await unreadIds();
        res.newlyReadIds = [...before].filter((id) => !after.has(id));
        res.newlyUnreadIds = [...after].filter((id) => !before.has(id));

        // ── C: `/` при открытом селекторе (Radix перехватывает typeahead) ──────────
        if (!(await page.evaluate(STATE)).selectOpen) {
            await openReader();
            await openSelect();
        }
        res.C_open_before = await page.evaluate(STATE);
        res.C_afterSlash = await pressKey("/");
        // Escape: закрылся ли селектор. До правки обработчик читалки звал active?.blur?.(),
        // фокус уходил в <body>, и Radix не получал Escape — селектор оставался открытым.
        res.C_afterEscape = await pressKey("Escape");

        res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-5) : []));
    } finally {
        // ── Уборка: вкладки прогона, статусы прочитанного, конфигурация приложения ──
        const closed = [];
        for (const p of context.pages()) {
            if (preexisting.has(p) || p === page) continue;
            try { await p.close(); closed.push(1); } catch {}
        }
        res.tabsClosed = closed.length;

        const now = await unreadIds();
        const restored = [];
        for (const id of [...before].filter((i) => !now.has(i))) {
            restored.push({ id, to: "unread", status: (await api("POST", `/rss/rss/${id}/mark-unread`)).status });
        }
        for (const id of [...now].filter((i) => !before.has(i))) {
            restored.push({ id, to: "read", status: (await api("POST", `/rss/rss/${id}/mark-read`)).status });
        }
        res.readStatusRestored = restored;
        res.unreadAfterCleanup = (await api("GET", "/rss/unread-count/1")).body;

        const back = await api("POST", "/app-config/save", appBefore.body);
        res.appConfigRestored = {
            status: back.status,
            defaultUserId: back.body && back.body.appConfigPayload && back.body.appConfigPayload.defaultUserId,
        };
        res.tabsExtraEnd = extraTabs();
    }

    return res;
});
