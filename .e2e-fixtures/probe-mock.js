/**
 * Диагностика: установлен ли патч XHR в мире страницы, и каким адаптером реально ходит axios.
 */
async (selected) => {
    const context = selected.context();
    const page = await context.newPage();
    await page.addInitScript(() => {
        if (window.__hInstalled) return;
        window.__hInstalled = true;
        const st = (window.__h = { reqs: [], installs: 1, via: [] });
        try {
            const raw = new URLSearchParams(location.search).get("mock");
            if (raw) sessionStorage.setItem("__mock", raw);
        } catch (e) {}
        const RealOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function (m, u) {
            this.__h = { m: String(m).toUpperCase(), u: String(u) };
            st.reqs.push("xhr " + this.__h.m + " " + String(u).replace(/^https?:\/\/[^/]+/, ""));
            return RealOpen.apply(this, arguments);
        };
        const RealFetch = window.fetch;
        window.fetch = function (input) {
            st.reqs.push("fetch " + String((input && input.url) || input).replace(/^https?:\/\/[^/]+/, ""));
            return RealFetch.apply(this, arguments);
        };
        st.doc = document.readyState;
    });
    await page.goto("http://localhost:5173/rss-list?user=41&mock=%7B%22unread%22%3A99%7D", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(5000);
    const out = await page.evaluate(() => {
        const all = [];
        try {
            const iframes = document.querySelectorAll("iframe");
            for (const f of iframes) all.push(f.id + "/" + f.className);
        } catch (e) {}
        return {
            reqs: (window.__h && window.__h.reqs) || "NO __h",
            mock: sessionStorage.getItem("__mock"),
            title: document.title,
            openSrc: XMLHttpRequest.prototype.open.toString().slice(0, 120),
            frames: all,
            iframes: document.querySelectorAll("iframe").length,
        };
    });
    await page.close();
    return out;
}
