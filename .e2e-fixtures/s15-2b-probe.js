/**
 * Диагностика React-предупреждения «Functions are not valid as a React child» из S15-2:
 * читает fiber элемента <a> в панели контента и показывает, что реально попало в href/children.
 *
 * Run: node .e2e-fixtures/s15-2b-probe.js [N]   (N=0 — без мока, живые данные)
 */
const { run, installPatch, initEnv } = require("./harness");

const N = +(process.argv[2] || 3);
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

const PROBE = () => {
    const a = document.querySelector("main a");
    if (!a) return { found: false, main: (document.querySelector("main") || {}).innerText };
    const out = { found: true, hrefAttr: a.getAttribute("href"), outer: a.outerHTML.slice(0, 200) };
    const fk = Object.keys(a).find((k) => k.startsWith("__reactFiber$"));
    let f = a[fk];
    let hops = 0;
    while (f && hops++ < 14) {
        const p = f.memoizedProps;
        if (p && (p.href !== undefined || p.link !== undefined)) {
            out.hop = hops;
            for (const key of ["href", "link"]) {
                if (p[key] !== undefined) {
                    out[key + "Type"] = typeof p[key];
                    out[key + "Str"] = String(p[key]).slice(0, 200);
                }
            }
            break;
        }
        f = f.return;
    }
    let g = a[fk];
    const names = [];
    while (g && names.length < 10) {
        if (typeof g.type === "function") names.push(g.type.name || "anon");
        g = g.return;
    }
    out.owners = names;
    out.reqs = window.__h.reqs.map((r) => r.m + " " + r.p + " " + r.s);
    return out;
};

run("s15-2b-probe", async ({ page, mock, diag }) => {
    const out = { n: N };
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await page.bringToFront();

    if (N > 0) await mock({ statuses: { [LIST_RX]: 200 }, body: { [LIST_RX]: makeItems(N) } });
    else await mock({ logOnly: true });

    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > 0, null, { timeout: 25000 });
    await page.waitForTimeout(2500);

    out.probe = await page.evaluate(PROBE);
    out.errs = await page.evaluate(() => window.__h.errs.slice(-4));

    // выделение первой строки — тот же вопрос на выбранной записи
    await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').first().click();
    await page.waitForTimeout(2500);
    out.probeAfterClick = await page.evaluate(PROBE);
    out.errsAfterClick = await page.evaluate(() => window.__h.errs.slice(-4));
    out.diag = await diag();
    return out;
});
