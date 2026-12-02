/**
 * Перепроверка 02.12 четырёх дефектов, до которых могла доехать правка §32 (a11y-блок):
 *
 *  - DEF-9  (P2, S6-4/S2-10) — колонку можно перетянуть за пределы экрана. В §32 появились
 *    resizeMax()/clampResize(), и drag теперь клампится той же границей, что и aria-valuemax.
 *    Мёрим drag'ом на +2000 px, затем End на разделителе, затем reload (значение сохраняется).
 *  - DEF-10 (P3, S2-6) — Esc из поиска роняет фокус в <body>. После §32 у списка есть
 *    roving focus (DEF-60), то есть возвращать фокус стало на что.
 *  - DEF-21 (P3, S3-3) — Home/End/PageUp/PageDown не перемещают выделение. Те же клавиши
 *    теперь заняты разделителем: проверяем и обратное — не перехватывает ли splitter'ы
 *    стрелки/Home/End, когда фокус на них (global hotkey поверх ресайза).
 *  - DEF-53 (P3, S13-1/S13-2) — число Tab-остановок и достижимость панели контента.
 *
 * Перехвата трафика нет (ни page.route, ни CDP Fetch) — только патч XHR/fetch через
 * addInitScript + sessionStorage.__mock (§14.7). Своя вкладка, закрывается в finally.
 *
 * Флаг isSetClickedRssToRead выключается на время прогона (POST /app-config/save): иначе
 * выбранная unread-запись помечается прочитанной и выпадает из ответа, а индекс под
 * фокусом перестраивается — считать выделение невозможно. И конфигурация приложения,
 * и ширины колонок снимаются до прогона и возвращаются в finally (п.7 README).
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const USER = 1;

const waitOptions = async (page, min = 20) => {
    try {
        await page.waitForFunction((n) => document.querySelectorAll('[role="listbox"] [role="option"]').length > n,
            min, { timeout: 20000 });
        return true;
    } catch { return false; }
};

/** Панель контента относительно вьюпорта: «видна ли она вообще». */
const PANES = () => {
    const vp = document.documentElement.clientWidth;
    const main = document.getElementById("reader-content-pane");
    const feeds = document.getElementById("reader-feeds-pane");
    const mr = main ? main.getBoundingClientRect() : null;
    return {
        viewport: vp,
        innerWidth: window.innerWidth,
        feedsWidth: feeds ? Math.round(feeds.getBoundingClientRect().width) : null,
        mainLeft: mr ? Math.round(mr.left) : null,
        mainWidth: mr ? Math.round(mr.width) : null,
        mainVisible: !!mr && mr.left < vp - 8 && mr.width > 8,
        // DEF-9: «видна» ещё не значит «ею можно пользоваться» — панель обязана
        // сохранить ширину, в которой текст читается (MIN_CONTENT_WIDTH = 240).
        mainUsable: !!mr && mr.width >= 240,
        docScrollWidth: document.documentElement.scrollWidth,
        hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
};

/** Выделение и фокус в колонке заголовков одним снимком. */
const HEAD = () => {
    const box = [...document.querySelectorAll('[role="listbox"]')]
        .find((b) => /Headlines|Заголовки/i.test(b.getAttribute("aria-label") || ""));
    const sel = box && box.querySelector('[role="option"][aria-selected="true"]');
    const a = document.activeElement;
    return {
        options: box ? box.querySelectorAll('[role="option"]').length : 0,
        selIdx: sel ? sel.getAttribute("data-rss-option-index") : null,
        focusTag: a ? a.tagName : null,
        focusRole: a ? a.getAttribute("role") : null,
        focusIdx: a && a.getAttribute ? a.getAttribute("data-rss-option-index") : null,
        focusInHeadlines: !!(box && a && box.contains(a)),
        focusInAnyList: !!(a && a.closest && a.closest('[role="listbox"]')),
    };
};

run("recheck-9-10-21-53", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    const settingsBefore = await api("GET", `/user-config/${USER}/settings`);
    const appBefore = await api("GET", "/app-config/get");
    res.before = {
        settings: settingsBefore.status === 200
            ? { layout: settingsBefore.body.layout, columnWidths: settingsBefore.body.columnWidths, rowHeights: settingsBefore.body.rowHeights }
            : { status: settingsBefore.status },
        isSetClickedRssToRead: appBefore.body && appBefore.body.appConfigPayload && appBefore.body.appConfigPayload.isSetClickedRssToRead,
    };
    if (settingsBefore.status !== 200 || appBefore.status !== 200) {
        res.aborted = "не удалось снять состояние (settings / app-config)";
        return res;
    }

    try {
        const off = {
            ...appBefore.body,
            appConfigPayload: { ...appBefore.body.appConfigPayload, isSetClickedRssToRead: false },
        };
        res.flagPatched = await api("POST", "/app-config/save", off).then((r) => ({
            status: r.status,
            value: r.body && r.body.appConfigPayload && r.body.appConfigPayload.isSetClickedRssToRead,
        }));

        await page.addInitScript(installPatch);
        await page.addInitScript(initEnv, "en");
        await mock({ logOnly: true });

        await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        await waitOptions(page);
        await page.waitForTimeout(600);

        // ── DEF-53: сколько Tab-остановок нужно, чтобы дойти до панели контента ────────
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        res.def53 = { stops: [], reachedMain: false, tabStops: null };
        res.def53.tabStops = await page.evaluate(() => {
            const counts = {};
            for (const box of document.querySelectorAll('[role="listbox"]')) {
                const opts = [...box.querySelectorAll('[role="option"]')];
                counts[box.getAttribute("aria-label") || "?"] = {
                    options: opts.length,
                    tabIndex0: opts.filter((o) => o.tabIndex === 0).length,
                    tabIndexNeg: opts.filter((o) => o.tabIndex < 0).length,
                };
            }
            counts.separators = [...document.querySelectorAll('[role="separator"]')]
                .map((s) => ({ controls: s.getAttribute("aria-controls"), tabIndex: s.tabIndex }));
            return counts;
        });
        for (let i = 0; i < 70; i++) {
            await page.keyboard.press("Tab");
            // Обход заканчиваем по возврату на ПЕРВЫЙ узел (маркер ставим на него же):
            // сравнение tag+label даёт ложные срабатывания на одинаковых ссылках шапки.
            const stop = await page.evaluate(() => {
                const a = document.activeElement;
                if (!a) return null;
                const first = a.hasAttribute("data-h-first");
                if (!first) a.setAttribute("data-h-first", "1");
                const box = a.closest('[role="listbox"]');
                const main = a.closest("#reader-content-pane");
                return {
                    tag: a.tagName,
                    role: a.getAttribute("role"),
                    opt: a.getAttribute("data-rss-option-index"),
                    label: (a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 24),
                    list: box ? box.getAttribute("aria-label") : null,
                    inMain: !!main,
                    first: first,
                };
            });
            if (!stop) break;
            if (stop.first) { res.def53.wrapped = true; break; }
            delete stop.first;
            res.def53.stops.push(stop);
            if (stop.inMain) { res.def53.reachedMain = true; break; }
        }
        res.def53.tabStopsTotal = res.def53.stops.length;
        res.def53.stopsInLists = res.def53.stops.filter((s) => s.list).length;

        // ── DEF-10: Esc из поиска ─────────────────────────────────────────────────────
        // Выделение ставим на последнюю запись: тогда её индекс в отфильтрованном
        // списке отличается от индекса в полном, и «вернуть фокус на ту же позицию»
        // (а не на выбранную запись) перестаёт проходить случайно.
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await page.keyboard.press("End");
        await page.waitForTimeout(300);
        await page.keyboard.press("/");
        await page.waitForTimeout(120);
        res.def10 = { afterSlash: await page.evaluate(HEAD) };
        await page.keyboard.type("a");
        await page.waitForTimeout(500);
        res.def10.afterType = await page.evaluate(HEAD);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        res.def10.afterEsc = await page.evaluate(() => {
            const box = [...document.querySelectorAll('[role="listbox"]')]
                .find((b) => /Headlines|Заголовки/i.test(b.getAttribute("aria-label") || ""));
            const sel = box && box.querySelector('[role="option"][aria-selected="true"]');
            const a = document.activeElement;
            const inp = document.querySelector('input[type="text"], input:not([type])');
            return {
                options: box ? box.querySelectorAll('[role="option"]').length : 0,
                selIdx: sel ? sel.getAttribute("data-rss-option-index") : null,
                focusTag: a ? a.tagName : null,
                focusRole: a ? a.getAttribute("role") : null,
                focusIdx: a && a.getAttribute ? a.getAttribute("data-rss-option-index") : null,
                focusInHeadlines: !!(box && a && box.contains(a)),
                focusInAnyList: !!(a && a.closest && a.closest('[role="listbox"]')),
                searchValue: inp ? inp.value : null,
                activeIsBody: a === document.body,
            };
        });

        // ── DEF-21: Home/End/PageUp/PageDown в ленте ──────────────────────────────────
        // Стартуем с индекса 2: иначе после DEF-10 выделение стоит на последней записи,
        // ArrowDown упирается в конец, и «End → последний» перестаёт что-либо проверять.
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await page.keyboard.press("Home");
        await page.waitForTimeout(200);
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(150);
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(150);
        res.def21 = { start: await page.evaluate(HEAD) };
        for (const key of ["End", "afterEnd", "Home", "afterHome", "PageDown", "afterPageDown", "PageUp", "afterPageUp"]) {
            if (!key.startsWith("after")) {
                await page.keyboard.press(key);
                await page.waitForTimeout(250);
            } else {
                res.def21[key] = await page.evaluate(HEAD);
            }
        }

        // Тот же Home/End, но фокус на разделителе: splitter обязан изменить размер
        // и НЕ должен ронять выделение ленты (глобальный хоткей поверх ресайза).
        res.def21.splitter = await page.evaluate(() => {
            const sep = document.querySelector('[role="separator"][aria-controls="reader-feeds-pane"]');
            if (!sep) return { skipped: true };
            sep.focus();
            return { focused: document.activeElement === sep, valuenow: sep.getAttribute("aria-valuenow") };
        });
        const selBeforeEnd = (await page.evaluate(HEAD)).selIdx;
        await page.keyboard.press("End");
        await page.waitForTimeout(500);
        res.def21.splitter.afterEnd = Object.assign(await page.evaluate(() => {
            const sep = document.querySelector('[role="separator"][aria-controls="reader-feeds-pane"]');
            return { valuenow: sep ? sep.getAttribute("aria-valuenow") : null, focus: document.activeElement === sep };
        }), { selBeforeEnd, selAfterEnd: (await page.evaluate(HEAD)).selIdx });
        await page.keyboard.press("Home");
        await page.waitForTimeout(500);
        res.def21.splitter.afterHome = await page.evaluate(() => {
            const sep = document.querySelector('[role="separator"][aria-controls="reader-feeds-pane"]');
            return { valuenow: sep ? sep.getAttribute("aria-valuenow") : null };
        });

        // ── DEF-9: drag разделителя колонок фидов на +2000 px ──────────────────────────
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        res.def9 = { panesBefore: await page.evaluate(PANES) };
        res.def9.drag = await page.evaluate(async () => {
            const sep = document.querySelector('[role="separator"][aria-controls="reader-feeds-pane"]');
            if (!sep) return { skipped: true };
            const r = sep.getBoundingClientRect();
            const x = r.left;
            const y = Math.round(r.top + r.height / 2);
            const ev = (type, cx) => new PointerEvent(type, {
                bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true,
                pointerType: "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: cx, clientY: y,
            });
            sep.dispatchEvent(ev("pointerdown", x));
            for (let d = 100; d <= 2000; d += 250) {
                document.dispatchEvent(ev("pointermove", x + d));
                await new Promise((res2) => setTimeout(res2, 25));
            }
            document.dispatchEvent(ev("pointerup", x + 2000));
            await new Promise((res2) => setTimeout(res2, 400));
            const pane = document.getElementById("reader-feeds-pane");
            return {
                valuenow: sep.getAttribute("aria-valuenow"),
                valuemin: sep.getAttribute("aria-valuemin"),
                valuemax: sep.getAttribute("aria-valuemax"),
                paneWidth: pane ? Math.round(pane.getBoundingClientRect().width) : null,
            };
        });
        res.def9.panesAfterDrag = await page.evaluate(PANES);
        await page.waitForTimeout(700);
        const persisted = await api("GET", `/user-config/${USER}/settings`);
        res.def9.persisted = persisted.status === 200 ? persisted.body.columnWidths : { status: persisted.status };

        await page.reload({ waitUntil: "domcontentloaded" });
        await waitOptions(page);
        await page.waitForTimeout(500);
        res.def9.panesAfterReload = await page.evaluate(PANES);

        // Клавиатурный максимум: End на разделителе — та же граница, что у aria-valuemax.
        await page.evaluate(() => {
            const sep = document.querySelector('[role="separator"][aria-controls="reader-feeds-pane"]');
            if (sep) sep.focus();
        });
        await page.keyboard.press("End");
        await page.waitForTimeout(700);
        res.def9.keyboardEnd = Object.assign(await page.evaluate(() => {
            const sep = document.querySelector('[role="separator"][aria-controls="reader-feeds-pane"]');
            return { valuenow: sep ? sep.getAttribute("aria-valuenow") : null, valuemax: sep ? sep.getAttribute("aria-valuemax") : null };
        }), await page.evaluate(PANES));

        res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
        res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
        res.snap = await snap("end");
    } finally {
        const back = await api("PUT", `/user-config/${USER}/settings`, settingsBefore.body);
        res.settingsRestored = {
            status: back.status,
            columnWidths: back.body && back.body.columnWidths,
            rowHeights: back.body && back.body.rowHeights,
        };
        const appBack = await api("POST", "/app-config/save", appBefore.body);
        res.appConfigRestored = {
            status: appBack.status,
            value: appBack.body && appBack.body.appConfigPayload && appBack.body.appConfigPayload.isSetClickedRssToRead,
        };
    }
    return res;
});
