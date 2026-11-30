/**
 * Диагностика: почему init-script из s12c-user-switch.js не оставляет следов.
 * Открывает ту же вкладку и сразу читает sessionStorage/window-маркеры.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12c-diag.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { log: [] };
    const page = await context.newPage();
    try {
        await page.addInitScript(() => {
            try {
                window.__diag = "ran search=" + location.search + " ready=" + document.readyState;
                sessionStorage.setItem("__diag", "ok");
            } catch (e) {
                window.__diag = "threw " + e;
            }
        });
        await page.addInitScript(() => {
            try {
                window.__diag2 = "second ran plan=" + new URLSearchParams(location.search).get("plan");
            } catch (e) {
                window.__diag2 = "threw " + e;
            }
        });
        page.on("console", (m) => {
            if (out.log.length < 12) out.log.push(m.type() + " " + m.text().slice(0, 160));
        });
        page.on("pageerror", (e) => {
            if (out.log.length < 20) out.log.push("pageerror " + String(e).slice(0, 200));
        });
        await page.goto("http://localhost:5173/rss-list?user=41&plan=s12c", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForTimeout(1500);
        out.diag = await page.evaluate(() => ({
            diag: window.__diag,
            diag2: window.__diag2,
            ssDiag: sessionStorage.getItem("__diag"),
            ssKeys: Object.keys(sessionStorage),
            lsKeys: Object.keys(localStorage).slice(0, 12),
            search: location.search,
        }));
    } catch (e) {
        out.fatal = String(e).slice(0, 300);
    } finally {
        await page.close().catch(() => {});
    }
    return out;
}
