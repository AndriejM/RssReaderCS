/**
 * S12 (продолжение) — выбор фида, 60-секундный опрос, ошибки unread-count.
 * Считывает данные из первого прогона не заново: S12-5…S12-8 здесь.
 *
 * Заглушка ТОЛЬКО /rss/unread-count/*; остальное — реальный бэкенд.
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12b-badge.js" })
 */
async (selected) => {
    const context = selected.context();
    const API = "http://localhost:8080";
    const USER = 41;

    const INIT = () => {
        if (window.__hInstalled) return;
        window.__hInstalled = true;
        const st = (window.__h = { reqs: [], errors: [], rejects: [], uncaught: 0, titleClicks: [] });

        try {
            const raw = new URLSearchParams(location.search).get("mock");
            if (raw) sessionStorage.setItem("__mock", raw);
        } catch (e) {}
        try {
            localStorage.setItem("rss-language", "ru");
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.indexOf("rss-reader:selection") === 0) localStorage.removeItem(k);
            }
        } catch (e) {}

        const cfg = () => {
            try {
                return JSON.parse(sessionStorage.getItem("__mock") || "{}");
            } catch (e) {
                return {};
            }
        };
        const note = (m) => {
            if (st.errors.length < 40) st.errors.push(String(m).slice(0, 180));
        };
        addEventListener("unhandledrejection", (e) => {
            st.uncaught++;
            const r = e.reason;
            st.rejects.push(((r && (r.message || String(r))) || "").slice(0, 120));
            note("unhandled " + ((r && r.message) || ""));
        });
        const realError = console.error.bind(console);
        console.error = (...a) => {
            note("console.error " + a.map((x) => (x && (x.message || x.name)) || String(x)).join(" "));
            realError(...a);
        };

        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u) {
            const path = String(u).split("?")[0];
            let mode;
            if (/\/rss\/unread-count\//.test(path)) {
                const c = cfg();
                if (c.unread === "hang") mode = { hang: true };
                else if (typeof c.unreadStatus === "number") mode = { status: c.unreadStatus };
                else if (typeof c.unread === "number") mode = { status: 200, body: JSON.stringify({ unread: c.unread }) };
            }
            this.__h = { u: String(u), path: path, mode: mode };
            return RealOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const h = this.__h;
            const xhr = this;
            if (!h) return RealSend.apply(this, arguments);
            const rec = { path: h.path.replace(/^https?:\/\/[^/]+/, ""), status: 0, mocked: !!h.mode, at: Math.round(performance.now()) };
            st.reqs.push(rec);
            if (!h.mode) {
                xhr.addEventListener("loadend", () => (rec.status = xhr.status));
                return RealSend.apply(this, arguments);
            }
            setTimeout(() => {
                if (h.mode.hang) {
                    rec.status = -1;
                    return;
                }
                try {
                    Object.defineProperty(xhr, "readyState", { configurable: true, get: () => 4 });
                    Object.defineProperty(xhr, "status", { configurable: true, get: () => h.mode.status });
                    Object.defineProperty(xhr, "responseText", { configurable: true, get: () => h.mode.body || "" });
                    Object.defineProperty(xhr, "response", { configurable: true, get: () => h.mode.body || "" });
                } catch (e) {
                    note("defineProperty failed: " + e.message);
                }
                rec.status = h.mode.status;
                if (h.mode.status >= 400) {
                    if (xhr.onerror) xhr.onerror(new Event("error"));
                } else {
                    if (xhr.onload) xhr.onload();
                }
                if (xhr.onloadend) xhr.onloadend();
            }, 25);
            return undefined;
        };
    };

    const page = await context.newPage();
    const out = { startedAt: new Date().toISOString(), steps: {} };

    try {
        await page.addInitScript(INIT);

        const open = async (mock) => {
            const url = "http://localhost:5173/rss-list?user=" + USER + "&mock=" + encodeURIComponent(JSON.stringify(mock));
            await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
            try {
                await page.waitForSelector('[role="listbox"][aria-label="Заголовки"] [role="option"]', { timeout: 20000 });
            } catch (e) {}
            await page.waitForTimeout(3000);
        };
        const read = () =>
            page.evaluate(() => {
                const line = (document.body.innerText.split("\n").find((l) => l.indexOf("показано") >= 0) || "").replace(/\s+/g, " ").trim();
                const feeds = Array.from(document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]'));
                return {
                    title: document.title,
                    counterLine: line || null,
                    rows: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
                    activeFeed: (document.querySelector('[role="listbox"][aria-label="Фиды"] [aria-current="true"], [role="listbox"][aria-label="Фиды"] [aria-selected="true"]') || {}).innerText || null,
                    feedBadges: feeds.map((o) => o.innerText.replace(/\s+/g, " ").trim()),
                    unreadReqs: window.__h.reqs.filter((r) => /unread-count/.test(r.path)).map((r) => r.status + "@" + r.at),
                    errors: window.__h.errors,
                    rejects: window.__h.rejects,
                    uncaught: window.__h.uncaught,
                    visibility: document.visibilityState,
                };
            });

        // S12-5: выбрать фид → строка «N показано / M непрочитано»: глобальный M против локального N
        await open({ unread: 46 });
        const feedDiag = await page.evaluate(() => {
            const hits = Array.from(document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]')).filter((o) => /E2E Huge/.test(o.innerText));
            const el = hits[0];
            if (!el) return { found: false };
            const r = el.getBoundingClientRect();
            return { found: true, text: el.innerText.replace(/\s+/g, " ").trim(), tag: el.tagName, ariaSelected: el.getAttribute("aria-selected"), ariaCurrent: el.getAttribute("aria-current"), box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], inViewport: r.top >= 0 && r.bottom <= innerHeight, scrollNeeded: r.bottom > innerHeight, count: hits.length };
        });
        if (feedDiag.found) {
            // 1) штатный click Playwright — если он не проходит, это сигнал о нестабильности DOM
            let pwClick = "not-attempted";
            try {
                await page.locator('[role="listbox"][aria-label="Фиды"] [role="option"]', { hasText: "E2E Huge" }).first().click({ timeout: 8000 });
                pwClick = "ok";
            } catch (e) {
                pwClick = String(e.message).split("\n")[0] + " :: " + (String(e.message).split("\n").find((l) => /intercept|stable|detach|visible|enabled/.test(l)) || "").trim();
            }
            await page.waitForTimeout(2000);
            let after = await read();
            let viaDom = false;
            if (pwClick !== "ok") {
                // 2) DOM-клик как в первом прогоне
                await page.evaluate(() => {
                    const el = Array.from(document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]')).find((o) => /E2E Huge/.test(o.innerText));
                    if (el) el.click();
                });
                await page.waitForTimeout(2500);
                after = await read();
                viaDom = true;
            }
            out.steps.s12_5_feed = {
                feedOption: feedDiag,
                pwClick: pwClick,
                clickViaDom: viaDom,
                title: after.title,
                counterLine: after.counterLine,
                rows: after.rows,
                activeFeed: (after.activeFeed || "").replace(/\s+/g, " ").trim(),
                feedBadges: after.feedBadges.filter((s) => /E2E Huge|Все фиды/.test(s)),
                errors: after.errors,
                uncaught: after.uncaught,
            };
        } else {
            out.steps.s12_5_feed = { feedOption: feedDiag };
        }

        // S12-6: опрос каждые 60 с — 75 с наблюдения, фон/фор
        await open({ unread: 46 });
        const p0 = await page.evaluate(() => window.__h.reqs.filter((r) => /unread-count/.test(r.path)).map((r) => r.at));
        await page.waitForTimeout(75000);
        const p1 = await read();
        const last0 = p0.length ? p0[p0.length - 1] : 0;
        out.steps.s12_6_poll = {
            startupCalls: p0,
            allCalls: p1.unreadReqs,
            newAfterStartup: p1.unreadReqs.filter((s) => Number(s.split("@")[1]) > last0 + 1000),
            gapSeconds: p1.unreadReqs.map((s) => Math.round(Number(s.split("@")[1]) / 100) / 10),
            title: p1.title,
            visibility: p1.visibility,
            uncaught: p1.uncaught,
        };

        // S12-7: unread-count = 500 → заголовок не портится, нет uncaught rejection
        await open({ unreadStatus: 500 });
        const e1 = await read();
        await page.waitForTimeout(70000);
        const e2 = await read();
        out.steps.s12_7_500 = {
            title: e2.title,
            counterLine: e2.counterLine,
            rows: e2.rows,
            unreadReqs: e2.unreadReqs,
            uncaught: e2.uncaught,
            rejects: e2.rejects,
            errors: e2.errors.slice(0, 8),
            titleStable: e1.title === e2.title,
        };

        // S12-8: unread-count никогда не отвечает → заголовок остаётся базовым, без ошибок
        await open({ unread: "hang" });
        const h1 = await read();
        out.steps.s12_8_hang = { title: h1.title, counterLine: h1.counterLine, rows: h1.rows, unreadReqs: h1.unreadReqs, uncaught: h1.uncaught, errors: h1.errors.slice(0, 5) };
    } catch (e) {
        out.fatal = String(e).slice(0, 400);
    } finally {
        try {
            await page.close();
        } catch (e) {}
    }

    const j = await (await fetch(API + "/rss/list/" + USER)).json();
    const u = await (await fetch(API + "/rss/unread-count/" + USER)).json();
    out.dataAfter = { list: j.length, unread: u.unread };
    out.finishedAt = new Date().toISOString();
    return out;
}
