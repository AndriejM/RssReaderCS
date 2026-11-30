/**
 * S12-5 (дополнение): 130 с наблюдения ПОСЛЕ смены пользователя.
 * Проверяет, что опрос идёт только по новому userId (старый таймер не пережил смену)
 * и что интервал для нового профиля тоже ровно 60 с.
 *
 * Смена — та же последовательность, что делает UserSelector.changeUser:
 * POST /app-config/set-current-user/{id} + location.reload().
 * В конце возвращает defaultUserId = 41.
 *
 * Run:  playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12e-user-observe.js" })
 * Poll: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12c-poll.js" }) через ~150 с
 */
async (selected) => {
    const context = selected.context();
    const PLAN_ID = "s12e";

    const INIT = () => {
        // init-script сериализуется: переменные Node снаружи не видны
        const API = "http://localhost:8080";
        const OBSERVE_MS = 130000;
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
            header: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 120),
            unread: unread(),
            dom: document.querySelectorAll("*").length,
            heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
            uncaught: readArr("__rejects").length,
            errors: readArr("__errors").length,
        });
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const api = (path) =>
            fetch(API + path)
                .then((r) => r.status)
                .catch((e) => "err " + e);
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
                for (;;) {
                    s = load();
                    if (s.step === 0) {
                        await wait(6000);
                        s.out.base = snap();
                        s.out.set1 = await api("/app-config/set-current-user/1");
                        s.step = 1;
                        save(s);
                        location.reload();
                        return;
                    }
                    if (s.step === 1) {
                        const t0 = Date.now();
                        await wait(130000);
                        const all = unread();
                        s.out.onUser1 = Object.assign(snap(), {
                            sinceSwitch: all
                                .filter((x) => Number(x.split("@")[1]) > t0)
                                .map((x) => x + " (+" + Math.round((parseInt(x.split("@")[1], 10) - t0) / 1000) + "s)"),
                            countSinceSwitch: all.filter((x) => Number(x.split("@")[1]) > t0).length,
                        });
                        s.out.set41 = await api("/app-config/set-current-user/41");
                        s.step = 2;
                        s.out.done = true;
                        save(s);
                        location.reload();
                        return;
                    }
                    return;
                }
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
        out.expectSeconds = 150;
    } catch (e) {
        out.fatal = String(e).slice(0, 300);
    }
    out.finishedAt = new Date().toISOString();
    return out;
}
