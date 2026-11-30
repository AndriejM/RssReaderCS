/**
 * S16 — расширение rss-chrome (MV3) в отдельном Chrome (:9223, свой профиль),
 * пользовательский Chrome (:9222) не трогаем.
 *
 * Метод: мок-бэкенд на :8083 (управляемый unread, режимы ok/500/dead, счётчик хитов),
 * options.html через Playwright (connectOverCDP), внутренние API расширения
 * (badge/alarms/notifications/offscreen/tabs) — через Runtime.evaluate в SW (ext-cdp.js).
 *
 * Запуск: node .e2e-fixtures/s16-extension.js
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright-core");
const { EXT_PORT, findExtensionId, swEval } = require("./ext-cdp");

const MOCK_PORT = 8083;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = { unread: 3, mode: "ok", hits: 0, users: [{ id: 1, userName: "DEFAULT" }, { id: 41, userName: "QA-User" }] };

const mockServer = http.createServer((req, res) => {
    const url = req.url || "";
    state.hits += 1;
    const send = (code, obj) => {
        res.writeHead(code, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" });
        res.end(JSON.stringify(obj));
    };
    if (state.mode === "500") return send(500, { error: "boom" });
    if (url.startsWith("/user/find")) return send(200, state.users);
    if (url.startsWith("/rss/unread-count/")) return send(200, { unread: state.unread });
    send(404, { error: "not found" });
});

const J = (v) => JSON.stringify(v);

(async () => {
    const out = { case: "S16 rss-chrome", startedAt: new Date().toISOString() };
    const dump = () => fs.writeFileSync(path.join(__dirname, "out", "s16-extension.json"), JSON.stringify(out, null, 1), "utf8");
    const browser = await chromium.connectOverCDP(`http://localhost:${EXT_PORT}`);
    const ctx = browser.contexts()[0];
    let page = null;

    const sw = (expr, opts = {}) => swEval(out.extId, expr, { ...opts, wake: async () => { if (page) await page.evaluate(() => chrome.storage.local.set({ __wake: Date.now() })); } });
    // settings.js/tabs.js нельзя импортировать внутри SW (import() запрещён в
    // ServiceWorkerGlobalScope) — делаем это из страницы options (те же permissions).
    const getSettings = () => page.evaluate(async () => (await import(chrome.runtime.getURL("src/lib/settings.js"))).loadSettings());
    const setSettings = (patch) =>
        page.evaluate(async (p) => {
            const m = await import(chrome.runtime.getURL("src/lib/settings.js"));
            await m.saveSettings({ ...(await m.loadSettings()), ...p });
            return m.loadSettings();
        }, patch);
    const pollNow = async () => {
        const r = await page.evaluate(() => chrome.runtime.sendMessage({ type: "rss-chrome:poll-now" }));
        await sleep(400);
        return r;
    };
    const badge = () => sw(`(async()=>({text:await chrome.action.getBadgeText({}),color:await chrome.action.getBadgeBackgroundColor({})}))()`);
    const alarm = () => sw(`(async()=>{const a=await chrome.alarms.get('rss-chrome:poll');return a?{name:a.name,periodInMinutes:a.periodInMinutes,scheduledTime:a.scheduledTime}:null})()`);
    const notifs = () => sw(`(async()=>Object.keys(await chrome.notifications.getAll()||{}))()`);
    const offscreens = () => sw(`(async()=>(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length)`);
    const tabUrls = () => sw(`(async()=>(await chrome.tabs.query({})).map(t=>t.url).filter(u=>/^https?:/.test(u||'')))()`);

    try {
        await new Promise((r) => mockServer.listen(MOCK_PORT, r));
        const found = await findExtensionId();
        out.extId = found.id;
        out.swUrl = found.sw && found.sw.url;

        page = await ctx.newPage();
        await page.goto(`chrome-extension://${out.extId}/src/options.html`, { waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(800);

        /* ── S16-1: поля, список пользователей, нормализация при сохранении ─────── */
        out.s16_1 = {
            fields: await page.evaluate(() => ({
                backendUrl: document.getElementById("backendUrl").type,
                frontendUrl: document.getElementById("frontendUrl").type,
                user: document.getElementById("userId").tagName,
                poll: document.getElementById("pollMinutes").getAttribute("min") + ".." + document.getElementById("pollMinutes").getAttribute("max"),
                soundFile: [...document.getElementById("soundFile").options].length,
                statusRole: document.getElementById("status").getAttribute("role"),
            })),
            usersFromMock: await page.evaluate(() => [...document.getElementById("userId").options].map((o) => `${o.value}:${o.textContent}`)),
            defaults: await getSettings(),
        };
        await page.fill("#backendUrl", "http://localhost:8083///");
        await page.fill("#frontendUrl", "http://localhost:5173/app/");
        await page.selectOption("#userId", "41");
        await page.fill("#pollMinutes", "5");
        await page.click("#save");
        await page.waitForSelector("#status:not(:empty)");
        out.s16_1.afterSave = { status: await page.textContent("#status"), settings: await getSettings(), badgeAfterSave: await badge() };

        await page.fill("#backendUrl", "not a url");
        await page.fill("#pollMinutes", "0");
        await page.click("#save");
        await sleep(500);
        out.s16_1.invalidUrl = { status: await page.textContent("#status"), settings: await getSettings() };

        await page.fill("#backendUrl", "");
        await page.fill("#pollMinutes", "120");
        await page.click("#save");
        await sleep(500);
        out.s16_1.emptyUrl = { status: await page.textContent("#status"), settings: await getSettings() };

        /* ── S16-2: кнопка «Check now» ─────────────────────────────────────────── */
        await setSettings({ backendUrl: `http://localhost:${MOCK_PORT}`, userId: 41, pollMinutes: 5 });
        await page.reload({ waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(600);
        await page.click("#check");
        await sleep(1200);
        out.s16_2_ok = { status: await page.textContent("#status"), lastUnread: await page.textContent("#lastUnread"), lastError: await page.textContent("#lastError"), badge: await badge() };

        state.mode = "500";
        await page.click("#check");
        await sleep(1200);
        out.s16_2_http500 = { status: await page.textContent("#status"), lastError: await page.textContent("#lastError"), badge: await badge() };
        state.mode = "ok";

        await setSettings({ userId: null });
        await page.click("#check");
        await sleep(1200);
        out.s16_2_noUser = { status: await page.textContent("#status"), lastError: await page.textContent("#lastError"), badge: await badge() };

        /* ── S16-3: бейдж ──────────────────────────────────────────────────────── */
        await setSettings({ userId: 41 });
        out.s16_3 = {};
        for (const v of [0, 7, 99, 100, 150]) {
            state.unread = v;
            await pollNow();
            out.s16_3[`unread_${v}`] = await badge();
        }
        state.unread = 7;

        /* ── S16-4: будильник ──────────────────────────────────────────────────── */
        out.s16_4 = { p5: await alarm() };
        await setSettings({ pollMinutes: 0 });
        out.s16_4.p0 = { settings: (await getSettings()).pollMinutes, alarm: await alarm() };
        await setSettings({ pollMinutes: 120 });
        out.s16_4.p120 = { settings: (await getSettings()).pollMinutes, alarm: await alarm() };
        await setSettings({ pollMinutes: 1 });
        out.s16_4.p1 = await alarm();
        state.hits = 0;
        const beforeFire = (await getSettings()).lastCheckedAt;
        await sleep(75000);
        out.s16_4_fires = { hitsIn75s: state.hits, lastCheckedBefore: beforeFire, lastCheckedAfter: (await getSettings()).lastCheckedAt, badge: await badge() };

        fs.writeFileSync(path.join(__dirname, "out", "s16-extension.json"), JSON.stringify(out, null, 1), "utf8");
        out._checkpoint = "after s16_4";

        /* ── S16-5: клик по иконке = focusOrCreateTab(frontendUrl) ─────────────── */
        await setSettings({ frontendUrl: "http://localhost:5173/" });
        await page.evaluate(async () => { for (const t of await chrome.tabs.query({ url: "http://localhost:5173/*" })) await chrome.tabs.remove(t.id); });
        const tabsBefore = await tabUrls();
        const openTab = (url) =>
            page.evaluate(async (u) => {
                const m = await import(chrome.runtime.getURL("src/lib/tabs.js"));
                const w = (await chrome.windows.getLastFocused()).id;
                const r = await m.focusOrCreateTab(u, w);
                return r ? { id: r.id, url: r.url } : null;
            }, url);
        const first = await openTab("http://localhost:5173/");
        await sleep(1500);
        const second = await openTab("http://localhost:5173/");
        await sleep(1200);
        const tabsAfterSame = await tabUrls();
        const third = await openTab("http://localhost:5173/rss");
        await sleep(1500);
        const tabsAfterOther = await tabUrls();
        out.s16_5 = {
            tabsBefore, tabsAfterSame, tabsAfterOther,
            sameUrlTabCount: tabsAfterSame.filter((u) => u === "http://localhost:5173/").length,
            secondCallReusedTab: !!(second && first && second.id === first.id),
            firstId: first && first.id, secondId: second && second.id, thirdId: third && third.id,
            nonHttp: await page.evaluate(async () => {
                const m = await import(chrome.runtime.getURL("src/lib/tabs.js"));
                return await m.focusOrCreateTab("javascript:alert(1)", null);
            }),
        };
        await page.evaluate(async () => { for (const t of await chrome.tabs.query({ url: "http://localhost:5173/*" })) await chrome.tabs.remove(t.id); });

        /* ── S16-6: звук и уведомление при росте unread ───────────────────────── */
        await setSettings({ backendUrl: `http://localhost:${MOCK_PORT}`, userId: 41, soundEnabled: true, notificationsEnabled: true, soundFile: "media/beep.mp3", soundVolume: 60 });
        await sw(`(async()=>{try{await chrome.offscreen.closeDocument()}catch(e){}for(const id of Object.keys(await chrome.notifications.getAll()||{}))await chrome.notifications.clear(id)})()`);
        state.unread = 3;
        await pollNow();
        out.s16_6 = { baseline: { badge: await badge(), notifs: await notifs(), offscreen: await offscreens() } };
        state.unread = 7;
        await pollNow();
        await sleep(600);
        out.s16_6.grow = { badge: await badge(), notifs: await notifs(), offscreen: await offscreens(), lastUnread: (await getSettings()).lastUnread };
        await sleep(11000);
        out.s16_6.afterTtl = { notifs: await notifs() };

        await setSettings({ notificationsEnabled: false });
        state.unread = 12;
        await pollNow();
        await sleep(600);
        out.s16_6.notifOff = { notifs: await notifs(), offscreen: await offscreens() };

        await setSettings({ soundEnabled: false });
        await sw(`(async()=>{try{await chrome.offscreen.closeDocument()}catch(e){}})()`);
        state.unread = 20;
        await pollNow();
        await sleep(600);
        out.s16_6.soundOff = { notifs: await notifs(), offscreen: await offscreens(), badge: await badge() };
        await setSettings({ soundEnabled: true, notificationsEnabled: true });

        /* ── S16-7: бэкенд недоступен ─────────────────────────────────────────── */
        await setSettings({ backendUrl: "http://localhost:9" });
        await pollNow();
        out.s16_7_down = { settings: await getSettings(), badge: await badge() };
        await setSettings({ backendUrl: `http://localhost:${MOCK_PORT}` });
        state.unread = 5;
        await pollNow();
        out.s16_7_recovered = { settings: await getSettings(), badge: await badge() };

        /* ── возврат расширения к дефолтам, чтобы не долбить бэкенд после теста ─ */
        out.restore = await page.evaluate(async () => {
            const m = await import(chrome.runtime.getURL("src/lib/settings.js"));
            await chrome.storage.local.set({ settings: { ...m.DEFAULT_SETTINGS } });
            await chrome.alarms.clearAll();
            for (const id of Object.keys(await chrome.notifications.getAll() || {})) await chrome.notifications.clear(id);
            return await m.loadSettings();
        });
    } catch (e) {
        out.error = String(e && e.message || e).slice(0, 400);
    } finally {
        try { if (page) await page.close(); } catch { /* уже закрыта */ }
    }

    out.page = page ? { url: page.url() } : null;
    out.finishedAt = new Date().toISOString();
    dump();
    await browser.close();
    mockServer.close();
    console.log(JSON.stringify(out).slice(0, 1200));
})();
