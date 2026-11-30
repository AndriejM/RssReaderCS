/**
 * Read-only probe: enumerate every endpoint the rss-list page calls, with the real
 * response shape (truncated), plus cold-start metrics. Pass-through only — the mock
 * never answers a request here (logOnly), so the app talks to the real backend.
 */
async (selected) => {
    const context = selected.context();
    const page = await context.newPage();
    await page.addInitScript(() => {
        if (window.__probeInstalled) return;
        window.__probeInstalled = true;
        window.__probe = { reqs: [], errors: [], nav: null };
        try {
            localStorage.setItem("rss-language", "ru");
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.indexOf("rss-reader:selection") === 0) localStorage.removeItem(k);
            }
        } catch (e) {}
        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u) {
            this.__p = { m: String(m).toUpperCase(), u: String(u) };
            return RealOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const info = this.__p;
            const xhr = this;
            if (info) {
                xhr.addEventListener("loadend", () => {
                    const path = info.u.replace(/^https?:\/\/[^/]+/, "");
                    let body = "";
                    try {
                        body = (xhr.responseText || "").slice(0, 300);
                    } catch (e) {}
                    window.__probe.reqs.push({ m: info.m, path: path, status: xhr.status, size: (xhr.responseText || "").length, body: body });
                });
            }
            return RealSend.apply(this, arguments);
        };
        addEventListener("unhandledrejection", (e) => {
            const r = e.reason;
            window.__probe.errors.push("unhandled " + ((r && (r.kind || "") + " " + (r.url || r.message)) || String(r)).slice(0, 160));
        });
        const realError = console.error.bind(console);
        console.error = (...a) => {
            window.__probe.errors.push("console.error " + a.map((x) => (x && (x.message || x.name)) || String(x)).join(" ").slice(0, 160));
            realError(...a);
        };
    });
    const t0 = Date.now();
    await page.goto("http://localhost:5173/rss-list?user=41", { waitUntil: "domcontentloaded", timeout: 30000 });
    let rows = 0;
    try {
        await page.waitForSelector('[role="listbox"][aria-label="Заголовки"] [role="option"]', { timeout: 25000 });
        rows = await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').count();
    } catch (e) {}
    await page.waitForTimeout(3000);
    const info = await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        const res = performance.getEntriesByType("resource");
        const xhr = res.filter((r) => /xmlhttprequest|fetch/.test(String(r.initiatorType)));
        return {
            title: document.title,
            domNodes: document.getElementsByTagName("*").length,
            heap: (performance.memory && performance.memory.usedJSHeapSize) || 0,
            nav: nav ? { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), loadEvent: Math.round(nav.loadEventEnd), responseEnd: Math.round(nav.responseEnd), duration: Math.round(nav.duration) } : null,
            resources: { total: res.length, xhr: xhr.length, transfer: Math.round(res.reduce((s, r) => s + (r.transferSize || 0), 0)), slowest: xhr.map((r) => ({ n: r.name.replace(/^https?:\/\/[^/]+/, "").slice(0, 44), d: Math.round(r.duration) })).sort((a, b) => b.d - a.d).slice(0, 5) },
            shown: (document.body.innerText.match(/(\d+)\s+показано/) || [])[1] || null,
            bodyErrors: ["Ошибка загрузки", "Что-то пошло не так", "No feeds", "0 показано"].filter((m) => document.body.innerText.includes(m)),
        };
    });
    const probe = await page.evaluate(() => ({
        reqs: window.__probe.reqs.map((r) => r.m + " " + r.path + " -> " + r.status + " (" + r.size + "B)"),
        errors: window.__probe.errors,
    }));
    const listBody = await page.evaluate(() => {
        const r = window.__probe.reqs.find((x) => /\/rss\/list\//.test(x.path));
        const u = window.__probe.reqs.find((x) => /unread-count/.test(x.path));
        const f = window.__probe.reqs.find((x) => /\/feeds\//.test(x.path));
        const uc = window.__probe.reqs.find((x) => /user-config/.test(x.path));
        const ac = window.__probe.reqs.find((x) => /app-config\/get/.test(x.path));
        return { list: r && r.body, unread: u && u.body, feeds: f && f.body, userConfig: uc && uc.body, appConfig: ac && ac.body };
    });
    await page.close();
    return { elapsedMs: Date.now() - t0, rows, info, probe, listBody };
}
