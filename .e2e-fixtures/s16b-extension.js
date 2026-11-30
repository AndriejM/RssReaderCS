/**
 * S16 — домер (то, что в первом прогоне не удалось из-за ошибок харнеса):
 *  1) список пользователей при живом бэкенде + что происходит с userId, если /user/find недоступен;
 *  2) «Check now» без выбранного пользователя (в первом прогоне шаг сфальшивил: кнопка
 *     пересохраняет значение из <select>, и userId вернулся на 41);
 *  3) что реально хранится и что видно в поле при невалидном URL (input type=url чистит value);
 *  4) offscreen-документ как доказательство звука (в первом прогоне getContexts вернул {});
 *  5) ошибки SW при недоступном бэкенде — собираем console/exception события самого SW.
 *
 * Запуск: node .e2e-fixtures/s16b-extension.js
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright-core");
const { EXT_PORT, findExtensionId, swTarget, evaluate } = require("./ext-cdp");

const MOCK_PORT = 8084;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = { unread: 5, mode: "ok", hits: 0 };

const mockServer = http.createServer((req, res) => {
    state.hits += 1;
    const send = (code, obj) => {
        res.writeHead(code, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" });
        res.end(JSON.stringify(obj));
    };
    if (state.mode === "dead") return send(500, { error: "down" });
    if ((req.url || "").startsWith("/user/find")) return send(200, [{ id: 1, userName: "DEFAULT" }, { id: 41, userName: "QA-User" }]);
    if ((req.url || "").startsWith("/rss/unread-count/")) return send(200, { unread: state.unread });
    send(404, { error: "not found" });
});

/** Собираем console/exception события service worker во время выражения. */
const swEvents = async (t, trigger) => {
    const events = [];
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener("open", r, { once: true }));
    const send = (id, method, params) => ws.send(JSON.stringify({ id, method, params }));
    ws.addEventListener("message", (ev) => {
        const m = JSON.parse(ev.data);
        if (m.method === "Runtime.consoleAPICalled") {
            events.push({ kind: m.params.type, text: m.params.args.map((a) => a.description || a.value || a.type).join(" ").slice(0, 200) });
        } else if (m.method === "Runtime.exceptionThrown") {
            events.push({ kind: "exception", text: (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || "").slice(0, 200) });
        }
    });
    send(1, "Runtime.enable");
    send(2, "Log.enable");
    await trigger();
    await sleep(2500);
    try { ws.close(); } catch { /* noop */ }
    return events;
};

(async () => {
    const out = { case: "S16 домер", startedAt: new Date().toISOString() };
    const dump = () => fs.writeFileSync(path.join(__dirname, "out", "s16b-extension.json"), JSON.stringify(out, null, 1), "utf8");
    const browser = await chromium.connectOverCDP(`http://localhost:${EXT_PORT}`);
    const page = await browser.contexts()[0].newPage();

    const getSettings = () => page.evaluate(async () => (await import(chrome.runtime.getURL("src/lib/settings.js"))).loadSettings());
    const setSettings = (patch) =>
        page.evaluate(async (p) => {
            const m = await import(chrome.runtime.getURL("src/lib/settings.js"));
            await m.saveSettings({ ...(await m.loadSettings()), ...p });
            return m.loadSettings();
        }, patch);
    const ensureSw = async () => {
        for (let i = 0; i < 12; i++) {
            const t = await swTarget();
            if (t && t.webSocketDebuggerUrl) return t;
            await page.evaluate(() => chrome.storage.local.set({ __wake: Date.now() }));
            await sleep(1200);
        }
        throw new Error("SW target unavailable");
    };
    const swCall = (expr) => ensureSw().then((t) => evaluate(t.webSocketDebuggerUrl, expr));
    const badge = () => swCall(`(async()=>await chrome.action.getBadgeText({}))()`);
    const notifs = () => swCall(`(async()=>Object.keys(await chrome.notifications.getAll()||{}))()`);
    const offscreen = () =>
        swCall(`(async()=>{const r={};try{r.hasDocument=await chrome.offscreen.hasDocument()}catch(e){r.hasDocumentErr=String(e.message||e)}try{r.contexts=(await chrome.runtime.getContexts({})).map(c=>c.contextType)}catch(e){r.contextsErr=String(e.message||e)}return r})()`);

    try {
        await new Promise((r) => mockServer.listen(MOCK_PORT, r));
        // SW может спать и не иметь таргета — id берём из прошлого прогона, таргет будим страницей
        let id;
        try {
            id = (await findExtensionId(3000)).id;
        } catch {
            id = require("./out/s16-extension.json").extId;
        }
        out.extId = id;
        const OPT = `chrome-extension://${id}/src/options.html`;
        await page.goto(OPT, { waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(500);

        await setSettings({ backendUrl: `http://localhost:${MOCK_PORT}`, frontendUrl: "http://localhost:5173", userId: 41, pollMinutes: 5, soundEnabled: true, notificationsEnabled: true, lastUnread: null, lastError: null });

        /* ── 1. список пользователей и судьба userId при мёртвом бэкенде ───────── */
        await page.goto(OPT, { waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(900);
        out.users_live = {
            options: await page.evaluate(() => [...document.getElementById("userId").options].map((o) => `${o.value}:${o.textContent}`)),
            selected: await page.evaluate(() => document.getElementById("userId").value),
        };
        await setSettings({ backendUrl: "http://localhost:9" });
        await page.reload({ waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(900);
        out.users_dead = {
            options: await page.evaluate(() => [...document.getElementById("userId").options].map((o) => `${o.value}:${o.textContent}`)),
            selected: await page.evaluate(() => document.getElementById("userId").value),
            status: await page.textContent("#status"),
            storedUserIdBeforeSave: (await getSettings()).userId,
        };
        await page.click("#save");
        await sleep(700);
        out.users_dead.afterSave = { status: await page.textContent("#status"), storedUserId: (await getSettings()).userId };

        /* ── 3. невалидный URL: что в поле и что в хранении ────────────────────── */
        await setSettings({ backendUrl: `http://localhost:${MOCK_PORT}` });
        await page.reload({ waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(700);
        await page.fill("#backendUrl", "not a url");
        await page.evaluate(() => document.getElementById("backendUrl").dispatchEvent(new Event("change")));
        await sleep(400);
        out.invalidUrl = {
            inputValueAfterTyping: await page.evaluate(() => document.getElementById("backendUrl").value),
            inputCheckValidity: await page.evaluate(() => { const i = document.getElementById("backendUrl"); return { valid: i.checkValidity(), badInput: i.validity.badInput, typeMismatch: i.validity.typeMismatch }; }),
        };
        await page.click("#save");
        await sleep(700);
        out.invalidUrl.afterSave = {
            status: await page.textContent("#status"),
            stored: (await getSettings()).backendUrl,
            inputValue: await page.evaluate(() => document.getElementById("backendUrl").value),
        };

        /* ── 2. «Check now» без пользователя ──────────────────────────────────── */
        await setSettings({ backendUrl: `http://localhost:${MOCK_PORT}`, userId: 41 });
        await page.reload({ waitUntil: "load" });
        await page.waitForSelector("#save");
        await sleep(700);
        await badge();
        await page.selectOption("#userId", "");
        await page.click("#check");
        await sleep(1500);
        out.check_noUser = {
            status: await page.textContent("#status"),
            lastError: await page.textContent("#lastError"),
            lastUnread: await page.textContent("#lastUnread"),
            badge: await badge(),
            storedUserId: (await getSettings()).userId,
        };

        /* ── 4. offscreen/звук при росте unread ────────────────────────────────── */
        await setSettings({ userId: 41, lastUnread: null });
        state.unread = 5;
        await page.evaluate(() => chrome.runtime.sendMessage({ type: "rss-chrome:poll-now" }));
        await sleep(500);
        out.sound = { before: await offscreen() };
        await swCall(`(async()=>{try{await chrome.offscreen.closeDocument()}catch(e){}})()`);
        out.sound.closedManually = await offscreen();
        state.unread = 9;
        const evGrow = await swEvents(await ensureSw(), () => page.evaluate(() => chrome.runtime.sendMessage({ type: "rss-chrome:poll-now" })));
        await sleep(400);
        out.sound.grow = { after: await offscreen(), notifs: await notifs(), swEvents: evGrow };

        /* ── 5. ошибки SW при недоступном бэкенде ─────────────────────────────── */
        await setSettings({ backendUrl: "http://localhost:9" });
        const evDown = await swEvents(await ensureSw(), () => page.evaluate(() => chrome.runtime.sendMessage({ type: "rss-chrome:poll-now" })));
        out.backendDown = { swEvents: evDown, badge: await badge(), lastError: (await getSettings()).lastError };

        out.restore = await page.evaluate(async () => {
            const m = await import(chrome.runtime.getURL("src/lib/settings.js"));
            await chrome.storage.local.set({ settings: { ...m.DEFAULT_SETTINGS } });
            await chrome.alarms.clearAll();
            for (const i of Object.keys(await chrome.notifications.getAll() || {})) await chrome.notifications.clear(i);
            try { await chrome.offscreen.closeDocument(); } catch (e) { /* noop */ }
            return m.loadSettings();
        });
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 400);
    } finally {
        try { await page.close(); } catch { /* noop */ }
    }

    out.finishedAt = new Date().toISOString();
    dump();
    await browser.close();
    mockServer.close();
    console.log(JSON.stringify(out).slice(0, 1500));
})();
