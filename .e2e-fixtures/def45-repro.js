/**
 * DEF-45 regression repro — a failing backend must not take the tab down.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/def45-repro.js" })
 * Takes about a minute. Each scenario reloads with its own config in sessionStorage:
 *   app  — GET /app-config/get 500          (DEF-27 class: the whole shell depends on it)
 *   list — GET /rss/list/* 500, item 404    (DEF-38 / DEF-40: the real backend state)
 *   all  — everything fails at once
 *
 * Healthy endpoints answer with realistic payloads (see BODIES), so a scenario only breaks
 * what it is supposed to break.
 *
 * RULE (methodology §13.2): never mock with page.route / CDP Fetch. Interception keeps the
 * requests and their bodies alive inside the renderer while the MCP thread is busy, and that
 * is what produced the 8.9 GB renderer working set (DEF-45). Everything here lives in the
 * page and short-circuits XMLHttpRequest / fetch before they touch the network.
 */
async (selected) => {
    const context = selected.context();

    // Real routes are "/", "/rss-list", "/settings" (src/shared/model/routes.ts).
    const START_URL = "http://localhost:5173/rss-list";

    // Set to a scenario name, or a list of them, to run only those while iterating (the full
    // run takes ~2 min, which is longer than one comfortable tool call).
    const ONLY = ["list"];

    const SCENARIOS = [
        {name: "app", mock: {configStatus: 500}},
        {name: "list", mock: {listStatus: 500, itemStatus: 404, unreadStatus: 500}},
        {name: "all", mock: {configStatus: 500, listStatus: 500, itemStatus: 404, refreshStatus: 500, unreadStatus: 500}},
        // DEF-42: POST /rss/rss/{id}/full-text never answers, so only the client-side axios
        // timeout can end the loading state. All other endpoints stay real here.
        {name: "timeout", mock: {fullText: "hang"}, fullTextFlow: true},
    ].filter((s) => !ONLY || [].concat(ONLY).includes(s.name));

    // The patch must exist before the app bundle runs, so it is an init script and the config
    // travels through sessionStorage, which survives a same-tab reload.
    const install = () => {
        // addInitScript stays attached for the life of the tab, so repeated harness runs must
        // not stack another copy of the patch on top of the previous one.
        if (window.__def45Installed) return;
        window.__def45Installed = true;
        const cfg = () => {
            try { return JSON.parse(sessionStorage.getItem("__mock") || "{}"); } catch { return {}; }
        };
        const state = window.__def45 = {reqs: [], errs: [], rejects: [], errCount: 0, uncaught: 0};
        const note = (m) => {
            state.errCount++;
            if (state.errs.length < 40) state.errs.push(String(m).slice(0, 200));
        };
        addEventListener("error", (e) => note("error: " + (e.message || "?")));
        addEventListener("unhandledrejection", (e) => {
            state.uncaught++;
            const r = e.reason;
            note("unhandled: " + ((r && (r.message || r.name)) || String(r)));
            // ApiError carries which endpoint actually failed, so an unhandled rejection can be
            // traced to its request instead of guessed at from the axios message.
            // The reason alone ("Request failed with status code 500") does not say who left the
            // promise unhandled, so keep the endpoint the ApiError came from plus the rejecting
            // frames. The url is only present on ApiError, which also proves the failure reached
            // the app layer rather than being an axios internal.
            const where = r && r.url ? [r.kind, r.status, r.url].join(" ") : "no-ApiError";
            if (r && r.stack) {
                const stack = String(r.stack).split("\n").slice(1, 9).join(" | ");
                note("stack: " + stack);
                if (state.rejects.length < 6) state.rejects.push(where + " :: " + stack);
            }
        });
        const realError = console.error.bind(console);
        console.error = (...args) => {
            note("console.error: " + args.map((a) => (a && (a.message || a.name)) || String(a)).join(" "));
            realError(...args);
        };

        // Payloads shaped like the real DTOs (src/shared/model/types.ts), so a 200 from the
        // mock is indistinguishable from a 200 from the backend.
        const BODIES = {
            config: {id: 1, appConfigPayload: {defaultUserId: 41, daysForSetRead: 3, daysForCleanRssItems: 30, isSetClickedRssToRead: true}},
            users: [{id: 41, userName: "QA-User-R"}, {id: 1, userName: "DEFAULT"}],
            userConfig: {
                id: 41,
                userName: "QA-User-R",
                userConfigPayload: {
                    defaultCronExpression: "0 0 * * *",
                    groups: [{uuid: "g1", name: "QA", rssConfigs: [{id: 1, rssUrl: "http://example.org/feed", rssName: "QA Feed", groupId: "g1"}]}],
                    settings: {
                        language: "en", layout: "three", readTtlDays: 30, firstFeedDone: true,
                        fontScales: {feeds: 100, headlines: 100, content: 100},
                        columnWidths: {feeds: 220, headlines: 380},
                        rowHeights: {headlines: 40, content: 40},
                    },
                },
            },
            list: [{id: 1, rssId: 1, title: "QA headline", author: "qa", guid: "guid-1", description: "body", content: "body", link: "http://example.org/1", imageUrl: null, publishedAt: new Date().toISOString(), createdAt: new Date().toISOString()}],
            item: {id: 1, rssId: 1, title: "QA headline", author: "qa", guid: "guid-1", description: "body", content: "body", link: "http://example.org/1", imageUrl: null, publishedAt: new Date().toISOString(), createdAt: new Date().toISOString()},
            unread: {totalCount: 1, feedsCount: 1, feedCounts: {"1": 1}},
            empty: {},
        };

        // Returns the configured failure status for an endpoint, or undefined to let it through.
        const statusFor = (method, rawUrl) => {
            const c = cfg();
            const path = String(rawUrl).split("?")[0];
            if (/\/app-config\/get/.test(path)) return c.configStatus;
            if (/\/rss\/list\//.test(path)) return c.listStatus;
            if (/\/rss\/refresh(-all)?\//.test(path)) return c.refreshStatus;
            if (/\/rss\/unread-count\//.test(path)) return c.unreadStatus;
            if (method === "GET" && /\/rss\/rss\/\d+$/.test(path)) return c.itemStatus;
            // "hang" = the socket never answers; axios must give up on its own timeout
            // (DEF-42). Everything else falls through to the real backend.
            if (method === "POST" && /\/full-text$/.test(path)) return c.fullText;
            return undefined;
        };
        const bodyFor = (method, rawUrl) => {
            const path = String(rawUrl).split("?")[0];
            if (/\/app-config\/get/.test(path)) return BODIES.config;
            if (/\/user\/find/.test(path)) return BODIES.users;
            if (/\/user-config\//.test(path)) return BODIES.userConfig;
            if (/\/rss\/list\//.test(path)) return BODIES.list;
            if (/\/rss\/unread-count\//.test(path)) return BODIES.unread;
            if (method === "GET" && /\/rss\/rss\/\d+$/.test(path)) return BODIES.item;
            return BODIES.empty;
        };
        const label = (method, rawUrl, status, via) => {
            const path = String(rawUrl).split("?")[0].replace(/^https?:\/\/[^/]+/, "");
            state.reqs.push(via + " " + method + " " + path + " -> " + status);
        };

        // --- XMLHttpRequest (axios' browser adapter) ---------------------------------
        const RealOpen = XMLHttpRequest.prototype.open;
        const RealSend = XMLHttpRequest.prototype.send;
        const RealSetH = XMLHttpRequest.prototype.setRequestHeader;
        XMLHttpRequest.prototype.open = function (method, url, ...rest) {
            const path = String(url);
            this.__def45 = {method: String(method).toUpperCase(), url: path};
            this.__def45.status = statusFor(this.__def45.method, path);
            return RealOpen.call(this, method, url, ...rest);
        };
        XMLHttpRequest.prototype.setRequestHeader = function () {
            if (this.__def45 && this.__def45.status !== undefined) return;
            return RealSetH.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function (...args) {
            const m = this.__def45;
            if (!m || m.status === undefined) {
                // logOnly mode: pass the request through to the real backend and record only the
                // status and body size — enough to see what the app asked for without mocks.
                if (m && cfg().logOnly) {
                    const xhr = this;
                    xhr.addEventListener("loadend", () => label(m.method, m.url, xhr.status, `real:${String(xhr.responseText || "").length}`));
                }
                return RealSend.apply(this, args);
            }
            const c = cfg();
            const status = m.status;
            const xhr = this;
            label(m.method, m.url, status, "xhr");
            if (status === "hang") {
                // Emulate the browser's own contract: XHR.timeout starts counting at send() and a
                // "timeout" event ends the request. Reading xhr.timeout instead of hardcoding a
                // delay measures what the app actually asked for — with no timeout configured the
                // pane stays in its loading state forever, which is exactly DEF-42.
                const ms = Number(xhr.timeout) || 0;
                if (!ms) {
                    note("hang: xhr.timeout=0, no client-side timeout configured");
                    return undefined;
                }
                setTimeout(() => {
                    try {
                        (xhr.ontimeout || (() => {}))(new Event("timeout"));
                        xhr.dispatchEvent(new Event("timeout"));
                    } catch (e) { note("xhr timeout: " + e.message); }
                }, ms);
                return undefined;
            }
            const ok = status >= 200 && status < 300;
            const body = JSON.stringify(ok ? bodyFor(m.method, m.url) : {message: "mocked"});
            setTimeout(() => {
                try {
                    Object.defineProperty(xhr, "readyState", {configurable: true, get: () => 4});
                    Object.defineProperty(xhr, "status", {configurable: true, get: () => status});
                    Object.defineProperty(xhr, "statusText", {configurable: true, get: () => "Mocked"});
                    Object.defineProperty(xhr, "responseText", {configurable: true, get: () => body});
                    Object.defineProperty(xhr, "response", {configurable: true, get: () => body});
                    xhr.getAllResponseHeaders = () => "content-type: application/json\r\n";
                    xhr.getResponseHeader = (h) => (/content-type/i.test(h) ? "application/json" : null);
                    (xhr.onreadystatechange || (() => {}))(new Event("readystatechange"));
                    // A real XHR does not fire "error" for an HTTP status: it completes and
                    // axios settles on loadend. Only status 0 would be an error.
                    if (ok) (xhr.onload || (() => {}))(new Event("load"));
                    (xhr.onloadend || (() => {}))(new Event("loadend"));
                    xhr.dispatchEvent(new Event(ok ? "load" : "error"));
                    xhr.dispatchEvent(new Event("loadend"));
                } catch (e) { note("xhr respond: " + e.message); }
            }, c.delayMs ?? 40);
            return undefined; // the mocked request must never reach the network
        };

        // --- fetch (in case the transport ever changes, e.g. axios >= 1.13 default) ---
        const RealFetch = window.fetch;
        window.fetch = function (input, init) {
            const rawUrl = typeof input === "string" ? input : (input && input.url) || "";
            const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
            const status = statusFor(method, rawUrl);
            if (status === undefined) {
                if (cfg().logOnly) {
                    return RealFetch.apply(this, arguments).then((res) => {
                        label(method, rawUrl, res.status, "fetch-real");
                        return res;
                    });
                }
                return RealFetch.apply(this, arguments);
            }
            if (status === "hang") return new Promise(() => {}); // never settles on purpose
            label(method, rawUrl, status, "fetch");
            const ok = status >= 200 && status < 300;
            const body = JSON.stringify(ok ? bodyFor(method, rawUrl) : {message: "mocked"});
            return new Promise((resolve) => setTimeout(() => resolve(new Response(body, {
                status,
                statusText: "Mocked",
                headers: {"content-type": "application/json"},
            })), (cfg().delayMs ?? 40)));
        };
    };

    const sample = () => page.evaluate(() => {
        const s = window.__def45 || {reqs: [], errs: [], errCount: 0, uncaught: 0};
        const pick = (sel) => {
            const el = document.querySelector(sel);
            return el ? el.textContent.replace(/\s+/g, " ").trim() : null;
        };
        const text = document.body.textContent.replace(/\s+/g, " ").trim();
        const pickText = (sel) => {
            const el = document.querySelector(sel);
            return el ? (el.textContent || "").replace(/\s+/g, " ").trim() : null;
        };
        return {
            heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576),
            nodes: document.getElementsByTagName("*").length,
            options: document.querySelectorAll('[role="option"]').length,
            reqs: s.reqs.length,
            errCount: s.errCount,
            uncaught: s.uncaught,
            buttons: Array.from(document.querySelectorAll("button")).map((b) => b.textContent.trim().slice(0, 24)),
            shell: !!document.querySelector("aside, header"),
            errorView: !!document.querySelector("main button"),
            bodyLen: text.length,
            bodyText: text.slice(0, 150),
            // The page must say *something* while a query is in flight and *something* when it
            // failed — an empty <body> is what the user sees as "the tab died".
            loadingView: text.includes("Загрузка…"),
            fullTextLoading: text.includes("Загрузка полного текста"),
            fullTextError: text.includes("Не удалось загрузить полный текст"),
            contentText: pickText("main"),
            // #root without children is the real "app renders nothing" signal: it means React
            // is mounted but produced an empty document, which is what a hung tab looks like.
            rootChildren: (document.getElementById("root") || {childElementCount: -1}).childElementCount,
            // A blank body with no error view is the failure mode worth reading in full,
            // so keep the markup and the last errors instead of guessing at them later.
            html: document.body.innerHTML.replace(/\s+/g, " ").trim().slice(0, 260),
            rejects: (s.rejects || []).slice(-3),
            failedReqs: s.reqs.filter((r) => /-> (?:[45]\d\d|hang)$/.test(r)).slice(0, 8),
            lastErrs: s.errs.slice(-6),
        };
    });

    const wait = (ms) => page.waitForTimeout(ms);
    const safeKey = (key) => Promise.race([
        // Real key presses only, but never block the harness on a wedged renderer.
        page.keyboard.press(key).then(() => "ok").catch((e) => "throw:" + e.message.split("\n")[0]),
        wait(5000).then(() => "TIMEOUT"),
    ]);

    // addInitScript stays attached for the life of a tab, so always drive a tab this harness
    // opened itself: a fresh one gets the current version of the patch above, and the user's own
    // tabs are never navigated. bringToFront keeps it visible — a hidden tab gets its timers
    // clamped to 1 s by Chrome, which would distort every timing in the run.
    const page = await context.newPage();
    await page.bringToFront();
    await page.addInitScript(install);

    const results = [];
    for (const {name, mock, fullTextFlow} of SCENARIOS) {
        await page.goto(START_URL, {waitUntil: "domcontentloaded"});
        await page.evaluate((m) => {
            // A selection saved by an earlier run can point at a feed that has no items left,
            // which leaves the headline list empty and every row-based step without anything to
            // click — so every scenario starts from "all feeds".
            Object.keys(localStorage)
                .filter((k) => k.startsWith("rss-reader:selection:"))
                .forEach((k) => localStorage.removeItem(k));
            // Labels below are read from the DOM, so pin the UI language.
            localStorage.setItem("rss-language", "ru");
            sessionStorage.setItem("__mock", JSON.stringify(m));
        }, mock);
        await page.reload({waitUntil: "domcontentloaded"});

        // Let React mount before the first sample: #root is empty until the bundle runs, and
        // counting that as a blank page would flag every run.
        await wait(1500);
        const timeline = [{phase: "mounted", ...(await sample())}];
        // leo-query retries a failed query 5 times (0/1/2/4 s), so the failure UI only lands
        // after ~10 s. Sample past that, or the run measures the retry window, not the result.
        for (const [phase, ms] of [["t+6s", 6000], ["t+14s", 8000]]) {
            await wait(ms);
            timeline.push({phase, ...(await sample())});
        }

        // Hammer the invalidation path: R = refresh all, which refetches the list every pass.
        const keys = [];
        for (let i = 0; i < 4; i++) {
            keys.push(await safeKey("r"));
            await wait(300);
        }
        await wait(4000);
        timeline.push({phase: "after-4x-R", keys, ...(await sample())});

        // DEF-42: select a row, ask for the full text and let that request hang. The pane has
        // to leave the loading state by itself, when the axios timeout fires.
        let fullText = null;
        if (fullTextFlow) {
            const headlines = page.locator('[role="listbox"][aria-label="Заголовки"]');
            const rows = await headlines.locator('[role="option"]').count();
            await headlines.locator('[role="option"]').first().click();
            await wait(1200);
            const activeRow = await page.evaluate(() => {
                const el = document.querySelector('[role="option"][aria-current="true"]');
                return el ? el.textContent.replace(/\s+/g, " ").trim().slice(0, 44) : null;
            });
            await page.keyboard.press("f");
            await wait(8000);
            const mid = await sample();
            timeline.push({phase: "fulltext+8s", ...mid});
            await wait(18000);
            const end = await sample();
            timeline.push({phase: "fulltext+26s", ...end});
            fullText = {
                rows,
                activeRow,
                loadingAt8s: mid.fullTextLoading,
                loadingAt26s: end.fullTextLoading,
                errorAt26s: end.fullTextError,
                paneAt26s: end.contentText ? end.contentText.slice(0, 90) : null,
                timeoutFired: Boolean(activeRow) && mid.fullTextLoading && !end.fullTextLoading,
            };
        }

        const heaps = timeline.map((s) => s.heapMB);
        const last = timeline[timeline.length - 1];
        results.push({
            scenario: name,
            verdict: {
                peakHeapMB: Math.max(...heaps),
                heapGrowthMB: Math.max(...heaps) - Math.min(...heaps),
                peakNodes: Math.max(...timeline.map((s) => s.nodes)),
                totalRequests: last.reqs,
                uncaughtRejections: last.uncaught,
                rejectStacks: last.rejects,
                consoleErrors: last.errCount,
                shellAlive: last.shell,
                errorView: last.errorView,
                // #root without children *after* the app has painted once is the real "app renders
                // nothing" signal, and the retry window is exactly where the page used to render
                // nothing at all. Samples before the first paint are ignored: in dev mode the
                // module graph is still loading there, which is not a dead tab.
                blankPage: (() => {
                    const painted = timeline.findIndex((s) => s.rootChildren > 0);
                    return painted >= 0 && timeline.slice(painted).some((s) => s.rootChildren === 0);
                })(),
                bodyText: last.bodyText,
                lastHtml: last.html,
                keys,
                fullText,
            },
            timeline,
        });
    }

    const out = {
        overall: {
            worstPeakHeapMB: Math.max(...results.flatMap((r) => r.timeline.map((s) => s.heapMB))),
            anyUncaught: results.some((r) => r.verdict.uncaughtRejections > 0),
            anyBlankPage: results.some((r) => r.verdict.blankPage),
            verdicts: results.map((r) => r.verdict),
        },
        results,
    };
    await page.close().catch(() => {}); // a leaked tab is harmless, the next run opens its own
    return out;
}
