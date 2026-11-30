/**
 * S15-4: приложение открыто 5 минут без действий — рост heap/DOM, число запросов.
 * Отдельный скрипт: он долгий, запускается параллельно с остальными.
 *
 * Run: node .e2e-fixtures/s15-idle.js
 */
const { run, installPatch, initEnv } = require("./harness");

run("s15-idle", async ({ page, mock, diag, keep }) => {
    const out = { samples: [] };
    keep(out);
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });
    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(3000);
    out.samples.push({ t: 0, ...(await diag()) });
    for (let i = 1; i <= 10; i++) {
        await page.waitForTimeout(30000);
        out.samples.push({ t: i * 30, ...(await diag()) });
    }
    const first = out.samples[0];
    const last = out.samples[out.samples.length - 1];
    out.summary = {
        minutes: 5,
        heapMB: { start: first.heapMB, end: last.heapMB, delta: +(last.heapMB - first.heapMB).toFixed(1) },
        dom: { start: first.dom, end: last.dom },
        requests: last.reqs - first.reqs,
        uncaught: last.uncaught - first.uncaught,
        errs: last.errs - first.errs,
        reqPaths: await page.evaluate(() => [...new Set(window.__h.reqs.map((r) => r.m + " " + r.p))]).catch(() => []),
    };
    out.diag = await diag();
    return out;
});
