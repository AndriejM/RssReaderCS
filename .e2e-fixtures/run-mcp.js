/**
 * Прогон старых MCP-харнесов (`.e2e-fixtures/s13*.js`, формат `async (selected) => {...}`)
 * под обычным Node над CDP — чтобы больше не резать ответы через MCP (§14.7 п.7).
 * Полный результат → .e2e-fixtures/out/<имя>.json, в stdout только ключи и размер.
 * Run: node .e2e-fixtures/run-mcp.js .e2e-fixtures/s13d-dialogs2.js
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const file = process.argv[2];
if (!file) throw new Error("usage: node .e2e-fixtures/run-mcp.js <harness.js>");

const src = fs.readFileSync(file, "utf8");
const fn = eval("(" + src.trim().replace(/^;+/, "") + ")");

(async () => {
    const browser = await chromium.connectOverCDP("http://localhost:9222");
    const context = browser.contexts()[0];
    let res;
    try {
        res = await fn({ context: () => context });
    } catch (e) {
        res = { fatal: String(e && e.stack ? e.stack : e).slice(0, 800) };
    }
    const name = path.basename(file, ".js");
    fs.mkdirSync(path.join(".e2e-fixtures", "out"), { recursive: true });
    fs.writeFileSync(path.join(".e2e-fixtures", "out", name + ".json"), JSON.stringify(res, null, 1), "utf8");
    console.log(JSON.stringify({
        harness: name,
        bytes: JSON.stringify(res).length,
        keys: Object.keys(res || {}),
        fatal: res && res.fatal ? res.fatal.slice(0, 300) : null,
        diag: res && res.diag,
    }, null, 1));
    await browser.close().catch(() => {});
})();
