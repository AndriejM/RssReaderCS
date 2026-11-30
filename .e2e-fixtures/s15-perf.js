/**
 * S15. Производительность и чистота консоли (кроме S15-4 — он в s15-idle.js).
 *
 *   S15-1  время открытия ленты (1 холодный + 2 тёплых прогона)
 *   S15-2  500 записей в ленте: DOM, время отрисовки, прокрутка
 *   S15-3  10 refresh-all подряд: рост heap/DOM
 *   S15-5  чистота консоли при обычном сценарии
 *   S15-6  404/500 на всех ручках: число uncaught-ошибок (заодно закрывает
 *          обрезанный 29.11 вывод S13-4/S13-6)
 *
 * S15-2 сделан подменой ответа /rss/list (500 синтетических записей), а не загрузкой
 * 500 записей в БД: замер воспроизводим и не оставляет мусора в профиле QA.
 *
 * Run: node .e2e-fixtures/s15-perf.js [фазы, через запятую: 1,2,3,5,6]
 */
const { run, installPatch, initEnv } = require("./harness");

const ONLY = (process.argv[2] || "1,2,3,5,6").split(",");
const want = (p) => ONLY.includes(p);

const LIST_RX = "/rss/list/";

/** Синтетическая лента из N записей в форме RssItemDto (/rss/list отдаёт массив). */
const makeItems = (n) => Array.from({ length: n }, (_, i) => ({
    description: "<p>Описание записи " + i + "</p>",
    feedName: "S15 Perf",
    fetchedAt: "2026-11-30T10:00:00",
    groupUuid: "11920541-8af7-45e1-a233-75aacb22bdcb",
    id: 900000 + i,
    itemPayload: null,
    link: "http://localhost:8081/article-1.html?i=" + i,
    pubDate: "2026-11-30T09:" + String(i % 60).padStart(2, "0") + ":00",
    rssUuid: "63d7ac79-7b9c-46f6-9cb5-e4b04a413489",
    sourceId: "s15-perf-" + i,
    sourceIdType: "GUID",
    status: "NEW",
    title: "S15 perf item " + i,
    userId: 41,
}));

/** Замер, который живёт целиком в странице: навигационные метрики + момент появления строк. */
const TIMING = () => {
    const nav = performance.getEntriesByType("navigation")[0] || {};
    const paint = {};
    for (const p of performance.getEntriesByType("paint")) paint[p.name] = Math.round(p.startTime);
    const lcp = performance.getEntriesByType("largest-contentful-paint").slice(-1)[0];
    return {
        dcl: Math.round(nav.domContentLoadedEventEnd || 0),
        load: Math.round(nav.loadEventEnd || 0),
        fcp: paint["first-contentful-paint"] ?? null,
        lcp: lcp ? Math.round(lcp.startTime) : null,
        firstRow: window.__t ? window.__t.firstRow ?? null : null,
        allRows: window.__t ? window.__t.allRows ?? null : null,
        rows: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
        dom: document.getElementsByTagName("*").length,
        heapMB: +((performance.memory?.usedJSHeapSize || 0) / 1048576).toFixed(1),
        transferKB: Math.round((performance.getEntriesByType("resource") || []).reduce((a, e) => a + (e.transferSize || 0), 0) / 1024),
        resources: performance.getEntriesByType("resource").length,
    };
};

/**
 * Метки «появилась первая строка» / «появился весь список» + LCP. Ставится до старта приложения.
 * «Весь список» = число строк не меняется три проверки подряд (после того как строк стало > 0).
 */
const ROW_WATCH = () => {
    window.__t = {};
    try {
        new PerformanceObserver(() => { /* buffered-запись остаётся в getEntries */ })
            .observe({ type: "largest-contentful-paint", buffered: true });
    } catch (e) {}
    let seen = -1, stable = 0;
    const check = () => {
        const n = document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length;
        if (n > 0 && window.__t.firstRow == null) window.__t.firstRow = Math.round(performance.now());
        if (n > 0 && n === seen) {
            if (++stable >= 3) { window.__t.allRows = Math.round(performance.now()); return true; }
        } else {
            stable = 0;
            seen = n;
        }
        return false;
    };
    const mo = new MutationObserver(check);
    mo.observe(document, { childList: true, subtree: true });
    const iv = setInterval(() => { if (check()) { clearInterval(iv); mo.disconnect(); } }, 50);
};

/** Прокрутка колонки заголовков с замером кадров; вызывается из страницы. */
const SCROLL = (steps) => new Promise((resolve) => {
    const el = document.querySelector('[role="listbox"][aria-label="Заголовки"]');
    if (!el) return resolve({ error: "no headlines column" });
    el.scrollTop = 0;
    const frames = [];
    let last = performance.now();
    let i = 0;
    const step = () => {
        const now = performance.now();
        frames.push(now - last);
        last = now;
        el.scrollTop += 140;
        if (++i < steps) requestAnimationFrame(step);
        else {
            const sorted = frames.slice().sort((a, b) => a - b);
            resolve({
                frames: frames.length,
                avgMs: +(frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(1),
                p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
                maxMs: +sorted[sorted.length - 1].toFixed(1),
                over50ms: frames.filter((f) => f > 50).length,
                scrollTop: el.scrollTop,
                scrollHeight: el.scrollHeight,
            });
        }
    };
    requestAnimationFrame(step);
});

run("s15-perf", async ({ page, mock, diag, keep }) => {
    const out = { phases: ONLY };
    keep(out);
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await page.bringToFront();

    // --- S15-1: время открытия ленты (1 холодный + 2 тёплых прогона) ---
    if (want("1")) {
        await mock({ logOnly: true });
        out.s15_1 = { runs: [] };
        for (let i = 0; i < 3; i++) {
            await page.addInitScript(ROW_WATCH);
            const t0 = Date.now();
            await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
            await page.waitForFunction(() => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > 3, null, { timeout: 25000 });
            const wall = Date.now() - t0;
            await page.waitForTimeout(1500);
            const t = await page.evaluate(TIMING);
            t.wallMs = wall;
            t.cold = i === 0;
            out.s15_1.runs.push(t);
        }
    }

    // --- S15-2: 500 записей (подмена ответа /rss/list) ---
    if (want("2")) {
        await mock({ statuses: { [LIST_RX]: 200 }, body: { [LIST_RX]: makeItems(500) } });
        await page.addInitScript(ROW_WATCH);
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > 100, null, { timeout: 30000 });
        await page.waitForTimeout(1500);
        out.s15_2 = { after500: await page.evaluate(TIMING) };
        out.s15_2.scroll = await page.evaluate(SCROLL, 40);
        out.s15_2.afterScroll = await page.evaluate(TIMING);
        const beforeMain = await page.evaluate(() => (document.querySelector("main") || {}).innerText || "");
        const t0 = Date.now();
        await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').nth(250).click();
        await page.waitForFunction((prev) => {
            const m = document.querySelector("main");
            return !!m && m.innerText !== prev;
        }, beforeMain, { timeout: 10000 }).catch(() => {});
        out.s15_2.selectRowMs = Date.now() - t0;
        out.s15_2.selected = await page.evaluate(() => {
            const s = document.querySelector('[role="listbox"][aria-label="Заголовки"] [role="option"][aria-selected="true"]');
            const main = document.querySelector("main");
            return { row: s ? s.innerText.replace(/\s+/g, " ").slice(0, 40) : null, main: main ? main.innerText.replace(/\s+/g, " ").slice(0, 60) : null };
        });
        out.s15_2.uncaught = await page.evaluate(() => window.__h.uncaught);
        out.s15_2.errs = await page.evaluate(() => window.__h.errs.slice(-4));
    }

    // --- S15-3: 10 refresh-all подряд (реальные вызовы) ---
    if (want("3")) {
        await mock({ logOnly: true });
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(2000);
        out.s15_3 = { before: await diag(), samples: [] };
        for (let i = 0; i < 10; i++) {
            const r = await page.evaluate(async () => {
                const t = Date.now();
                // baseURL приложения — http://localhost:8080 напрямую (api.ts:23), прокси `/api` нет.
                const res = await fetch("http://localhost:8080/rss/refresh-all/41", { method: "POST" }).catch((e) => ({ err: String(e) }));
                const status = res.status;
                const body = res.json ? await res.json().catch(() => null) : null;
                return { ms: Date.now() - t, status, added: body && body.added, seen: body && body.seen, failed: body && body.failed };
            });
            out.s15_3.samples.push({ i, ...r, ...(await diag()) });
        }
    }

    // --- S15-5: чистота консоли при обычном сценарии ---
    if (want("5")) {
        await mock({ logOnly: true });
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(1500);
        const before = await page.evaluate(() => ({ uncaught: window.__h.uncaught, errs: window.__h.errs.length }));
        await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').first().click();
        await page.waitForTimeout(800);
        await page.keyboard.press("f");
        await page.waitForTimeout(2500);
        await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(1500);
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(1500);
        out.s15_5 = {
            before,
            after: await page.evaluate(() => ({ uncaught: window.__h.uncaught, errs: window.__h.errs.length, list: window.__h.errs.slice(-8) })),
            failedReqs: await page.evaluate(() => window.__h.reqs.filter((r) => r.s >= 400).map((r) => r.m + " " + r.p + " " + r.s)),
            console: (await page.evaluate(() => window.__h.reqs.length)),
        };
    }

    // --- S15-6: 404 и 500 на всех ручках — число uncaught (DEF-47) ---
    for (const [name, statuses] of [["404", { "/app-config/get": 404, "/user/find": 404, "/user-config/": 404, "/rss/list/": 404, "/rss/unread-count/": 404, "/feeds/": 404 }],
    ["500", { "/app-config/get": 500, "/user/find": 500, "/user-config/": 500, "/rss/list/": 500, "/rss/unread-count/": 500, "/feeds/": 500 }]]) {
        if (!want("6")) break;
        await mock({ statuses });
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(12000); // leo-query: 5 повторов за ~10 с
        out["s15_6_" + name] = {
            ...(await page.evaluate(() => ({
                uncaught: window.__h.uncaught,
                errs: window.__h.errs.length,
                failedReqs: window.__h.reqs.filter((r) => r.s >= 400).length,
                uniq: [...new Set(window.__h.errs.map((e) => e.slice(0, 60)))].slice(0, 6),
            }))),
            ...(await diag()),
            rootChildren: await page.evaluate(() => (document.getElementById("root") || { childElementCount: -1 }).childElementCount),
            bodyText: await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 120)),
        };
    }

    out.diag = await diag();
    return out;
});
