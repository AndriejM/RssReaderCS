/**
 * S14.0 — базовый снимок перед прогоном S14 (п.1 §17.3) + инвентарь ключей localStorage (S14-2).
 * Read-only: ничего не меняет.
 *
 * Run: node .e2e-fixtures/s14a-baseline.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

run("s14a-baseline", async ({ page, mock, diag }) => {
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    const out = { backend: {}, local: {}, page: {} };

    // --- бэкенд: счётчики и настройки, от которых считаются сравнения S14/S15 ---
    out.backend.appConfig = (await api("GET", "/app-config/get")).body;
    out.backend.users = (await api("GET", "/user/find")).body;
    out.backend.unread1 = (await api("GET", "/rss/unread-count/1")).body;
    out.backend.unread41 = (await api("GET", "/rss/unread-count/41")).body;
    const settings = (await api("GET", "/user-config/41/settings")).body;
    out.backend.settings41 = settings && settings.userConfigPayload ? settings.userConfigPayload.settings : settings;

    // --- страница: снимок localStorage до навигации (пустой документ той же origin) ---
    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1500);

    out.local.keys = await page.evaluate(() =>
        Object.keys(localStorage).sort().map((k) => {
            const v = localStorage.getItem(k);
            let valid = null;
            try { JSON.parse(v); valid = true; } catch (e) { valid = false; }
            return { k, len: v.length, valid, head: v.slice(0, 90) };
        })
    );
    out.local.sessionKeys = await page.evaluate(() => Object.keys(sessionStorage).sort());

    out.page = await diag();
    out.page.title = await page.title();
    out.page.layout = await page.evaluate(() => document.querySelector("[data-layout]") && document.querySelector("[data-layout]").getAttribute("data-layout"));
    out.page.htmlClass = await page.evaluate(() => document.documentElement.className + " lang=" + document.documentElement.lang);
    out.page.options = await page.evaluate(() => document.querySelectorAll('[role="option"]').length);
    out.page.selected = await page.evaluate(() => {
        const sel = [...document.querySelectorAll('[role="option"][aria-selected="true"]')].map((o) => o.innerText.replace(/\s+/g, " ").slice(0, 40));
        return sel;
    });
    out.reqs = await page.evaluate(() => (window.__h ? window.__h.reqs.map((r) => r.m + " " + r.p + " " + r.s + " " + r.bytes) : []));
    out.diag = await diag();
    return out;
});
