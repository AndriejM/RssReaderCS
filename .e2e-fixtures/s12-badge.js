/**
 * S12 (plan §S12) — счётчик непрочитанных, бейдж вкладки, заголовок окна.
 *
 * Заглушка ТОЛЬКО для /rss/unread-count/*; всё остальное работает с реальным бэкендом.
 * Перехват CDP (page.route) не используется — он и был причиной OOM (§14.2): патч XHR
 * живёт внутри страницы, конфиг заглушек приходит в query-параметре ?mock=…
 *
 *   { "unread": 46 }            — подменить число
 *   { "unreadStatus": 500 }     — ответить ошибкой (S12-7)
 *   { "unread": "hang" }        — ответ никогда не приходит
 *
 * Статусы READ/NEW, изменённые интерфейсом, возвращаются в исходное состояние через API
 * в конце прогона (cleanup).
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12-badge.js" })
 */
async (selected) => {
    const context = selected.context();
    const API = "http://localhost:8080";
    const USER = 41;

    const INIT = () => {
        if (window.__hInstalled) return;
        window.__hInstalled = true;
        const st = (window.__h = { reqs: [], errors: [], rejects: [], titles: [], errCount: 0, uncaught: 0 });

        // ?mock=… читаем до всего остального: до goto документ служебный и sessionStorage
        // в нём недоступен (SecurityError), поэтому конфиг передаётся через URL.
        try {
            const raw = new URLSearchParams(location.search).get("mock");
            if (raw) sessionStorage.setItem("__mock", raw);
        } catch (e) {}
        // Сброс «выбранного фида/элемента» (иначе строки пустеют → «0 показано», §13.7) + пин локали.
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
            st.errCount++;
            if (st.errors.length < 60) st.errors.push(String(m).slice(0, 200));
        };
        addEventListener("unhandledrejection", (e) => {
            st.uncaught++;
            const r = e.reason;
            const where = r && r.url ? [r.kind, r.status, r.url].join(" ") : "no-ApiError";
            st.rejects.push(where + " :: " + (((r && r.stack) || "").split("\n").slice(1, 4).join(" | ")).slice(0, 240));
            note("unhandled " + where);
        });
        const realError = console.error.bind(console);
        console.error = (...a) => {
            note("console.error " + a.map((x) => (x && (x.message || x.name)) || String(x)).join(" "));
            realError(...a);
        };

        // История заголовка вкладки: когда именно появляется бейдж (document.head на старте
        // документа ещё нет — вешаем наблюдателя после DOMContentLoaded, иначе observe(null)
        // падает и остальная часть инициализации, включая патч XHR, не выполняется).
        const pushTitle = () => {
            const last = st.titles[st.titles.length - 1];
            const now = Math.round(performance.now());
            if (!last || last.t !== document.title) st.titles.push({ t: document.title, at: now });
        };
        const armTitle = () => {
            pushTitle();
            if (document.head) new MutationObserver(pushTitle).observe(document.head, { subtree: true, childList: true, characterData: true });
        };
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", armTitle);
        else armTitle();

        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        const RealSetH = XMLHttpRequest.prototype.setRequestHeader;
        XMLHttpRequest.prototype.open = function (m, u) {
            const path = String(u).split("?")[0];
            const mth = String(m).toUpperCase();
            let mode;
            if (/\/rss\/unread-count\//.test(path)) {
                const c = cfg();
                if (c.unread === "hang") mode = { hang: true };
                else if (typeof c.unreadStatus === "number") mode = { status: c.unreadStatus };
                else if (typeof c.unread === "number") mode = { status: 200, body: JSON.stringify({ unread: c.unread }) };
            }
            this.__h = { m: mth, u: String(u), path: path, mode: mode };
            return RealOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.setRequestHeader = function () {
            if (this.__h && this.__h.mode) return;
            return RealSetH.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const h = this.__h;
            const xhr = this;
            if (!h) return RealSend.apply(this, arguments);
            const rec = { m: h.m, path: h.path.replace(/^https?:\/\/[^/]+/, ""), status: 0, mocked: !!h.mode, at: Math.round(performance.now()) };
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
                    if (xhr.onreadystatechange) xhr.onreadystatechange();
                    if (xhr.onload) xhr.onload();
                }
                if (xhr.onloadend) xhr.onloadend();
            }, 25);
            return undefined;
        };
    };

    const page = await context.newPage();
    const out = { startedAt: new Date().toISOString(), steps: {} };

    // --- эталонное состояние данных, чтобы вернуть его после прогона -------------------------
    // GET /rss/list скрывает прочитанные элементы, поэтому «снимок» — это скан id:
    // READ-элементы видны только через GET /rss/rss/{id}.
    const scanRead = async () => {
        const read = [];
        for (let id = 215; id <= 292; id++) {
            try {
                const r = await fetch(API + "/rss/rss/" + id);
                if (!r.ok) continue;
                const t = await r.text();
                if (!t) continue;
                const j = JSON.parse(t);
                if (j && j.userId === USER && j.status === "READ") read.push({ id: j.id, title: j.title, feed: j.feedName });
            } catch (e) {}
        }
        return read;
    };
    const listInfo = async () => {
        const j = await (await fetch(API + "/rss/list/" + USER)).json();
        const u = await (await fetch(API + "/rss/unread-count/" + USER)).json();
        return { list: j.length, unread: u.unread };
    };
    let baseline = [];
    try {
        baseline = await scanRead();
        out.baseline = { read: baseline.map((x) => x.id + " " + x.title), ...(await listInfo()) };
    } catch (e) {
        out.baselineError = String(e).slice(0, 200);
    }

    try {
        await page.addInitScript(INIT);

        const open = async (mock) => {
            const url = "http://localhost:5173/rss-list?user=" + USER + "&mock=" + encodeURIComponent(JSON.stringify(mock));
            await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
            try {
                await page.waitForSelector('[role="listbox"][aria-label="Заголовки"] [role="option"]', { timeout: 20000 });
            } catch (e) {}
            await page.waitForTimeout(2500);
        };
        const read = () =>
            page.evaluate(() => {
                const line = (document.body.innerText.split("\n").find((l) => l.indexOf("показано") >= 0) || "").replace(/\s+/g, " ").trim();
                const feeds = Array.from(document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]')).map((o) => o.innerText.replace(/\s+/g, " ").trim());
                return {
                    title: document.title,
                    counterLine: line || null,
                    rows: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
                    feedBadges: feeds.slice(0, 8),
                    titles: window.__h.titles,
                    unreadReqs: window.__h.reqs.filter((r) => /unread-count/.test(r.path)).map((r) => r.status + (r.mocked ? "" : " real") + "@t+" + r.at),
                    errors: window.__h.errors,
                    rejects: window.__h.rejects,
                    uncaught: window.__h.uncaught,
                };
            });
        const activeRow = () => page.evaluate(() => {
            const a = document.querySelector('[role="option"][aria-current="true"]') || document.querySelector('[role="option"][aria-selected="true"]');
            return a ? a.innerText.replace(/\s+/g, " ").trim() : null;
        });

        // S12-1: 46 непрочитанных → бейдж в заголовке и строка счётчика
        await open({ unread: 46 });
        out.steps.s12_1_46 = await read();

        // S12-2: 0 → заголовок без счётчика
        await open({ unread: 0 });
        out.steps.s12_2_zero = await read();

        // S12-3: 99 / 100 / 150 → (99), (99+), (99+)
        for (const n of [99, 100, 150]) {
            await open({ unread: n });
            const r = await read();
            out.steps["s12_3_" + n] = { title: r.title, counterLine: r.counterLine, titles: r.titles };
        }

        // S12-4: mark read / mark unread из интерфейса
        await open({ unread: 46 });
        const before = { ...(await read()), activeRow: await activeRow() };
        await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').first().click();
        await page.waitForTimeout(2500);
        const afterClick = { ...(await read()), activeRow: await activeRow() };
        await page.keyboard.press("KeyM");
        await page.waitForTimeout(2500);
        const afterM = { ...(await read()), activeRow: await activeRow() };
        out.steps.s12_4 = {
            before: { title: before.title, counterLine: before.counterLine, rows: before.rows, activeRow: before.activeRow, badge: before.feedBadges[0] },
            afterClick: { title: afterClick.title, counterLine: afterClick.counterLine, rows: afterClick.rows, activeRow: afterClick.activeRow, badge: afterClick.feedBadges[0] },
            afterM: { title: afterM.title, counterLine: afterM.counterLine, rows: afterM.rows, activeRow: afterM.activeRow, badge: afterM.feedBadges[0] },
            titleTimeline: afterM.titles,
            unreadReqs: afterM.unreadReqs,
            errors: afterM.errors,
            uncaught: afterM.uncaught,
        };

        // S12-5: выбор фида — глобальный счётчик против локального
        const feedText = await page.evaluate(() => {
            const hit = Array.from(document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]')).find((o) => /E2E Huge/.test(o.innerText));
            return hit ? hit.innerText.replace(/\s+/g, " ").trim() : null;
        });
        if (feedText) {
            await page.locator('[role="listbox"][aria-label="Фиды"] [role="option"]', { hasText: "E2E Huge" }).first().click();
            await page.waitForTimeout(2500);
            const r = await read();
            out.steps.s12_5 = { feedOptionText: feedText, title: r.title, counterLine: r.counterLine, rows: r.rows, feedBadges: r.feedBadges };
        } else {
            out.steps.s12_5 = { skipped: "фид E2E Huge не найден" };
        }

        // S12-6: опрос каждые 60 с (75 с наблюдения, фоновые запросы не считаются — считаем unread-count)
        await open({ unread: 46 });
        const poll0 = await page.evaluate(() => window.__h.reqs.filter((r) => /unread-count/.test(r.path)).map((r) => r.at));
        await page.waitForTimeout(75000);
        const poll1 = await page.evaluate(() => ({
            at: window.__h.reqs.filter((r) => /unread-count/.test(r.path)).map((r) => r.at),
            title: document.title,
            errors: window.__h.errors,
        }));
        const fresh = poll1.at.filter((t) => t > poll0[poll0.length - 1] + 1000);
        out.steps.s12_6_poll = { beforeCount: poll0.length, afterCount: poll1.at.length, firstAt: poll0, newCalls: fresh, title: poll1.title, errors: poll1.errors };

        // S12-7: unread-count падает (500) → заголовок не должен «сломаться», без uncaught
        await open({ unreadStatus: 500 });
        const err1 = await read();
        await page.waitForTimeout(65000);
        const err2 = await read();
        out.steps.s12_7_500 = {
            title: err2.title,
            counterLine: err2.counterLine,
            rows: err2.rows,
            unreadReqs: err2.unreadReqs,
            uncaught: err2.uncaught,
            rejects: err2.rejects,
            errors: err2.errors.slice(0, 12),
            stableAfter60s: err1.title === err2.title,
        };

        // S12-8: unread-count никогда не отвечает (висячий запрос)
        await open({ unread: "hang" });
        const hang1 = await read();
        out.steps.s12_8_hang = { title: hang1.title, counterLine: hang1.counterLine, rows: hang1.rows, unreadReqs: hang1.unreadReqs, uncaught: hang1.uncaught };
    } catch (e) {
        out.fatal = String(e).slice(0, 400);
    } finally {
        try {
            await page.close();
        } catch (e) {}
    }

    // --- cleanup: вернуть статусы в эталон (NEW, кроме предсуществующих READ) ------------------
    out.cleanup = { toUnread: [], restored: [], errors: [] };
    try {
        const now = await scanRead();
        const keep = {};
        for (const b of baseline) keep[b.id] = true;
        for (const it of now) {
            if (keep[it.id]) continue;
            out.cleanup.toUnread.push(it.id + " " + it.title);
            const r = await fetch(API + "/rss/rss/" + it.id + "/mark-unread", { method: "POST" });
            out.cleanup.restored.push(it.id + " mark-unread " + r.status);
        }
        out.cleanup.baselineReadKept = Object.keys(keep);
        out.cleanup.after = await listInfo();
    } catch (e) {
        out.cleanup.errors.push(String(e).slice(0, 200));
    }

    out.finishedAt = new Date().toISOString();
    return out;
}
