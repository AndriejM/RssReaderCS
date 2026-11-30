/**
 * S4-13 — переключение записей во время загрузки полного текста (чистый вариант).
 *
 * Мешающий фактор: при isSetClickedRssToRead=true клик по заголовку помечает его прочитанным,
 * запись уходит из «непрочитанного» списка, и выбор соскакивает на соседнюю строку — сценарий
 * становится невоспроизводимым. Поэтому на время прогона глобальный флаг выключается через
 * POST /app-config/save и сразу возвращается.
 *
 * Мок: POST /rss/rss/{id}/full-text отвечает через 4000 мс телом {text:"FULLTEXT_MARKER_A|B"}.
 * Сценарий: A → «Полный текст» → через ~700 мс B → «Полный текст» → дождаться обоих ответов.
 * Ожидание: текст A в панели не появляется, когда выбрана B (select() сбрасывает fullText,
 * rss-list.page.tsx:257-260).
 *
 * Run: node .e2e-fixtures/s4-13-fulltext.js
 */
const { run, initEnv, api } = require("./harness");

const PATCH = () => {
    try {
        localStorage.setItem("rss-language", "ru");
        window.__ftSeq = 0;
        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u, ...r) {
            this.__ft = /full-text/.test(String(u));
            if (this.__ft) {
                const n = window.__ftSeq++;
                this.__ftBody = JSON.stringify({ text: "FULLTEXT_MARKER_" + (n === 0 ? "A" : "B"), truncated: false });
                // A отвечает ПОСЛЕ B: если состояние не защищено, ответ A перетрёт панель B
                this.__ftDelay = n === 0 ? 6000 : 800;
            }
            return RealOpen.call(this, m, u, ...r);
        };
        XMLHttpRequest.prototype.send = function (...a) {
            if (!this.__ft) return RealSend.apply(this, a);
            const xhr = this;
            setTimeout(() => {
                try {
                    Object.defineProperty(xhr, "readyState", { configurable: true, get: () => 4 });
                    Object.defineProperty(xhr, "status", { configurable: true, get: () => 200 });
                    Object.defineProperty(xhr, "statusText", { configurable: true, get: () => "OK" });
                    Object.defineProperty(xhr, "responseText", { configurable: true, get: () => xhr.__ftBody });
                    Object.defineProperty(xhr, "response", { configurable: true, get: () => xhr.__ftBody });
                    xhr.getAllResponseHeaders = () => "content-type: application/json\r\n";
                    xhr.getResponseHeader = (h) => (/content-type/i.test(h) ? "application/json" : null);
                    xhr.dispatchEvent(new ProgressEvent("load"));
                    xhr.dispatchEvent(new ProgressEvent("loadend"));
                } catch (e) { /* вкладка закрыта */ }
            }, xhr.__ftDelay || 4000);
        };
    } catch (e) { /* noop */ }
};

const CONTENT = () => {
    const t = ((document.querySelector("main") || document.body).innerText || "").replace(/\s+/g, " ");
    const sel = [...document.querySelectorAll('[role="option"][aria-selected="true"]')].map((o) => (o.innerText || "").replace(/\s+/g, " ").slice(0, 30));
    return {
        hasA: /FULLTEXT_MARKER_A/.test(t),
        hasB: /FULLTEXT_MARKER_B/.test(t),
        loading: /Загрузка полного текста/i.test(t),
        selected: sel,
        ftReqs: window.__ftSeq,
        head: t.slice(0, 60),
    };
};

run("s4-13-fulltext", async ({ page, keep }) => {
    const out = {};
    keep(out);

    const before = await api("GET", "/app-config/get");
    out.appConfigBefore = before.body;
    await api("POST", "/app-config/save", {
        id: before.body.id,
        appConfigPayload: { ...before.body.appConfigPayload, isSetClickedRssToRead: false },
    });

    try {
        await page.addInitScript(initEnv, "ru");
        await page.addInitScript(PATCH);
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(1500);

        out.flag = await page.evaluate(() => !!document.querySelector('[role="option"]'));
        const titles = await page.evaluate(() => [...document.querySelectorAll('[role="option"]')].slice(0, 3).map((o) => (o.innerText || "").replace(/\s+/g, " ").slice(0, 30)));
        out.titles = titles;

        const clickIdx = async (i) => await page.evaluate((n) => {
            const o = [...document.querySelectorAll('[role="option"]')][n];
            if (!o) return null;
            o.click();
            return (o.innerText || "").replace(/\s+/g, " ").slice(0, 30);
        }, i);

        out.clickedA = await clickIdx(0);
        await page.waitForTimeout(400);
        await page.click('button[aria-label="Полный текст"]');
        await page.waitForTimeout(700);
        out.duringA = await page.evaluate(CONTENT);

        out.clickedB = await clickIdx(1);
        await page.waitForTimeout(400);
        out.afterSwitch = await page.evaluate(CONTENT);
        await page.click('button[aria-label="Полный текст"]');
        await page.waitForTimeout(700);
        out.duringB = await page.evaluate(CONTENT);

        await page.waitForTimeout(5000);
        out.afterBoth = await page.evaluate(CONTENT);
        await page.waitForTimeout(2000);
        out.settled = await page.evaluate(CONTENT);
    } finally {
        const restore = await api("POST", "/app-config/save", {
            id: before.body.id,
            appConfigPayload: { ...before.body.appConfigPayload, isSetClickedRssToRead: true },
        });
        out.appConfigRestored = (await api("GET", "/app-config/get")).body.appConfigPayload.isSetClickedRssToRead;
        out.restoreStatus = restore.status;
    }

    return out;
});
