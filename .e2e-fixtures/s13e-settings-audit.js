/**
 * Аудит /settings для S13-5: реальная структура страницы, доступные имена
 * контролов (кнопки/combobox/input/ссылки), и диалог добавления rss-конфигурации
 * (открыть → ловушка Tab → Esc, ничего не сохраняем).
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13e-settings-audit.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString() };
    const S = (x) => (x || "").replace(/\s+/g, " ").trim().slice(0, 34);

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

        const dump = () => {
            const S = (x) => (x || "").replace(/\s+/g, " ").trim().slice(0, 34);
            return {
            buttons: [...document.querySelectorAll("button")].slice(0, 40).map((b, i) => ({
                i: i,
                label: b.getAttribute("aria-label"),
                text: S(b.innerText),
                role: b.getAttribute("role"),
                popup: b.getAttribute("aria-haspopup"),
                pressed: b.getAttribute("aria-pressed"),
                expanded: b.getAttribute("aria-expanded"),
            })),
            combos: [...document.querySelectorAll('[role="combobox"]')].map((c) => ({
                tag: c.tagName.toLowerCase(),
                label: c.getAttribute("aria-label"),
                labelledby: c.getAttribute("aria-labelledby"),
                text: S(c.innerText),
                name: S(c.innerText || c.getAttribute("aria-label") || ""),
            })),
            inputs: [...document.querySelectorAll("input,textarea")].map((i) => ({
                type: i.type,
                id: i.id || null,
                ph: i.placeholder || null,
                aria: i.getAttribute("aria-label"),
                labelledby: i.getAttribute("aria-labelledby"),
                labelFor: i.id ? !!document.querySelector('label[for="' + i.id + '"]') : false,
                value: S(i.value),
            })),
            headings: [...document.querySelectorAll("h1,h2,h3,h4,h5")].map((h) => h.tagName + ":" + S(h.innerText)),
            landmarks: [...document.querySelectorAll("header,nav,main,aside,footer,[role=main],[role=navigation],[role=banner]")]
                .map((e) => e.tagName.toLowerCase() + (e.getAttribute("role") ? "[" + e.getAttribute("role") + "]" : ""))
                .slice(0, 12),
            links: [...document.querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href"), text: S(a.innerText), label: a.getAttribute("aria-label") })),
            tables: [...document.querySelectorAll("table")].map((t) => ({
                head: [...t.querySelectorAll("th")].map((h) => S(h.innerText)).join("|").slice(0, 90),
                rows: t.querySelectorAll("tbody tr").length,
                caption: !!t.querySelector("caption"),
            })),
            selects: document.querySelectorAll("select").length,
            };
        };

        out.page1 = await page.evaluate(dump);

        // найти переключатель на раздел с фидами (если это не ссылка/кнопка с текстом «фиды/группы»)
        const swIdx = await page.evaluate(() => {
            const bs = [...document.querySelectorAll("button")];
            const i = bs.findIndex((b) => /фид|групп|rss|канал/i.test((b.getAttribute("aria-label") || "") + " " + b.innerText));
            return i;
        });
        out.feedSwitchIdx = swIdx;
        if (swIdx >= 0) {
            await page.evaluate((i) => document.querySelectorAll("button")[i].click(), swIdx);
            await page.waitForTimeout(1500);
            out.page2 = await page.evaluate(dump);
        }

        // кнопка добавления rss-конфигурации: aria-label из group.addRss
        const cur = out.page2 || out.page1;
        const add = cur.buttons.find((b) => /rss/i.test((b.label || "") + " " + (b.text || "")) && !/обнов|refresh/i.test(b.label + b.text));
        out.addCandidate = add || null;
        if (add) {
            await page.evaluate((i) => document.querySelectorAll("button")[i].click(), add.i);
            await page.waitForTimeout(900);
            out.dialog = await page.evaluate(() => {
                const d = document.querySelector('[role="dialog"]');
                if (!d) return { open: false };
                const byId = (id) => {
                    const el = id ? document.getElementById(id) : null;
                    return el ? el.innerText.replace(/\s+/g, " ").trim().slice(0, 40) : null;
                };
                const inputs = [...d.querySelectorAll("input,textarea")].map((i) => ({
                    ph: i.placeholder || null,
                    aria: i.getAttribute("aria-label"),
                    labelledby: i.getAttribute("aria-labelledby"),
                    labelFor: i.id ? !!d.querySelector('label[for="' + i.id + '"]') : false,
                    required: i.required,
                }));
                return {
                    open: true,
                    role: d.getAttribute("role"),
                    ariaModal: d.getAttribute("aria-modal"),
                    title: byId(d.getAttribute("aria-labelledby")),
                    description: byId(d.getAttribute("aria-describedby")),
                    focusTag: document.activeElement.tagName.toLowerCase(),
                    focusIn: !!document.activeElement.closest('[role="dialog"]'),
                    inputs: inputs,
                    allLabelled: inputs.every((i) => !!i.aria || !!i.labelledby || i.labelFor),
                    buttons: [...d.querySelectorAll("button")].map((b) => S((b.getAttribute("aria-label") || b.innerText) || "")),
                    anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
                    hiddenOutside: document.querySelectorAll('[aria-hidden="true"]').length,
                };
            });
            const conf = [];
            for (let i = 0; i < 14; i++) {
                await page.keyboard.press("Tab");
                conf.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
            }
            out.dialog.tabInside = conf.filter(Boolean).length + "/" + conf.length;
            // нажатие «Отмена» (не сохраняем)
            const cancelIdx = await page.evaluate(() => {
                const d = document.querySelector('[role="dialog"]');
                if (!d) return -1;
                const bs = [...d.querySelectorAll("button")];
                const i = bs.findIndex((b) => /отмен|cancel/i.test((b.getAttribute("aria-label") || "") + " " + b.innerText));
                return i;
            });
            out.dialog.cancelIdx = cancelIdx;
            if (cancelIdx >= 0) {
                await page.evaluate((i) => {
                    const d = document.querySelector('[role="dialog"]');
                    d.querySelectorAll("button")[i].click();
                }, cancelIdx);
            } else {
                await page.keyboard.press("Escape");
            }
            await page.waitForTimeout(700);
            out.dialog.afterClose = await page.evaluate(() => ({
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                focusTag: document.activeElement.tagName.toLowerCase(),
                focusLabel: (document.activeElement.getAttribute("aria-label") || "").slice(0, 30),
                rows: document.querySelectorAll("tbody tr").length,
            }));
        }

        out.diag = await page.evaluate(() => ({
            dom: document.getElementsByTagName("*").length,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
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
    // компактное резюме (полный dump не проходит в лимит MCP)
    const brief = (p) =>
        p && {
            buttons: p.buttons.map((b) => b.i + ":" + (b.label || b.text || "∅") + (b.role ? "/" + b.role : "") + (b.popup ? "/popup" : "") + (b.expanded ? "/exp" : "")).slice(0, 24),
            combos: p.combos.map((c) => c.tag + " label=" + (c.label || "∅") + " text=" + c.text),
            inputs: p.inputs.map((i) => i.type + " ph=" + (i.ph || "∅") + " label=" + (i.aria || "∅") + " labelFor=" + i.labelFor),
            headings: p.headings,
            landmarks: p.landmarks,
            links: p.links,
            tables: p.tables,
        };
    return {
        fatal: out.fatal || null,
        timing: [out.startedAt, out.finishedAt],
        diag: out.diag,
        page1: brief(out.page1),
        feedSwitchIdx: out.feedSwitchIdx,
        page2: out.page2 ? brief(out.page2) : null,
        addCandidate: out.addCandidate,
        dialog: out.dialog,
    };
}
