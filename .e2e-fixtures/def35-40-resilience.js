/**
 * DEF-35 / DEF-37 / DEF-38 / DEF-39 / DEF-40 — отказоустойчивость читалки.
 *
 * Проверяет починку: сбой ЛЮБОГО query-запроса больше не заменяет весь экран
 * «Unexpected Application Error!». Каждая колонка отвечает за свою ошибку:
 *  A0 (DEF-72)  холодный старт без моков → /rss/list, /user-config/find и /settings
 *              уходят все три, фиды и заголовки отрисованы (×3 — баг был плавающим)
 *  A  (DEF-35)  500 на /app-config/get  → тост, шелл жив; пустой payload → без сырого TypeError
 *  B  (DEF-38)  500 на /rss/list/{id}   → ошибка + Retry в колонке заголовков;
 *                                         (DEF-39) фиды из user-config живы;
 *                                         снятие мока + Retry → заголовки грузятся
 *  C  (DEF-40)  500 на /rss/rss/{id}    → ошибка + Retry только в панели контента,
 *                                         список жив; 404 → фолбэк на запись из списка, без падения
 *
 * ЯЗЫК: настройки пользователя на бэкенде (language=ru) применяются SettingsBootstrap
 * ПОСЛЕ initEnv и всегда побеждают localStorage — поэтому проверки двуязычны
 * (en|ru), а селекторы listbox идут по XPath с regex по aria-label (он тоже локализован).
 *
 * Правила §14.7: моки патчем XHR (addInitScript + sessionStorage.__mock),
 * своя вкладка, закрывается в finally, компактный результат + diag.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

const hasText = (page, re) =>
    page.evaluate(([s]) => new RegExp(s, "i").test(document.body.innerText), [re.source]);

const waitText = async (page, re, ms = 15000) => {
    try {
        await page.waitForFunction(([s]) => new RegExp(s, "i").test(document.body.innerText), [re.source], { timeout: ms });
        return true;
    } catch { return false; }
};

const count = (page, sel) =>
    page.evaluate((s) => document.querySelectorAll(s).length, sel);

// aria-label у listbox локализован (Headlines/Заголовки, Feeds/Фиды) — берём по XPath+regex.
const HEAD_LB = `xpath=//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Headlines ") or contains(concat(" ", normalize-space(@aria-label), " "), " Заголовки ")]`;
const FEED_LB = `xpath=//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Feeds ") or contains(concat(" ", normalize-space(@aria-label), " "), " Фиды ")]`;
const HEAD_OPT = HEAD_LB + `//button[@role="option"]`;
const FEED_OPT = FEED_LB + `//button[@role="option"]`;

const E_HEAD_ERR = /Could not load headlines|Не удалось загрузить заголовки/i;
const E_CONFIG_ERR = /Could not load the application configuration|Не удалось загрузить конфигурацию приложения/i;
const E_ROUTE = /Unexpected Application Error/i;
const E_TYPE = /Cannot read properties/i;
const E_CONTENT = /Error loading|Ошибка загрузки/i;
const E_RETRY = /^(Retry|Повторить)$/i;

run("def35-40-resilience", async ({ page, mock, snap, keep, consoleLines }) => {
    const res = {};
    keep(res);

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "en");

    // ---- A0. DEF-72: холодный старт без моков --------------------------------------
    // Без initialValue запрос списка уходил ещё до ответа /app-config/get — с userId=null,
    // то есть пустым ответом без сети. Настоящий же запуск, который запускает updateUserId,
    // попадал в 300-мс окно leo-query-дебаунса и молча отбрасывался: читалка оставалась
    // пустой и без ошибки. Баг был плавающим, поэтому прогон повторяется трижды.
    await mock({});
    res.a0 = [];
    for (let i = 0; i < 3; i++) {
        await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(4000);
        res.a0.push(await page.evaluate(() => {
            const req = (rx) => window.__h.reqs.filter((r) => rx.test(r.p)).length;
            const boxes = [...document.querySelectorAll('[role="listbox"]')];
            const opts = (re) => {
                const lb = boxes.find((b) => re.test(b.getAttribute("aria-label") || ""));
                return lb ? lb.querySelectorAll('[role="option"]').length : -1;
            };
            return {
                list: req(/rss\/list/),
                userConfig: req(/user-config\/find/),
                settings: req(/settings/),
                feeds: opts(/Feeds|Фиды/i),
                headlines: opts(/Headlines|Заголовки/i),
                routeError: /Unexpected Application Error/i.test(document.body.innerText),
            };
        }));
    }

    // ---- A. DEF-35: 500 на GET /app-config/get -------------------------------------
    await mock({ statuses: { "app-config/get": 500 } });
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    res.a = {
        toast: await waitText(page, E_CONFIG_ERR),
        routeError: await hasText(page, E_ROUTE),
        rawTypeError: await hasText(page, E_TYPE),
        headerButtons: await count(page, "header button, button[aria-label='Reader']"),
        feedsListbox: await page.locator(FEED_LB).count(),
    };
    res.aSnap = await snap("A-500");

    // A2: 200 с пустым payload — раньше показывалось сырое исключение.
    await mock({
        statuses: { "app-config/get": 200 },
        body: { "app-config/get": { id: 2, appConfigPayload: {} } },
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    res.a2 = {
        routeError: await hasText(page, E_ROUTE),
        rawTypeError: await hasText(page, E_TYPE),
        preTags: await count(page, "pre"),
        buttons: await count(page, "button"),
    };
    res.a2Snap = await snap("A2-empty");

    // ---- B. DEF-38/37/39: 500 на GET /rss/list/{id} ---------------------------------
    await mock({ statuses: { "rss/list": 500 } });
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    // ждём исчерпания ретраев leo-query (~7 с: 26 мс / 1 с / 2 с / 4 с) + запас
    await page.waitForTimeout(9000);
    res.b = {
        routeError: await hasText(page, E_ROUTE),
        listError: await hasText(page, E_HEAD_ERR),
        retryButton: await page.locator(HEAD_LB + ' >> xpath=.//button').count(),
        feedOptions: await page.locator(FEED_OPT).count(),
        listReqs: await page.evaluate(() =>
            window.__h.reqs.filter((r) => /rss\/list/.test(r.p)).map((r) => r.s + "@" + r.t)),
    };
    res.bSnap = await snap("B-500");

    // Retry после снятия мока: запрос идёт на настоящий бэкенд, заголовки грузятся.
    await page.evaluate(() => { try { sessionStorage.removeItem("__mock"); } catch (e) {} });
    const retry = page.locator(HEAD_LB + ' >> xpath=.//button').first();
    if (await retry.count()) await retry.click();
    let restored = 0;
    try {
        await page.waitForFunction((s) => document.evaluate(s, document).iterateNext() !== null,
            `//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Headlines ") or contains(concat(" ", normalize-space(@aria-label), " "), " Заголовки ")]//button[@role="option"]`,
            { timeout: 15000 });
        restored = await page.locator(HEAD_OPT).count();
    } catch {}
    res.b.retry = {
        restoredHeadlines: restored,
        errorGone: !(await hasText(page, E_HEAD_ERR)),
    };
    res.bSnap2 = await snap("B-retry");

    // ---- C. DEF-40: 500 на GET /rss/rss/{id} ----------------------------------------
    await mock({ statuses: { "rss/rss": 500 } });
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForFunction((s) => document.evaluate(s, document).iterateNext() !== null,
        `//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Headlines ") or contains(concat(" ", normalize-space(@aria-label), " "), " Заголовки ")]//button[@role="option"]`,
        { timeout: 15000 });
    await page.locator(HEAD_OPT).first().click();
    await page.waitForTimeout(9000);
    res.c = {
        routeError: await hasText(page, E_ROUTE),
        contentError: await hasText(page, E_CONTENT),
        contentRetry: await page.getByRole("button", { name: E_RETRY }).count(),
        headlineOptions: await page.locator(HEAD_OPT).count(),
    };
    res.cSnap = await snap("C-500");

    // C2: 404 на /rss/rss/{id} — apiRequestOne отдаёт null, панель показывает запись из списка.
    await mock({ statuses: { "rss/rss": 404 } });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction((s) => document.evaluate(s, document).iterateNext() !== null,
        `//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Headlines ") or contains(concat(" ", normalize-space(@aria-label), " "), " Заголовки ")]//button[@role="option"]`,
        { timeout: 15000 });
    await page.locator(HEAD_OPT).first().click();
    await page.waitForTimeout(2500);
    res.c2 = {
        routeError: await hasText(page, E_ROUTE),
        rawTypeError: await hasText(page, E_TYPE),
        headlineOptions: await page.locator(HEAD_OPT).count(),
        bodyChars: await page.evaluate(() => document.body.innerText.length),
    };
    res.c2Snap = await snap("C2-404");

    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-8) : []));
    // «Uncaught (in promise)» из консоли: их глушит guard в main.tsx (ApiError), поэтому
    // здесь их быть не должно. window.__h.uncaught продолжает считать сами реджекции —
    // слушатель харнеса навешан раньше слушателя приложения; uncaughtShown считает те,
    // что дошли до консоли (после preventDefault), и должен остаться нулём.
    res.console = consoleLines.filter((l) => /Uncaught|unhandled/i.test(l)).slice(0, 6);
    res.uncaughtShown = Object.fromEntries(Object.entries(res)
        .filter(([k]) => k.endsWith("Snap"))
        .map(([k, v]) => [k, v.uncaughtShown]));
    return res;
});
