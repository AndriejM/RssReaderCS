/**
 * S15-6b: точечный повтор DEF-47 (только `/rss/list` отдаёт 500, остальное живое)
 * и состояние UI после отказа — заодно проверяет, что DEF-37/DEF-38/DEF-39 не вернулись.
 *
 * Run: node .e2e-fixtures/s15-6b.js [status]
 */
const { run, installPatch, initEnv } = require("./harness");

const STATUS = +(process.argv[2] || 500);
const LIST_RX = "/rss/list/";

run("s15-6b", async ({ page, mock, diag }) => {
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await page.bringToFront();

    await mock({ statuses: { [LIST_RX]: STATUS } });
    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(13000); // leo-query: 5 повторов за ~10 с

    const out = {
        status: STATUS,
        uncaught: await page.evaluate(() => window.__h.uncaught),
        errs: await page.evaluate(() => window.__h.errs.slice(-6)),
        failed: await page.evaluate(() => window.__h.reqs.filter((r) => r.s >= 400).map((r) => r.m + " " + r.p + " " + r.s)),
        ui: await page.evaluate(() => ({
            rootChildren: (document.getElementById("root") || { childElementCount: -1 }).childElementCount,
            errorView: !!document.querySelector('[role="alert"]'),
            errorText: (document.querySelector('[role="alert"]') || {}).innerText ? document.querySelector('[role="alert"]').innerText.replace(/\s+/g, " ").slice(0, 120) : null,
            feeds: document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]').length,
            headlines: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
            body: document.body.innerText.replace(/\s+/g, " ").slice(0, 140),
        })),
    };
    out.diag = await diag();
    return out;
});
