/**
 * Снимок состояния перед финальной уборкой (только чтение):
 * пользователи, конфиг, фиды по каждому, ключи localStorage в пользовательском Chrome.
 * Запуск: node .e2e-fixtures/cleanup-probe.js
 */
const { chromium } = require("playwright-core");

const API = "http://localhost:8080";
const get = async (p) => {
    const r = await fetch(API + p);
    const t = await r.text();
    try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t.slice(0, 120) }; }
};

(async () => {
    const out = {};
    out.users = await get("/user/find");
    out.appConfig = await get("/app-config/get");
    const ids = (out.users.body || []).map((u) => u.id);
    out.perUser = {};
    for (const id of ids) {
        const feeds = await get(`/feeds/${id}`);
        const list = await get(`/rss/list/${id}`);
        const unread = await get(`/rss/unread-count/${id}`);
        const cfg = await get(`/user-config/find/${id}`);
        out.perUser[id] = {
            feeds: Array.isArray(feeds.body) ? feeds.body.map((f) => `${f.id}:${f.rssName}`) : feeds,
            items: Array.isArray(list.body) ? list.body.length : list,
            unread: unread.body,
            config: cfg.status === 200 && cfg.body ? (typeof cfg.body === "object" ? Object.keys(cfg.body) : cfg.body) : cfg,
        };
    }

    const browser = await chromium.connectOverCDP("http://localhost:9222");
    const ctx = browser.contexts()[0];
    const pages = ctx.pages();
    out.tabs = pages.map((p) => p.url());
    const app = pages.find((p) => /localhost:5173/.test(p.url())) || pages[0];
    out.storage = await app.evaluate(() => ({
        local: Object.fromEntries(Object.keys(localStorage).map((k) => [k, (localStorage.getItem(k) || "").slice(0, 160)])),
        session: Object.fromEntries(Object.keys(sessionStorage).map((k) => [k, (sessionStorage.getItem(k) || "").slice(0, 80)])),
        origin: location.origin,
    }));
    await browser.close();
    console.log(JSON.stringify(out, null, 1));
})();
