/**
 * S13-5 (уточнение) + недостающие детали S13-4/S13-6.
 *
 *  1) Читалка: где именно стоит aria-modal у диалога «?» (Radix может ставить его
 *     не на [role=dialog]); живые регионы и меняет ли текст счётчик при выборе строки;
 *     есть ли aria-live у области контента.
 *  2) /settings: список вкладок ([role=tab]), таблица фидов, кнопка «Добавить rss-настройки»
 *     → диалог: aria-атрибуты, подписи полей, фокус при открытии, ловушка Tab, Esc без сохранения,
 *     фокус после Esc. Отменяем — данных не сохраняем.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13d-dialogs2.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString() };

    const ATTRS = (el) => {
        const o = {};
        for (const a of Array.from(el.attributes)) o[a.name] = String(a.value).slice(0, 40);
        return o;
    };

    let page = null;
    try {
        page = await context.newPage();
        await page.addInitScript(() => {
            try {
                localStorage.setItem("rss-language", "ru");
            } catch (e) {}
        });
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(
            () => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > 0,
            null,
            { timeout: 25000 }
        );
        await page.waitForTimeout(1000);

        // ── 1) aria-modal: где он на самом деле ──────────────────────────────
        await page.keyboard.press("Shift+Slash");
        await page.waitForTimeout(600);
        out.modalProbe = await page.evaluate(() => {
            const ATTRS = (el) => {
                const o = {};
                for (const a of Array.from(el.attributes)) o[a.name] = String(a.value).slice(0, 40);
                return o;
            };
            const d = document.querySelector('[role="dialog"]');
            if (!d) return { open: false };
            const chain = [];
            let el = d;
            for (let i = 0; i < 5 && el; i++) {
                chain.push({
                    tag: el.tagName.toLowerCase(),
                    cls: (el.className || "").toString().slice(0, 40),
                    role: el.getAttribute("role"),
                    modal: el.getAttribute("aria-modal"),
                    hidden: el.getAttribute("aria-hidden"),
                    labelledby: !!el.getAttribute("aria-labelledby"),
                    describedby: !!el.getAttribute("aria-describedby"),
                });
                el = el.parentElement;
            }
            return {
                open: true,
                chain: chain,
                anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
                inertSiblings: document.querySelectorAll('[aria-hidden="true"]').length,
                dialogAttrs: ATTRS(d),
            };
        });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);

        // ── 2) живые регионы + меняет ли счётчик текст при выборе строки ─────
        out.live = await page.evaluate(() => {
            const nodes = [...document.querySelectorAll('[aria-live],[role="status"],[role="alert"],[role="log"]')];
            return nodes.map((el) => ({
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute("role"),
                live: el.getAttribute("aria-live"),
                text: el.innerText.replace(/\s+/g, " ").trim().slice(0, 45),
            }));
        });
        const counterSel = '[aria-live="polite"] span, span[aria-live="polite"], [aria-live="polite"]';
        out.counterOnSelect = await page.evaluate((sel) => {
            const els = [...document.querySelectorAll(sel)];
            const span = els.find((e) => /показано|not read|прочитано/i.test(e.innerText));
            const before = span ? span.innerText.replace(/\s+/g, " ").trim() : null;
            const content = document.querySelector("main");
            const contentLive = content ? content.getAttribute("aria-live") || content.getAttribute("role") : null;
            const rows = document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]');
            if (rows[5]) rows[5].click();
            return { before: before, contentPaneAriaLive: contentLive, rowsCount: rows.length };
        }, counterSel);
        await page.waitForTimeout(900);
        out.counterOnSelect.after = await page.evaluate((sel) => {
            const els = [...document.querySelectorAll(sel)];
            const span = els.find((e) => /показано|прочитано/i.test(e.innerText));
            const act = document.querySelector('[role="option"][aria-selected="true"]');
            return {
                after: span ? span.innerText.replace(/\s+/g, " ").trim() : null,
                activeRow: act ? act.innerText.replace(/\s+/g, " ").trim().slice(0, 30) : null,
                activeDescendant: (() => {
                    const lb = document.querySelector('[role="listbox"][aria-label="Заголовки"]');
                    return lb ? lb.getAttribute("aria-activedescendant") || "none" : null;
                })(),
            };
        }, counterSel);

        // ── 3) /settings: вкладки и диалог добавления фида ───────────────────
        await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll("button").length > 5, null, { timeout: 25000 });
        await page.waitForTimeout(1500);
        out.settingsTabs = await page.evaluate(() => {
            const tabs = [...document.querySelectorAll('[role="tab"],nav button,a[href*="settings"]')].map((t) => ({
                role: t.getAttribute("role"),
                text: (t.getAttribute("aria-label") || t.innerText || "").replace(/\s+/g, " ").trim().slice(0, 26),
                selected: t.getAttribute("aria-selected") || t.getAttribute("aria-current"),
            }));
            const labelled = [...document.querySelectorAll("input,textarea,select,[role=combobox]")].map((i) => ({
                tag: i.tagName.toLowerCase(),
                id: i.id || null,
                aria: i.getAttribute("aria-label"),
                labelledby: i.getAttribute("aria-labelledby"),
                placeholder: i.placeholder || null,
                labelFor: i.id ? !!document.querySelector('label[for="' + i.id + '"]') : false,
                value: (i.value || "").toString().slice(0, 20),
            }));
            return {
                tabs: tabs,
                headings: [...document.querySelectorAll("h1,h2,h3,h4")].map((h) => h.tagName + ":" + h.innerText.trim().slice(0, 24)),
                inputsUnlabelled: labelled.filter((x) => !x.aria && !x.labelledby && !x.labelFor && !x.placeholder),
                inputsTotal: labelled.length,
            };
        });
        // перейти на вкладку с фидами, если активна не она
        const feedTabIdx = await page.evaluate(() => {
            const tabs = [...document.querySelectorAll('[role="tab"]')];
            const i = tabs.findIndex((t) => /фид|rss|групп/i.test(t.innerText));
            if (i >= 0 && tabs[i].getAttribute("aria-selected") !== "true") tabs[i].click();
            return i;
        });
        await page.waitForTimeout(1200);
        out.feedTabIdx = feedTabIdx;

        const addIdx = await page.evaluate(() => {
            const btns = [...document.querySelectorAll("button[aria-label]")];
            const cand = btns.filter((b) => /rss|добав/i.test(b.getAttribute("aria-label")));
            const i = cand.findIndex((b) => !/обнов|refresh|удал|delete/i.test(b.getAttribute("aria-label")));
            return {
                labels: cand.map((b) => b.getAttribute("aria-label")).slice(0, 6),
                idx: i >= 0 ? [...document.querySelectorAll("button")].indexOf(cand[i]) : -1,
            };
        });
        out.addBtn = addIdx;
        if (addIdx.idx >= 0) {
            await page.evaluate((i) => document.querySelectorAll("button")[i].click(), addIdx.idx);
            await page.waitForTimeout(800);
            out.dlg = await page.evaluate(() => {
                const d = document.querySelector('[role="dialog"]');
                if (!d) return { open: false };
                const byId = (id) => {
                    const el = id ? document.getElementById(id) : null;
                    return el ? el.innerText.replace(/\s+/g, " ").trim().slice(0, 40) : null;
                };
                const inputs = [...d.querySelectorAll("input,textarea")].map((i) => ({
                    placeholder: i.placeholder || null,
                    aria: i.getAttribute("aria-label"),
                    labelledby: i.getAttribute("aria-labelledby"),
                    labelFor: i.id ? !!d.querySelector('label[for="' + i.id + '"]') : false,
                    required: i.required,
                    value: (i.value || "").slice(0, 20),
                }));
                return {
                    open: true,
                    role: d.getAttribute("role"),
                    ariaModal: d.getAttribute("aria-modal"),
                    title: byId(d.getAttribute("aria-labelledby")),
                    description: byId(d.getAttribute("aria-describedby")),
                    focusTag: document.activeElement.tagName.toLowerCase(),
                    focusInDialog: !!document.activeElement.closest('[role="dialog"]'),
                    inputs: inputs,
                    allLabelled: inputs.every((i) => !!i.aria || !!i.labelledby || i.labelFor),
                    buttons: [...d.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").trim().slice(0, 20)),
                    anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
                    hiddenOutside: document.querySelectorAll('[aria-hidden="true"]').length,
                };
            });
            const conf = [];
            for (let i = 0; i < 12; i++) {
                await page.keyboard.press("Tab");
                conf.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
            }
            out.dlg.tabInside = conf.filter(Boolean).length + "/" + conf.length;
            await page.keyboard.press("Escape");
            await page.waitForTimeout(600);
            out.dlg.afterEscape = await page.evaluate(() => ({
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                focusTag: document.activeElement.tagName.toLowerCase(),
                focusLabel: (document.activeElement.getAttribute("aria-label") || "").slice(0, 24),
                feedsRowCount: document.querySelectorAll("tbody tr").length,
            }));
        }
    } catch (e) {
        out.fatal = String(e).slice(0, 600);
    } finally {
        if (page) {
            out.diag = await page
                .evaluate(() => ({
                    url: location.pathname,
                    dom: document.getElementsByTagName("*").length,
                    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
                    dialogs: document.querySelectorAll('[role="dialog"]').length,
                }))
                .catch(() => null);
            if (out.fatal) out.leftOpen = true;
            else await page.close().catch(() => {});
        }
        out.finishedAt = new Date().toISOString();
    }
    if (out.fatal) return out;
    return {
        fatal: null,
        timing: [out.startedAt, out.finishedAt],
        diag: out.diag,
        modalProbe: out.modalProbe,
        live: out.live,
        counterOnSelect: out.counterOnSelect,
        settingsTabs: out.settingsTabs,
        feedTabIdx: out.feedTabIdx,
        addBtn: out.addBtn,
        dlg: out.dlg,
    };
}