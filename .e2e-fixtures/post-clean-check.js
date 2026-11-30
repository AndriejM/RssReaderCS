/** Проверка состояния после уборки: вкладки Chrome, порты стенда. node .e2e-fixtures/post-clean-check.js */
const { chromium } = require("playwright-core");

(async () => {
    const out = {};
    const browser = await chromium.connectOverCDP("http://localhost:9222");
    out.tabs = browser.contexts()[0].pages().map((p) => p.url());
    await browser.close();
    for (const port of [8080, 5173, 8081, 8082, 8083, 8084, 9223]) {
        try {
            const r = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1500) });
            out[`port_${port}`] = r.status;
        } catch (e) {
            out[`port_${port}`] = String(e.name || e.message).slice(0, 40);
        }
    }
    console.log(JSON.stringify(out, null, 1));
})();
