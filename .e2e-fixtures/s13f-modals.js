/**
 * S13-5 (модалки настроек): «Добавить группу» и «Изменить конфигурацию приложения».
 * Для каждой: aria-атрибуты (role/aria-modal/labelledby/describedby), заголовок и его уровень,
 * подписи полей внутри, фокус при открытии, ловушка Tab (14 шагов) и Shift+Tab,
 * закрытие Esc и фокус после закрытия, количество строк до/после (проверка «не сохранили»).
 * Ничего не создаём и не меняем: только Esc / «Отмена».
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13f-modals.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString(), dialogs: {} };
    const S = (x) => (x || "").replace(/\s+/g, " ").trim().slice(0, 40);

    let page = null;
    try {
        page = await context.newPage();
        await page.addInitScript(() => {
            try {
                localStorage.setItem("rss-language", "ru");
            } catch (e) {}
        });
        await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll("button").length > 5, null, { timeout: 25000 });
        await page.waitForTimeout(1800);

        const btnIdx = (re) =>
            page.evaluate((src) => {
                const rx = new RegExp(src, "i");
                const bs = [...document.querySelectorAll("button")];
                return bs.findIndex((b) => rx.test((b.getAttribute("aria-label") || "") + " " + b.innerText));
            }, re.source);

        const probeOpen = () =>
            page.evaluate(() => {
                const S = (x) => (x || "").replace(/\s+/g, " ").trim().slice(0, 40);
                const d = document.querySelector('[role="dialog"]');
                if (!d) return { open: false };
                const byId = (id) => {
                    const el = id ? document.getElementById(id) : null;
                    return el ? { tag: el.tagName.toLowerCase(), text: S(el.innerText) } : null;
                };
                const title = byId(d.getAttribute("aria-labelledby"));
                const desc = byId(d.getAttribute("aria-describedby"));
                const inputs = [...d.querySelectorAll("input,textarea,select")].map((i) => ({
                    type: i.type || i.tagName.toLowerCase(),
                    ph: i.placeholder || null,
                    aria: i.getAttribute("aria-label"),
                    labelledby: i.getAttribute("aria-labelledby"),
                    labelFor: i.id ? !!d.querySelector('label[for="' + i.id + '"]') : false,
                    required: i.required,
                }));
                const headings = [...d.querySelectorAll("h1,h2,h3,h4,[role=heading]")].map((h) => (h.tagName || "?") + ":" + S(h.innerText));
                return {
                    open: true,
                    role: d.getAttribute("role"),
                    ariaModal: d.getAttribute("aria-modal"),
                    tabIndex: d.getAttribute("tabindex"),
                    title: title,
                    description: desc,
                    headingsInDialog: headings,
                    focusTag: document.activeElement.tagName.toLowerCase(),
                    focusIsContent: document.activeElement === d,
                    focusIn: !!document.activeElement.closest('[role="dialog"]'),
                    inputs: inputs,
                    allLabelled: inputs.every((i) => !!i.aria || !!i.labelledby || i.labelFor || i.ph),
                    buttons: [...d.querySelectorAll("button")].map((b) => S((b.getAttribute("aria-label") || b.innerText) || "")),
                    anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
                    hiddenOutside: document.querySelectorAll('[aria-hidden="true"]').length,
                    rowsBefore: document.querySelectorAll("tbody tr").length,
                };
            });

        const trap = async () => {
            const fwd = [];
            for (let i = 0; i < 14; i++) {
                await page.keyboard.press("Tab");
                fwd.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
            }
            const back = [];
            for (let i = 0; i < 14; i++) {
                await page.keyboard.press("Shift+Tab");
                back.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
            }
            return { fwdIn: fwd.filter(Boolean).length + "/" + fwd.length, backIn: back.filter(Boolean).length + "/" + back.length };
        };

        const afterClose = () =>
            page.evaluate(() => ({
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                focusTag: document.activeElement.tagName.toLowerCase(),
                focusLabel: (document.activeElement.getAttribute("aria-label") || document.activeElement.innerText || "").replace(/\s+/g, " ").trim().slice(0, 30),
                rowsAfter: document.querySelectorAll("tbody tr").length,
            }));

        // ── модалка 1: «Добавить группу» ─────────────────────────────────────
        const g = await btnIdx(/добавить группу/i);
        out.groupBtnIdx = g;
        if (g >= 0) {
            await page.evaluate((i) => document.querySelectorAll("button")[i].click(), g);
            await page.waitForTimeout(800);
            out.dialogs.addGroup = await probeOpen();
            Object.assign(out.dialogs.addGroup, await trap());
            await page.keyboard.press("Escape");
            await page.waitForTimeout(600);
            out.dialogs.addGroup.afterEscape = await afterClose();
        }

        // ── модалка 2: «Изменить конфигурацию приложения» ────────────────────
        const c = await btnIdx(/конфигурацию приложения/i);
        out.cfgBtnIdx = c;
        if (c >= 0) {
            await page.evaluate((i) => document.querySelectorAll("button")[i].click(), c);
            await page.waitForTimeout(800);
            out.dialogs.appConfig = await probeOpen();
            Object.assign(out.dialogs.appConfig, await trap());
            // закрыть «Отмена» (если есть), иначе Esc
            const cancel = await page.evaluate(() => {
                const d = document.querySelector('[role="dialog"]');
                if (!d) return -1;
                const bs = [...d.querySelectorAll("button")];
                return bs.findIndex((b) => /отмен|cancel/i.test((b.getAttribute("aria-label") || "") + " " + b.innerText));
            });
            out.dialogs.appConfig.cancelIdx = cancel;
            if (cancel >= 0) {
                await page.evaluate((i) => {
                    const d = document.querySelector('[role="dialog"]');
                    d.querySelectorAll("button")[i].click();
                }, cancel);
            } else {
                await page.keyboard.press("Escape");
            }
            await page.waitForTimeout(700);
            out.dialogs.appConfig.afterClose = await afterClose();
        }

        out.diag = await page.evaluate(() => ({
            dom: document.getElementsByTagName("*").length,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
            dialogsLeft: document.querySelectorAll('[role="dialog"]').length,
        }));
    } catch (e) {
        out.fatal = String(e).slice(0, 500);
    } finally {
        if (page) {
            if (out.fatal) out.leftOpen = true;
            else await page.close().catch(() => {});
        }
        out.finishedAt = new Date().toISOString();
    }
    const b = (d) =>
        d && {
            open: d.open,
            role: d.role,
            ariaModal: d.ariaModal,
            title: d.title,
            description: d.description,
            headings: d.headingsInDialog,
            focus: d.focusTag + (d.focusIsContent ? "(=content)" : "") + " inDialog=" + d.focusIn,
            inputs: d.inputs,
            allLabelled: d.allLabelled,
            buttons: d.buttons,
            anyAriaModal: d.anyAriaModal,
            hiddenOutside: d.hiddenOutside,
            rows: [d.rowsBefore, d.afterEscape ? d.afterEscape.rowsAfter : d.afterClose ? d.afterClose.rowsAfter : null],
            trap: d.fwdIn + " fwd, " + d.backIn + " back",
            closedBy: d.afterEscape ? "Escape → " + JSON.stringify(d.afterEscape) : "Cancel → " + JSON.stringify(d.afterClose),
        };
    return {
        fatal: out.fatal || null,
        timing: [out.startedAt, out.finishedAt],
        diag: out.diag,
        idx: { group: out.groupBtnIdx, cfg: out.cfgBtnIdx },
        addGroup: b(out.dialogs.addGroup),
        appConfig: b(out.dialogs.appConfig),
    };
}
