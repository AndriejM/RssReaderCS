/**
 * S12-6 + S12-7 — SPA round-trip /rss-list → /settings → /rss-list и 5 минут
 * наблюдения за таймером/памятью. Реальный бэкенд (user 41), без заглушек.
 *
 * Долгие waits живут в самой странице (конечный автомат, прогресс в sessionStorage),
 * Node только запускает план и опрашивает его — см. §14.7 правила харнеса.
 *
 * Измеряет: сколько раз за 300 с после ВОЗВРАТА из /settings дёргается
 * GET /rss/unread-count/{id} (ожидаем ровно 5 — по одному таймеру, не больше)
 * и профиль [t, dom, heapMB, unreadCalls] раз в 5 с.
 *
 * Ссылка «в читалку» в шапке ведёт на "/" (loader redirect на /rss-list),
 * поэтому возврат кликается по a[href="/"], а не по a[href="/rss-list"].
 *
 * Run:  playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12d-roundtrip-idle.js" })
 * Poll: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12c-poll.js" })
 */
async (selected) => {
    const context = selected.context();
    const PLAN_ID = "s12d";
    const IDLE_MS = 300000;

    const INIT = () => {
        // init-script сериализуется в строку: переменные Node снаружи недоступны,
        // всё необходимое объявляем внутри.
        const IDLE = 300000;
        const PLAN = new URLSearchParams(location.search).get("plan");
        const load = () => {
            try {
                return JSON.parse(sessionStorage.getItem("__plan") || "null");
            } catch (e) {
                return null;
            }
        };
        const save = (s) => {
            try {
                sessionStorage.setItem("__plan", JSON.stringify(s));
            } catch (e) {}
        };
        if (PLAN !== null) {
            const cur = load();
            if (!cur || cur.planId !== PLAN) {
                save({ planId: PLAN, step: 0, out: {}, seed: Date.now() });
                try {
                    ["__reqs", "__statuses", "__errors", "__rejects", "__samples"].forEach((k) => sessionStorage.removeItem(k));
                } catch (e) {}
            }
        }
        try {
            localStorage.setItem("rss-language", "ru");
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.indexOf("rss-reader:selection") === 0) localStorage.removeItem(k);
            }
        } catch (e) {}
        if (!load()) return;

        const push = (key, value, cap) => {
            let arr = [];
            try {
                arr = JSON.parse(sessionStorage.getItem(key) || "[]");
            } catch (e) {}
            arr.push(value);
            if (arr.length > cap) arr = arr.slice(arr.length - cap);
            try {
                sessionStorage.setItem(key, JSON.stringify(arr));
            } catch (e) {}
        };
        const readArr = (key) => {
            try {
                return JSON.parse(sessionStorage.getItem(key) || "[]");
            } catch (e) {
                return [];
            }
        };
        const unread = () => readArr("__statuses").filter((x) => /unread-count/.test(x));

        addEventListener("unhandledrejection", (e) => {
            push("__rejects", String((e.reason && e.reason.message) || e.reason).slice(0, 120), 20);
        });
        const realError = console.error.bind(console);
        console.error = (...a) => {
            push("__errors", "console.error " + a.map((x) => (x && (x.message || x.name)) || String(x)).join(" ").slice(0, 160), 30);
            realError(...a);
        };
        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u) {
            this.__h = String(u).split("?")[0].replace(/^https?:\/\/[^/]+/, "");
            return RealOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const path = this.__h;
            const xhr = this;
            if (!path) return RealSend.apply(this, arguments);
            const at = Date.now();
            push("__reqs", path + "@" + at, 300);
            xhr.addEventListener("loadend", () => push("__statuses", path + "=" + xhr.status + "@" + at, 300));
            return RealSend.apply(this, arguments);
        };

        const snap = () => ({
            title: document.title,
            url: location.pathname,
            visibility: document.visibilityState,
            rows: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
            counter: (document.body.innerText.match(/\d+ показано \/ \d+ непрочитано/) || [null])[0],
            headerLinks: Array.from(document.querySelectorAll("a")).slice(0, 6).map((a) => a.getAttribute("href")),
            unread: unread(),
            dom: document.querySelectorAll("*").length,
            heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
            uncaught: readArr("__rejects").length,
            errors: readArr("__errors").length,
        });

        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const click = (sel) => {
            const a = document.querySelector(sel);
            if (a) a.click();
            return !!a;
        };
        setInterval(() => {
            let arr = [];
            try {
                arr = JSON.parse(sessionStorage.getItem("__samples") || "[]");
            } catch (e) {}
            arr.push([
                Math.round(Date.now() / 1000),
                document.querySelectorAll("*").length,
                performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
                unread().length,
            ]);
            if (arr.length > 150) arr = arr.slice(arr.length - 150);
            try {
                sessionStorage.setItem("__samples", JSON.stringify(arr));
            } catch (e) {}
        }, 5000);

        const run = async () => {
            let s = load();
            if (!s || window.__hRunning) return;
            window.__hRunning = true;
            try {
                if (s.step !== 0) return;
                await wait(6000);
                s.out.reader = snap();
                s.out.clickedSettings = click('a[href="/settings"]');
                await wait(5000);
                s.out.onSettings = snap();
                const markBeforeReturn = unread().length;
                s.out.clickedBack = click('a[href="/"]');
                await wait(6000);
                const tReturn = Date.now();
                const markAtReturn = unread().length;
                s.out.afterReturn = Object.assign(snap(), { markAtReturn: markAtReturn, markBeforeReturn: markBeforeReturn });
                await wait(IDLE);
                const all = unread();
                const since = all.slice(markAtReturn);
                s.out.idle = Object.assign(snap(), {
                    // абсолютные времена + смещения от момента возврата — по ним видно,
                    // что таймер один и интервал ровно 60 с
                    sinceReturn: since.map((x) => x + " (+" + Math.round((parseInt(x.split("@")[1], 10) - tReturn) / 1000) + "s)"),
                    countSinceReturn: since.length,
                });
                s.step = 2;
                s.out.done = true;
                save(s);
            } catch (e) {
                s = load() || { step: -1, out: {} };
                s.out.fatal = String(e).slice(0, 300);
                save(s);
            } finally {
                window.__hRunning = false;
            }
        };
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", () => setTimeout(run, 0));
        } else {
            setTimeout(run, 0);
        }
    };

    const out = { startedAt: new Date().toISOString() };
    let page = null;
    try {
        page = await context.newPage();
        await page.addInitScript(INIT);
        await page.goto("http://localhost:5173/rss-list?plan=" + PLAN_ID, { waitUntil: "domcontentloaded", timeout: 30000 });
        out.launched = true;
        out.expectSeconds = Math.round(IDLE_MS / 1000) + 30;
    } catch (e) {
        out.fatal = String(e).slice(0, 300);
    }
    out.finishedAt = new Date().toISOString();
    return out;
}
