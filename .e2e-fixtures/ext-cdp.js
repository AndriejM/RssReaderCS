/**
 * Минимальный CDP-клиент поверх Node WebSocket (глобальный в Node 22+).
 * Нужен, чтобы выполнять Runtime.evaluate в контексте service worker расширения:
 * Playwright до SW-таргетов не доходит (context.serviceWorkers() не даёт evaluate).
 */
const EXT_PORT = 9223;

const targets = async () => {
    const r = await fetch(`http://localhost:${EXT_PORT}/json/list`);
    if (!r.ok) throw new Error(`CDP /json/list → ${r.status}`);
    return r.json();
};

/** Ищем id расширения по его SW (src/background.js) или любой extension-таргет. */
const findExtensionId = async (timeoutMs = 20000) => {
    const t0 = Date.now();
    for (;;) {
        const list = await targets();
        const sw = list.find((t) => /chrome-extension:\/\/[^/]+\/src\/background\.js/.test(t.url || ""));
        if (sw) return { id: sw.url.match(/chrome-extension:\/\/([^/]+)/)[1], sw };
        const page = list.find((t) => /chrome-extension:\/\/[^/]+/.test(t.url || ""));
        if (page) return { id: page.url.match(/chrome-extension:\/\/([^/]+)/)[1], sw: null };
        if (Date.now() - t0 > timeoutMs) throw new Error("extension target not found");
        await new Promise((r) => setTimeout(r, 1000));
    }
};

const swTarget = async () =>
    (await targets()).find((t) => t.type === "service_worker" && /\/src\/background\.js$/.test(t.url || "")) || null;

/** Один вызов Runtime.evaluate: открываем сокет, ждём ответ, закрываем. */
const evaluate = (wsUrl, expression, { timeoutMs = 20000 } = {}) =>
    new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        let done = false;
        const finish = (fn, value) => {
            if (done) return;
            done = true;
            try { ws.close(); } catch { /* уже закрыт */ }
            fn(value);
        };
        const timer = setTimeout(() => finish(reject, new Error("CDP evaluate timeout")), timeoutMs);
        ws.addEventListener("open", () =>
            ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }))
        );
        ws.addEventListener("message", (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.id !== 1) return;
            clearTimeout(timer);
            if (msg.error) return finish(reject, new Error(`CDP ${msg.error.message}`));
            const res = msg.result || {};
            if (res.exceptionDetails) {
                const d = res.exceptionDetails;
                return finish(reject, new Error(`SW throw: ${d.exception?.description || d.text}`));
            }
            finish(resolve, res.result?.value);
        });
        ws.addEventListener("error", () => { clearTimeout(timer); finish(reject, new Error("CDP socket error")); });
    });

/**
 * Выполнить выражение в SW. Если SW спит и таргета нет — будим через событие
 * (chrome.storage.local.set из любой extension-страницы) и повторяем.
 */
const swEval = async (id, expression, { wake, timeoutMs = 20000 } = {}) => {
    const t0 = Date.now();
    let last = null;
    for (;;) {
        const t = await swTarget();
        if (t?.webSocketDebuggerUrl) {
            try {
                return await evaluate(t.webSocketDebuggerUrl, expression, { timeoutMs });
            } catch (e) {
                last = e;
            }
        } else if (typeof wake === "function") {
            try { await wake(); } catch { /* страница может быть закрыта */ }
        }
        if (Date.now() - t0 > 30000) throw last || new Error("service worker target unavailable");
        await new Promise((r) => setTimeout(r, 1200));
    }
};

module.exports = { EXT_PORT, targets, findExtensionId, swTarget, evaluate, swEval };
