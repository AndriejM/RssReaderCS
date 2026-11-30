/**
 * S12-5 / S12-6 / S12-7 (план) — смена пользователя, заход на /settings и обратно,
 * таймер и память. Реальный бэкенд, без заглушек.
 *
 * Долгие waits живут НЕ в Node, а в самой странице: init-script содержит конечный
 * автомат шагов, его прогресс — в sessionStorage (переживает перезагрузку после
 * смены пользователя). Node только запускает план (?plan=N) и опрашивает результат,
 * поэтому длинное наблюдение не упирается в лимит одного MCP-вызова.
 *
 *   шаг 0 — пользователь 41: стартовый снапшот, 70 с наблюдения за таймером, затем
 *           POST /app-config/set-current-user/1 + location.reload()
 *   шаг 1 — пользователь 1: снапшот (заголовок/шапка/пути unread-count), SPA-переход
 *           на /settings → обратно на /rss-list, ещё 70 с наблюдения, затем вернуть
 *           defaultUserId=41
 *
 * Run:   playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12c-user-switch.js" })
 * Poll:  короткий execute c page.evaluate(() => JSON.parse(sessionStorage.__plan))
 */
async (selected) => {
    const context = selected.context();
    const STEP_SECONDS = 70;
    // "s12c" — смена пользователя + /settings; "idle" — 5 минут простоя (S12-7)
    const PLAN_ID = "s12c";

    const INIT = () => {
        const API = "http://localhost:8080";
        // ВАЖНО: init-script сериализуется в строку и не видит переменные Node —
        // всё, что нужно в браузере, объявляем только внутри этой функции.
        const STEP_SECONDS = 70;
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

        // --- план из URL (?plan=<id>) либо продолжение текущего шага после reload ------
        // reload после смены пользователя оставляет тот же URL, поэтому план опознаётся
        // по planId: совпал — продолжаем с сохранённого шага, нет — начинаем заново.
        if (PLAN !== null) {
            const cur = load();
            if (!cur || cur.planId !== PLAN) {
                save({ planId: PLAN, step: 0, out: {}, seed: Date.now() });
                try {
                    sessionStorage.removeItem("__reqs");
                    sessionStorage.removeItem("__statuses");
                    sessionStorage.removeItem("__errors");
                    sessionStorage.removeItem("__rejects");
                    sessionStorage.removeItem("__samples");
                } catch (e) {}
            }
        }
        if (PLAN !== null) {
            try {
                localStorage.setItem("rss-language", "ru");
                for (let i = localStorage.length - 1; i >= 0; i--) {
                    const k = localStorage.key(i);
                    if (k && k.indexOf("rss-reader:selection") === 0) localStorage.removeItem(k);
                }
            } catch (e) {}
        }
        const st = load();
        if (!st) return;

        // --- реестр запросов/ошибок/памяти, живущий в sessionStorage -------------------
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
        window.__h = { push, readArr };

        const note = (m) => push("__errors", String(m).slice(0, 160), 30);
        addEventListener("unhandledrejection", (e) => {
            push("__rejects", String((e.reason && e.reason.message) || e.reason).slice(0, 120), 20);
        });
        const realError = console.error.bind(console);
        console.error = (...a) => {
            note("console.error " + a.map((x) => (x && (x.message || x.name)) || String(x)).join(" "));
            realError(...a);
        };

        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u) {
            this.__h = { method: m, path: String(u).split("?")[0].replace(/^https?:\/\/[^/]+/, "") };
            return RealOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const h = this.__h;
            const xhr = this;
            if (!h) return RealSend.apply(this, arguments);
            const rec = { path: h.path, status: 0, at: Date.now() };
            push("__reqs", rec, 200);
            xhr.addEventListener("loadend", () => {
                // единственный способ обновить запись — пометить отдельным массивом
                push("__statuses", rec.path + "=" + xhr.status + "@" + rec.at, 200);
            });
            return RealSend.apply(this, arguments);
        };

        // --- снапшот состояния страницы --------------------------------------------------
        const snap = () => ({
            title: document.title,
            url: location.pathname,
            visibility: document.visibilityState,
            header: (document.querySelector("header") || document.body).innerText.replace(/\s+/g, " ").trim().slice(0, 120),
            counter: (document.querySelector("main") || document.body).innerText.replace(/\s+/g, " ").match(/\d+ показано[^\n]*/g) || [],
            unread: readArr("__statuses").filter((s) => /unread-count/.test(s)),
            dom: document.querySelectorAll("*").length,
            heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
            uncaught: readArr("__rejects").length,
            errors: readArr("__errors").slice(0, 5),
        });
        window.__hSnap = snap;

        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        // профиль памяти/DOM раз в 5 с: рост за время плана = признак утечки таймера
        setInterval(() => {
            let arr = [];
            try {
                arr = JSON.parse(sessionStorage.getItem("__samples") || "[]");
            } catch (e) {}
            arr.push([
                Math.round(Date.now() / 1000),
                document.querySelectorAll("*").length,
                performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
                readArr("__statuses").filter((x) => /unread-count/.test(x)).length,
            ]);
            if (arr.length > 120) arr = arr.slice(arr.length - 120);
            try {
                sessionStorage.setItem("__samples", JSON.stringify(arr));
            } catch (e) {}
        }, 5000);
        const click = (sel) => {
            const a = document.querySelector(sel);
            if (a) a.click();
            return !!a;
        };

        // --- конечный автомат шагов ------------------------------------------------------
        const run = async () => {
            let s = load();
            if (!s || window.__hRunning) return;
            window.__hRunning = true;
            try {
                if (s.step === 0) {
                    if (s.planId === "idle") {
                        // S12-7: 5 минут простоя на /rss-list, только сэмплирование
                        await wait(300000);
                        s.out.idle = snap();
                        s.step = 2;
                        s.out.done = true;
                        save(s);
                        return;
                    }
                    await wait(4000);
                    s.out.beforeSwitch = snap();
                    await wait(STEP_SECONDS * 1000);
                    s.out.pollOn41 = snap();
                    await fetch(API + "/app-config/set-current-user/1");
                    s.step = 1;
                    save(s);
                    location.reload();
                    return;
                }
                if (s.step === 1) {
                    await wait(5000);
                    s.out.afterSwitch = snap();
                    s.out.afterSwitch.rows = document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length;
                    // заодно фиксруем контролы шапки — нужно для S13 (a11y/hotkeys)
                    s.out.afterSwitch.headerButtons = Array.from(document.querySelectorAll("header button")).map(
                        (b) => (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 30) + "|role=" + b.getAttribute("role") + "|state=" + b.getAttribute("data-state")
                    );
                    const mark1 = readArr("__statuses").length;
                    click('a[href="/settings"]');
                    await wait(4000);
                    s.out.onSettings = snap();
                    click('a[href="/rss-list"]');
                    await wait(5000);
                    const mark2 = readArr("__statuses").length;
                    await wait(STEP_SECONDS * 1000);
                    const after = snap();
                    s.out.afterSettingsRoundTrip = Object.assign(after, {
                        callsWhileOnSettings: readArr("__statuses").slice(mark1, mark2),
                        callsSinceReturn: readArr("__statuses").slice(mark2),
                    });
                    await fetch(API + "/app-config/set-current-user/41");
                    s.step = 2;
                    s.out.done = true;
                    save(s);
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
        window.__hRun = run;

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
        await page.goto("http://localhost:5173/rss-list?user=41&plan=" + PLAN_ID, { waitUntil: "domcontentloaded", timeout: 30000 });
        out.launched = true;
        out.pollSeconds = STEP_SECONDS * 2 + 25;
    } catch (e) {
        out.fatal = String(e).slice(0, 300);
    }
    // страницу НЕ закрываем: план живёт в ней; закрывать нужно после чтения результатов
    out.tabOpened = page ? true : false;
    out.finishedAt = new Date().toISOString();
    return out;
}
