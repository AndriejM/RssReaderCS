/**
 * Общий харнес прогонов S14+ (30.11.2026).
 *
 * Отличие от прогонов 29.11: скрипты запускаются не через MCP (`browser_run_code_unsafe`),
 * а как `node .e2e-fixtures/<harness>.js` с подключением к живому Chrome по CDP
 * (playwright-core, браузер не скачивается). Причина — п.7 §14.7: oversized-ответы MCP
 * обрезаются безвозвратно, из-за чего часть данных вчерашнего прогона пришлось собирать
 * заново (см. сноску под S13-4/S13-6).
 *
 * Правила §14.7 соблюдаются:
 *  - никакого CDP Fetch / `page.route` — моки только патчем XMLHttpRequest/fetch внутри
 *    страницы (`addInitScript`), конфиг в `sessionStorage.__mock`;
 *  - харнес открывает СВОЮ вкладку и закрывает её в `finally`;
 *  - долгие ожидания живут в странице, Node только запускает и коротко опрашивает;
 *  - каждый харнес заканчивается компактным объектом + `diag`.
 *
 * Экспорт: `run(name, fn)` — fn({ page, context, mock, diag, snap }) → результат.
 * Результат пишется в `.e2e-fixtures/out/<name>.json` и печатается в stdout.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const APP = "http://localhost:5173";
const CDP = "http://localhost:9222";
const API = "http://localhost:8080";
const OUT = path.join(__dirname, "out");

/**
 * Патч внутри страницы. Конфиг `sessionStorage.__mock`:
 *   logOnly: true            — ничего не подменять, только писать полный лог запросов
 *   statuses: {rx: 500}      — подменить HTTP-статус запросов, чей путь matches rx
 *                              (можно ограничить методом: `"PUT /rx": 500`)
 *   delays:   {rx: 3000}     — задержка ответа (реального или подменённого)
 *   hang:     rx             — запросы, matching rx, никогда не отвечают
 *   abort:    rx             — запросы, matching rx, падают с network error
 *   body:     {rx: {...}}    — подменить тело успешного ответа
 * Лог запросов: `window.__h.reqs` = [{m, p, s, bytes, t}] (t — мс от navigationStart).
 */
const installPatch = () => {
    if (window.__hInstalled) return;
    window.__hInstalled = true;
    const cfg = () => {
        try { return JSON.parse(sessionStorage.getItem("__mock") || "{}"); } catch { return {}; }
    };
    const st = window.__h = { reqs: [], errs: [], uncaught: 0, uncaughtShown: 0, marks: [] };
    const pick = (key, p, method) => {
        const c = cfg()[key];
        if (!c) return undefined;
        for (const rx of Object.keys(c)) {
            // Ключ может быть ограничен методом: "PUT ^/user-config/\d+/settings$" — иначе
            // заглушка на PUT затыкает и GET того же пути (DEF-26).
            const byMethod = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+([\s\S]*)$/.exec(rx);
            if (byMethod) {
                if (byMethod[1] !== method) continue;
                if (new RegExp(byMethod[2]).test(p)) return c[rx];
            } else if (new RegExp(rx).test(p)) {
                return c[rx];
            }
        }
        return undefined;
    };
    const rxOf = (key) => { const v = cfg()[key]; return v && new RegExp(v); };
    const label = (rawUrl) => String(rawUrl).split("?")[0].replace(/^https?:\/\/[^/]+/, "");
    const note = (m) => {
        st.errs.push(String(m).slice(0, 300));
        if (st.errs.length > 60) st.errs.shift();
    };
    addEventListener("error", (e) => note("error: " + (e.message || "?")));
    addEventListener("unhandledrejection", (e) => {
        st.uncaught++;
        const r = e.reason;
        note("unhandled: " + ((r && (r.message || r.name)) || String(r)));
        // Этот слушатель навешан раньше слушателя приложения (main.tsx глушит ApiError),
        // поэтому defaultPrevented здесь ещё false. Считаем после всех обработчиков:
        // uncaughtShown — то, что действительно попало бы в консоль.
        setTimeout(() => { if (!e.defaultPrevented) st.uncaughtShown++; }, 0);
    });
    const brief = (x) => {
        if (x == null) return String(x);
        if (x.message || x.name) return String(x.message || x.name);
        return (typeof x === "string" ? x : String(x)).replace(/\s+/g, " ").slice(0, 140);
    };
    // React передаёт предупреждения форматной строкой + аргументами (%s/%o). Без подстановки
    // аргументов в лог попадает бессмысленный текст с «%s» — подставляем.
    const fmt = (a) => {
        const first = a[0];
        if (typeof first === "string" && /%[sdofi]/.test(first)) {
            let i = 0;
            const head = first.replace(/%[sdofi]|%%/g, (m) => {
                if (m === "%%") return "%";
                i += 1;
                return brief(a[i]);
            });
            return [head, ...a.slice(i + 1).map(brief)].filter(Boolean).join(" | ");
        }
        return a.map(brief).join(" | ");
    };
    const realError = console.error.bind(console);
    console.error = (...a) => {
        note("console.error: " + fmt(a));
        realError(...a);
    };

    const RealOpen = XMLHttpRequest.prototype.open;
    const RealSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        this.__h = { m: String(method).toUpperCase(), p: label(url), t0: performance.now() };
        return RealOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
        const h = this.__h;
        if (!h) return RealSend.apply(this, args);
        const status = pick("statuses", h.p, h.m);
        const delay = pick("delays", h.p, h.m);
        const hang = rxOf("hang") && rxOf("hang").test(h.p);
        const abort = rxOf("abort") && rxOf("abort").test(h.p);
        const record = (s, bytes) => st.reqs.push({ m: h.m, p: h.p, s, bytes, t: Math.round(performance.now()) });
        const xhr = this;
        if (hang || abort) {
            record(hang ? "hang" : "abort", 0);
            setTimeout(() => {
                try { xhr.dispatchEvent(new ProgressEvent("error")); } catch (e) { note("xhr " + e.message); }
            }, hang ? 10 ** 9 : 30);
            return;
        }
        if (status !== undefined) {
            record(status, 0);
            const body = JSON.stringify((cfg().body && cfg().body[Object.keys(cfg().body).find((r) => new RegExp(r).test(h.p))]) || { message: "mocked" });
            setTimeout(() => {
                try {
                    const ok = status >= 200 && status < 300;
                    Object.defineProperty(xhr, "readyState", { configurable: true, get: () => 4 });
                    Object.defineProperty(xhr, "status", { configurable: true, get: () => status });
                    Object.defineProperty(xhr, "statusText", { configurable: true, get: () => "Mocked" });
                    Object.defineProperty(xhr, "responseText", { configurable: true, get: () => (ok ? body : "{}") });
                    Object.defineProperty(xhr, "response", { configurable: true, get: () => (ok ? body : "{}") });
                    xhr.getAllResponseHeaders = () => "content-type: application/json\r\n";
                    xhr.getResponseHeader = (hh) => (/content-type/i.test(hh) ? "application/json" : null);
                    // Настоящий XHR на 4xx/5xx transport-ошибки НЕ даёт: запрос завершается
                    // штатно (load/loadend), а статус читается из response. Если вместо этого
                    // послать "error", axios выдаст «Network Error» и замеряется не то
                    // (проверено: до правки 500 на /app-config/get давал «Network Error»).
                    xhr.dispatchEvent(new ProgressEvent("load"));
                    xhr.dispatchEvent(new ProgressEvent("loadend"));
                } catch (e) { note("xhr respond: " + e.message); }
            }, delay ?? 30);
            return;
        }
        xhr.addEventListener("loadend", () => record(xhr.status, (xhr.responseText || "").length));
        if (delay) {
            // Задержка реального запроса: откладываем отправку, ответ остаётся настоящим.
            setTimeout(() => RealSend.apply(xhr, args), delay);
            return;
        }
        return RealSend.apply(this, args);
    };
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
        const m = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
        const p = label(typeof input === "string" ? input : input.url);
        const status = pick("statuses", p, m);
        const rec = (s, bytes) => st.reqs.push({ m, p, s, bytes, t: Math.round(performance.now()) });
        if (status !== undefined) {
            rec(status, 0);
            return new Response("{}", { status, headers: { "content-type": "application/json" } });
        }
        const res = await realFetch(input, init);
        try { rec(res.status, (await res.clone().text()).length); } catch { rec(res.status, -1); }
        return res;
    };
    st.mark = (name) => st.marks.push(name + "@" + Math.round(performance.now()));
};

const DIAG = () => {
    const mem = performance.memory ? performance.memory.usedJSHeapSize : 0;
    return {
        url: location.pathname + location.search,
        dom: document.getElementsByTagName("*").length,
        heapMB: +(mem / 1048576).toFixed(1),
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        reqs: window.__h ? window.__h.reqs.length : -1,
        uncaught: window.__h ? window.__h.uncaught : -1,
        uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
        errs: window.__h ? window.__h.errs.length : -1,
    };
};

async function run(name, fn) {
    const browser = await chromium.connectOverCDP(CDP);
    const context = browser.contexts()[0] || (await browser.newContext());
    const page = await context.newPage();
    const consoleLines = [];
    page.on("console", (m) => {
        if (m.type() === "error" || m.type() === "warning") {
            consoleLines.push(m.type() + ": " + m.text().slice(0, 160));
            if (consoleLines.length > 40) consoleLines.shift();
        }
    });
    page.setDefaultTimeout(20000);

    // Конфиг моков передаётся аргументом: addInitScript сериализует функцию в строку,
    // переменные Node внутри неё не видны (§14.7 п.7).
    const mock = async (obj) => {
        await page.addInitScript((s) => { try { sessionStorage.setItem("__mock", s); } catch (e) {} }, JSON.stringify(obj || {}));
    };
    const diag = () => page.evaluate(DIAG);
    const snap = async (label) => {
        const d = await diag();
        d.at = label;
        return d;
    };

    let result;
    let partial = null;
    // keep(obj) — сохранить ссылку на накопительный результат, чтобы при падении харнеса
    // в середине прогона в out-файл попало хотя бы то, что успели собрать.
    const keep = (o) => { partial = o; };
    try {
        result = await fn({ page, context, mock, diag, snap, consoleLines, keep });
    } catch (e) {
        result = { error: String((e && e.message) || e).slice(0, 400), partial };
    } finally {
        try { await page.close(); } catch {}
        await browser.close();
    }

    result.finishedAt = new Date().toISOString();
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, name + ".json"), JSON.stringify(result, null, 1));
    console.log(JSON.stringify(result));
    return result;
}

/** Перезапись языка/плана до прогона (п.4 §14.7). Передаётся в addInitScript. */
const initEnv = (lang) => {
    try {
        localStorage.setItem("rss-language", lang);
        sessionStorage.removeItem("__plan");
    } catch (e) {}
};

/** Прямые вызовы бэкенда из Node (для baseline/cleanup). */
async function api(method, urlPath, body) {
    const res = await fetch(API + urlPath, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text.slice(0, 200); }
    return { status: res.status, body: json };
}

module.exports = { run, installPatch, DIAG, initEnv, api, APP, API };
