/**
 * S14-3 (мёртвый ключ выбора) + финальная уборка стенда (01.12.2026).
 *
 * Порядок:
 *  A. пользователь 41 (текущий) — создать выбор записи и снять ключи localStorage;
 *  B. переключить текущего пользователя на 1 (иначе deleteConfigById отказывает — DEF-27);
 *  C. удалить тестовые профили 41/52/53 (DELETE /user-config/delete/{id});
 *  D. перезагрузить приложение и зафиксировать, что ключи мёртвых профилей остались (S14-3);
 *  E. почистить localStorage/sessionStorage, вернуть тёмную тему и макет split;
 *  F. финальный снимок бэкенда.
 *
 * Запуск: node .e2e-fixtures/cleanup-final.js
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const API = "http://localhost:8080";
const APP = "http://localhost:5173";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const call = async (method, p) => {
    const r = await fetch(API + p, { method });
    const t = await r.text();
    let body;
    try { body = JSON.parse(t); } catch { body = t.slice(0, 300); }
    return { status: r.status, body };
};

const KEYS = () =>
    Object.fromEntries(Object.keys(localStorage).map((k) => [k, (localStorage.getItem(k) || "").slice(0, 200)]));

(async () => {
    const out = { case: "S14-3 + уборка", startedAt: new Date().toISOString() };
    const dump = () => fs.writeFileSync(path.join(__dirname, "out", "cleanup-final.json"), JSON.stringify(out, null, 1), "utf8");
    const browser = await chromium.connectOverCDP("http://localhost:9222");
    const ctx = browser.contexts()[0];
    let page = null;
    try {
        /* ── A. выбор записи под текущим профилем 41 ───────────────────────────── */
        page = await ctx.newPage();
        await page.goto(APP + "/rss-list", { waitUntil: "networkidle" });
        await sleep(2000);
        out.A_before = { url: page.url(), keys: await page.evaluate(KEYS) };
        // клик по первой записи в списке (если есть) — приложение пишет rss-reader:selection:{id}
        const item = page.locator('[data-item-id], [role="listitem"], li').first();
        try {
            await item.click({ timeout: 5000 });
            await sleep(1200);
        } catch (e) { out.A_click = "no clickable item: " + String(e.message).slice(0, 80); }
        out.A_afterClick = { keys: await page.evaluate(KEYS), text: (await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200) };

        /* ── B. переключаемся на пользователя 1 ───────────────────────────────── */
        out.B_switch = await call("GET", "/app-config/set-current-user/1");
        out.B_config = await call("GET", "/app-config/get");

        /* ── C. удаление тестовых профилей ────────────────────────────────────── */
        out.C_deletes = {};
        for (const id of [41, 52, 53]) out.C_deletes[id] = await call("DELETE", `/user-config/delete/${id}`);
        out.C_users = await call("GET", "/user/find");

        /* ── D. S14-3: ключи мёртвых профилей ─────────────────────────────────── */
        await page.goto(APP + "/rss-list", { waitUntil: "networkidle" });
        await sleep(2500);
        const keys = await page.evaluate(KEYS);
        out.D_s14_3 = {
            allKeys: Object.keys(keys),
            deadSelectionKeys: Object.keys(keys).filter((k) => /^rss-reader:selection:(41|52|53)$/.test(k)),
            deadValues: Object.fromEntries(Object.entries(keys).filter(([k]) => /^rss-reader:selection:(41|52|53)$/.test(k)).map(([k, v]) => [k, v.slice(0, 120)])),
            appText: (await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200),
        };

        /* ── E. чистка хранилищ ───────────────────────────────────────────────── */
        out.E_cleanup = await page.evaluate(() => {
            const removed = [];
            for (const k of Object.keys(localStorage)) {
                const dead = /^rss-reader:selection:(41|52|53)$/.test(k);
                const harness = k === "__mock" || k === "__plan";
                if (dead || harness) { removed.push(k); localStorage.removeItem(k); }
            }
            const settingsKey = "rss-reader:settings";
            let settingsBefore = localStorage.getItem(settingsKey);
            try {
                const s = JSON.parse(settingsBefore || "{}");
                s.layout = "split";
                localStorage.setItem(settingsKey, JSON.stringify(s));
            } catch { /* ключа нет — дефолт и так split */ }
            localStorage.setItem("vite-ui-theme", "dark");
            const sessionRemoved = [];
            for (const k of ["__mock", "__plan"]) if (sessionStorage.getItem(k) !== null) { sessionRemoved.push(k); sessionStorage.removeItem(k); }
            return { removed, settingsBefore: (settingsBefore || "").slice(0, 200), settingsAfter: (localStorage.getItem(settingsKey) || "").slice(0, 200), sessionRemoved, theme: localStorage.getItem("vite-ui-theme"), keys: Object.keys(localStorage) };
        });
        await page.reload({ waitUntil: "networkidle" });
        await sleep(2000);
        out.E_afterReload = {
            htmlClass: await page.evaluate(() => document.documentElement.className),
            keys: await page.evaluate(KEYS),
            appText: (await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200),
        };

        /* ── F. финальный снимок ──────────────────────────────────────────────── */
        out.F_users = await call("GET", "/user/find");
        out.F_config = await call("GET", "/app-config/get");
        out.F_feeds1 = (await call("GET", "/feeds/1")).body;
        out.F_items1 = Array.isArray((await call("GET", "/rss/list/1")).body) ? (await call("GET", "/rss/list/1")).body.length : null;
        out.F_unread1 = await call("GET", "/rss/unread-count/1");
        out.F_deadEndpoints = {
            feeds41: await call("GET", "/feeds/41"),
            list41: await call("GET", "/rss/list/41"),
            cfg41: await call("GET", "/user-config/find/41"),
        };
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 300);
    } finally {
        try { if (page) await page.close(); } catch { /* уже закрыта */ }
    }

    out.finishedAt = new Date().toISOString();
    dump();
    await browser.close();
    console.log(JSON.stringify(out).slice(0, 1500));
})();
