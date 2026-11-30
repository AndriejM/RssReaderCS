/**
 * S15-2b: изоляция источника React-предупреждений из S15-2 (`<a>{link}</a>` /
 * «Invalid value for prop href») и честный замер времени выделения строки.
 *
 * Шаги: мок N записей → снимок ошибок ДО клика → клик по строке → снимок ПОСЛЕ.
 * Заодно печатает тип display.link через fiber выбранной строки.
 *
 * Run: node .e2e-fixtures/s15-2b.js [N]
 */
const { run, installPatch, initEnv } = require("./harness");

const N = +(process.argv[2] || 500);
const LIST_RX = "/rss/list/";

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

run("s15-2b", async ({ page, mock, diag }) => {
    const out = { n: N };
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await page.bringToFront();

    await mock({ statuses: { [LIST_RX]: 200 }, body: { [LIST_RX]: makeItems(N) } });
    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction((n) => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > Math.min(n, 5), N, { timeout: 30000 });
    await page.waitForTimeout(2000);

    out.beforeClick = await page.evaluate(() => ({
        errs: window.__h.errs.slice(-6),
        rows: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
        anchors: [...document.querySelectorAll("main a")].map((a) => ({ href: typeof a.getAttribute("href"), text: a.textContent.slice(0, 40) })),
    }));

    // Клик по дальней строке + замер до перерисовки (два rAF после commit'а React).
    out.click = await page.evaluate(async () => {
        const opts = document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]');
        const el = opts[Math.min(250, opts.length - 1)];
        const t0 = performance.now();
        el.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const paintMs = Math.round(performance.now() - t0);
        const sel = document.querySelector('[role="listbox"][aria-label="Заголовки"] [role="option"][aria-selected="true"]');
        return { paintMs, selected: sel ? sel.innerText.replace(/\s+/g, " ").slice(0, 40) : null };
    });
    await page.waitForTimeout(2500);

    out.afterClick = await page.evaluate(() => ({
        errs: window.__h.errs.slice(-6),
        main: (document.querySelector("main") || {}).innerText ? document.querySelector("main").innerText.replace(/\s+/g, " ").slice(0, 80) : null,
        anchors: [...document.querySelectorAll("main a")].map((a) => ({ href: typeof a.getAttribute("href"), text: a.textContent.slice(0, 40) })),
        reqs: window.__h.reqs.slice(-6).map((r) => r.m + " " + r.p + " " + r.s),
    }));

    out.diag = await diag();
    return out;
});
