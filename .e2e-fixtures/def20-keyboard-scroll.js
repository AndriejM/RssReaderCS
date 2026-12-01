/**
 * DEF-20 (P2, S3-1/S3-2) — скролл следует за активной записью при навигации с клавиатуры.
 *
 * §12.4: «при active index 33 scrollTop колонки остался 0, а верх активной записи —
 * 2505 px при видимой области 129…1149 px». Здесь меряется то же самое: после серии
 * стрелок активная (сфокусированная) опция должна оказаться внутри видимой области
 * колонки, а scrollTop — измениться.
 *
 * Идём снизу вверх, а не сверху вниз: при включённом `isSetClickedRssToRead` выбранная
 * unread-запись сразу помечается прочитанной и выпадает из ответа, из-за чего при
 * ArrowDown список под фокусом перестраивается и прокрутку не измерить. На время
 * прогона флаг выключается через POST /app-config/save (это конфигурация приложения,
 * а не профиля, поэтому снимается и возвращается целиком в finally), а навигация
 * идёт от конца ленты.
 *
 * Перехвата трафика нет (ни page.route, ни CDP Fetch) — только патч XHR/fetch через
 * addInitScript + sessionStorage.__mock (§14.7). Своя вкладка, закрывается в finally.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const waitOptions = async (page, ms = 20000) => {
    try {
        await page.waitForFunction(() => document.querySelectorAll('[role="listbox"] [role="option"]').length > 20,
            null, { timeout: ms });
        return true;
    } catch { return false; }
};

/** Состояние прокрутки колонки заголовков относительно сфокусированной опции. */
const measure = () => {
    const box = [...document.querySelectorAll('[role="listbox"]')]
        .find((b) => /Headlines|Заголовки/i.test(b.getAttribute("aria-label") || ""));
    if (!box) return { skipped: true };
    const active = document.activeElement;
    const isOption = !!(active && active.matches('[role="option"]') && box.contains(active));
    const boxRect = box.getBoundingClientRect();
    const rect = isOption ? active.getBoundingClientRect() : null;
    return {
        scrollTop: Math.round(box.scrollTop),
        scrollHeight: Math.round(box.scrollHeight),
        clientHeight: Math.round(box.clientHeight),
        focusedIsOption: isOption,
        focusedIndex: isOption ? active.getAttribute("data-rss-option-index") : null,
        optionTop: rect ? Math.round(rect.top - boxRect.top) : null,
        optionBottom: rect ? Math.round(rect.bottom - boxRect.top) : null,
        insideViewport: !!rect && rect.top >= boxRect.top - 1 && rect.bottom <= boxRect.bottom + 1,
        selectedCount: box.querySelectorAll('[role="option"][aria-selected="true"]').length,
    };
};

run("def20-keyboard-scroll", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    const appBefore = await api("GET", "/app-config/get");
    res.appConfigBefore = {
        status: appBefore.status,
        isSetClickedRssToRead: appBefore.body && appBefore.body.appConfigPayload && appBefore.body.appConfigPayload.isSetClickedRssToRead,
    };
    if (appBefore.status !== 200 || !appBefore.body) {
        res.aborted = "не удалось снять конфигурацию приложения";
        return res;
    }

    try {
        const off = {
            ...appBefore.body,
            appConfigPayload: {...appBefore.body.appConfigPayload, isSetClickedRssToRead: false},
        };
        const saved = await api("POST", "/app-config/save", off);
        res.appConfigPatched = {
            status: saved.status,
            isSetClickedRssToRead: saved.body && saved.body.appConfigPayload && saved.body.appConfigPayload.isSetClickedRssToRead,
        };

        await page.addInitScript(installPatch);
        await page.addInitScript(initEnv, "en");
        await mock({ logOnly: true });

        await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        await waitOptions(page);
        await page.waitForTimeout(600);

        // Колонка прокручена в конец, фокус — на последней записи, но без прокрутки
        // ради самого фокуса (preventScroll), чтобы «до» было честно измерено.
        res.placed = await page.evaluate(() => {
            const box = [...document.querySelectorAll('[role="listbox"]')]
                .find((b) => /Headlines|Заголовки/i.test(b.getAttribute("aria-label") || ""));
            if (!box) return { skipped: true };
            box.scrollTop = box.scrollHeight;
            const opts = [...box.querySelectorAll('[role="option"]')];
            const last = opts[opts.length - 1];
            last.focus({ preventScroll: true });
            return { options: opts.length, scrollTop: Math.round(box.scrollTop) };
        });
        res.before = await page.evaluate(measure);

        res.steps = [];
        for (let i = 0; i < 15; i++) {
            await page.keyboard.press("ArrowUp");
            await page.waitForTimeout(120);
            // Меряем на каждом шаге: фоновая ревалидация ленты иногда переставляет
            // записи между нажатиями, и одиночный замер после цикла может показать
            // не ту опцию, к которой только что подскочил фокус. Шаги — первоисточник.
            res.steps.push(await page.evaluate(measure));
        }
        res.afterUp = await page.evaluate(measure);

        for (let i = 0; i < 15; i++) {
            await page.keyboard.press("ArrowDown");
            await page.waitForTimeout(120);
        }
        res.afterDown = await page.evaluate(measure);

        res.snap = await snap("end");
        res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
        res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    } finally {
        const back = await api("POST", "/app-config/save", appBefore.body);
        res.appConfigRestored = {
            status: back.status,
            isSetClickedRssToRead: back.body && back.body.appConfigPayload && back.body.appConfigPayload.isSetClickedRssToRead,
        };
    }
    return res;
});
