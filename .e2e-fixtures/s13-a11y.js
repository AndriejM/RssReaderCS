/**
 * S13-1…S13-3 — клавиатура и ARIA-дерево читалки.
 *
 *  S13-1: обход Tab'ом от <body> (30 шагов): порядок, «ловушки», видимость индикатора.
 *  S13-2: listbox/option/separator — role, aria-label, aria-selected, tabindex.
 *  S13-3: переключатели макета — aria-pressed только у активной, читаемые aria-label.
 *
 * Только чтение: данные не меняются.
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13-a11y.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString() };

    const INIT = () => {
        try {
            localStorage.setItem("rss-language", "ru");
        } catch (e) {}
    };

    let page = null;
    try {
        page = await context.newPage();
        await page.addInitScript(INIT);
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(
            () => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > 0,
            null,
            { timeout: 25000 }
        );
        await page.waitForTimeout(1500);

        // ── инвентаризация интерактивных элементов ────────────────────────────
        out.inventory = await page.evaluate(() => {
            const brief = (el) => ({
                tag: el.tagName.toLowerCase(),
                aria: el.getAttribute("aria-label"),
                text: (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 40),
                pressed: el.getAttribute("aria-pressed"),
                expanded: el.getAttribute("aria-expanded"),
                role: el.getAttribute("role"),
                labelledby: el.getAttribute("aria-labelledby"),
            });
            return {
                buttons: [...document.querySelectorAll("button")].map(brief).slice(0, 40),
                inputs: [...document.querySelectorAll("input,textarea")].map((i) => ({
                    tag: i.tagName.toLowerCase(),
                    type: i.type,
                    aria: i.getAttribute("aria-label"),
                    placeholder: i.placeholder,
                    id: i.id,
                })),
                landmarks: [...document.querySelectorAll("header,main,aside,nav,[role=\"navigation\"],[role=\"main\"]")].map(
                    (el) => ({ tag: el.tagName.toLowerCase(), role: el.getAttribute("role"), aria: el.getAttribute("aria-label") })
                ),
                h1: [...document.querySelectorAll("h1,h2,h3")].map((h) => h.innerText.trim().slice(0, 40)),
                htmlLang: document.documentElement.getAttribute("lang"),
                activeBefore: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
            };
        });

        // ── S13-1: обход Tab ────────────────────────────────────────────────
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        const stops = [];
        for (let i = 0; i < 30; i++) {
            await page.keyboard.press("Tab");
            const s = await page.evaluate(() => {
                const el = document.activeElement;
                if (!el || el === document.body) return { tag: "body", inReader: false };
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return {
                    tag: el.tagName.toLowerCase(),
                    type: el.type || null,
                    role: el.getAttribute("role"),
                    aria: el.getAttribute("aria-label"),
                    text: (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 30),
                    inReader: !!el.closest('[data-testid="reader-root"]'),
                    inHeader: !!el.closest("header"),
                    visible: r.width > 0 && r.height > 0,
                    tabIndexAttr: el.getAttribute("tabindex"),
                    focusVisible: el.matches(":focus-visible"),
                    indicator: {
                        outlineStyle: cs.outlineStyle,
                        outlineWidth: cs.outlineWidth,
                        outlineColor: cs.outlineColor,
                        boxShadow: cs.boxShadow === "none" ? "none" : cs.boxShadow.slice(0, 60),
                    },
                };
            });
            stops.push(Object.assign({ step: i + 1 }, s));
        }
        // «ловушка» = один и тот же элемент дольше подряд или выход за пределы документа
        const sig = stops.map((s) => s.tag + "|" + (s.aria || s.text || ""));
        out.tabWalk = {
            stops: stops.slice(0, 14),
            reachesReader: stops.some((s) => s.inReader),
            reachesHeader: stops.some((s) => s.inHeader),
            reachesContentButtons: sig.some((x) => /main button|Закрыть|Полный текст/i.test(x)),
            loopOfOne: sig.slice(0, 12).every((x) => x === sig[0]),
            duplicates: sig.length - new Set(sig).size,
            focusVisibleStops: stops.filter((s) => s.focusVisible).length,
            noIndicatorStops: stops.filter((s) => s.indicator && s.indicator.outlineStyle === "none" && s.indicator.boxShadow === "none").length,
            indicatorSamples: stops.filter((s) => s.indicator).slice(0, 4).map((s) => s.indicator),
            order: sig.slice(0, 20),
        };

        // ── S13-2: ARIA-дерево ──────────────────────────────────────────────
        out.aria = await page.evaluate(() => {
            const listboxes = [...document.querySelectorAll('[role="listbox"]')].map((lb) => ({
                label: lb.getAttribute("aria-label"),
                labelledby: lb.getAttribute("aria-labelledby"),
                activeDescendant: lb.getAttribute("aria-activedescendant"),
                options: lb.querySelectorAll('[role="option"]').length,
                selected: [...lb.querySelectorAll('[role="option"]')].filter((o) => o.getAttribute("aria-selected") === "true").length,
                optionsWithTabIndex: [...lb.querySelectorAll('[role="option"]')].filter((o) => o.getAttribute("tabindex") !== null).length,
                optionTags: [...new Set([...lb.querySelectorAll('[role="option"]')].map((o) => o.tagName.toLowerCase()))],
                optionIds: [...lb.querySelectorAll('[role="option"]')].slice(0, 2).map((o) => o.id || "(без id)"),
                multiselectable: lb.getAttribute("aria-multiselectable"),
            }));
            const separators = [...document.querySelectorAll('[role="separator"]')].map((s) => {
                const cs = getComputedStyle(s);
                const r = s.getBoundingClientRect();
                return {
                    orientation: s.getAttribute("aria-orientation"),
                    label: s.getAttribute("aria-label"),
                    labelledby: s.getAttribute("aria-labelledby"),
                    tabindex: s.getAttribute("tabindex"),
                    valuenow: s.getAttribute("aria-valuenow"),
                    valuemin: s.getAttribute("aria-valuemin"),
                    valuemax: s.getAttribute("aria-valuemax"),
                    focusable: s.tabIndex >= 0 && s.getAttribute("tabindex") !== null,
                    size: Math.round(r.width) + "x" + Math.round(r.height),
                    cursor: cs.cursor,
                };
            });
            const active = [...document.querySelectorAll('[aria-selected="true"],[aria-current]')].map((el) => ({
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute("role"),
                selected: el.getAttribute("aria-selected"),
                current: el.getAttribute("aria-current"),
                text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 30),
            }));
            return {
                listboxes,
                separators,
                activeNodes: active,
                liveRegions: [...document.querySelectorAll('[aria-live],[role="status"],[role="alert"],[role="log"]')].map((el) => ({
                    role: el.getAttribute("role"),
                    live: el.getAttribute("aria-live"),
                    label: el.getAttribute("aria-label"),
                    tag: el.tagName.toLowerCase(),
                })),
                imagesWithoutAlt: [...document.images].filter((i) => !i.hasAttribute("alt")).length,
                imagesTotal: document.images.length,
            };
        });

        // ── S13-3: переключатели макета ─────────────────────────────────────
        out.layoutSwitcher = await page.evaluate(() => {
            const btns = [...document.querySelectorAll('button[aria-pressed]')];
            return {
                count: btns.length,
                items: btns.map((b) => ({
                    label: b.getAttribute("aria-label"),
                    pressed: b.getAttribute("aria-pressed"),
                    text: (b.innerText || "").trim().slice(0, 20),
                    hasTitle: !!b.getAttribute("title"),
                })),
                pressedCount: btns.filter((b) => b.getAttribute("aria-pressed") === "true").length,
                layoutAttr: document.querySelector('[data-testid="reader-root"]').getAttribute("data-layout"),
            };
        });
        out.layoutBefore = await page.evaluate(() => localStorage.getItem("rss-reader:settings.layout"));
        out.headerStructure = await page.evaluate(() => ({
            headerTag: document.querySelector("header") ? "header" : null,
            unnamed: [...document.querySelectorAll("a,button")]
                .filter((el) => !(el.innerText || "").trim() && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby"))
                .map((el) => ({
                    tag: el.tagName.toLowerCase(),
                    href: el.getAttribute("href"),
                    svg: !!el.querySelector("svg"),
                    inHeader: !!el.closest("header"),
                })),
            links: [...document.querySelectorAll("a")].map((a) => ({
                href: a.getAttribute("href"),
                text: (a.innerText || "").trim().slice(0, 20),
                aria: a.getAttribute("aria-label"),
            })),
            navish: document.querySelectorAll("[role=navigation],nav").length,
        }));
        const labels = out.layoutSwitcher.items.map((x) => x.label);
        const layoutClicks = [];
        for (let i = 0; i < labels.length; i++) {
            const b = page.locator(`button[aria-pressed]`).nth(i);
            await b.evaluate((el) => el.click());
            await page.waitForTimeout(600);
            layoutClicks.push(
                Object.assign({ clicked: labels[i] }, await page.evaluate(() => ({
                    layout: document.querySelector('[data-testid="reader-root"]').getAttribute("data-layout"),
                    pressed: [...document.querySelectorAll('button[aria-pressed="true"]')].map((x) => x.getAttribute("aria-label")),
                    listboxes: [...document.querySelectorAll('[role="listbox"]')].map((l) => l.getAttribute("aria-label")),
                    headlines: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
                    separators: [...document.querySelectorAll('[role="separator"]')].map((s) => s.getAttribute("aria-orientation")),
                    storage: localStorage.getItem("rss-reader:settings.layout"),
                })))
            );
        }
        out.layoutSwitcher.clicks = layoutClicks;

        // вернуть макет, который был в localStorage до прогона
        out.layoutRestore = await page.evaluate((prev) => {
            if (prev) localStorage.setItem("rss-reader:settings.layout", prev);
            return localStorage.getItem("rss-reader:settings.layout");
        }, out.layoutBefore);
    } catch (e) {
        out.fatal = String(e).slice(0, 600);
    } finally {
        try {
            if (typeof require === "function") {
                require("fs").writeFileSync("D:/work/RssReader/.e2e-fixtures/out-s13-a11y.json", JSON.stringify(out, null, 1));
                out.dumped = true;
            }
        } catch (e) {
            out.dumpError = String(e).slice(0, 160);
        }
        if (page && !out.fatal) await page.close().catch(() => {});
        else if (page) out.leftOpen = true;
        out.finishedAt = new Date().toISOString();
    }
    const brief = {
        startedAt: out.startedAt,
        finishedAt: out.finishedAt,
        fatal: out.fatal,
        htmlLang: out.inventory && out.inventory.htmlLang,
        landmarks: out.inventory && out.inventory.landmarks,
        headings: out.inventory && out.inventory.h1,
        inputs: out.inventory && out.inventory.inputs,
        headerStructure: out.headerStructure,
        tabWalkSummary: out.tabWalk && {
            reachesReader: out.tabWalk.reachesReader,
            reachesHeader: out.tabWalk.reachesHeader,
            reachesContentButtons: out.tabWalk.reachesContentButtons,
            loopOfOne: out.tabWalk.loopOfOne,
            duplicates: out.tabWalk.duplicates,
            focusVisibleStops: out.tabWalk.focusVisibleStops,
            noIndicatorStops: out.tabWalk.noIndicatorStops,
            order: out.tabWalk.order,
        },
        tabWalkFirstStops: out.tabWalk && out.tabWalk.stops.slice(0, 3),
        aria: out.aria,
        layoutBefore: out.layoutBefore,
        layoutSwitcher: out.layoutSwitcher && {
            count: out.layoutSwitcher.count,
            pressedCount: out.layoutSwitcher.pressedCount,
            layoutAttr: out.layoutSwitcher.layoutAttr,
            items: out.layoutSwitcher.items,
            clicks: out.layoutSwitcher.clicks,
        },
        layoutRestore: out.layoutRestore,
    };
    return brief;
}
