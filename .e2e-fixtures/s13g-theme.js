/**
 * S13-9: светлая/тёмная тема — контраст по WCAG (реальные пиксели).
 * Палитра приложения — oklch (Tailwind v4), поэтому цвета резолвятся через canvas:
 * fillStyle принимает любой CSS-цвет, пиксель обратно даёт sRGB → считается яркость
 * по формуле WCAG. Измеряются (а) токены темы парами «текст/фон», (б) живые листья
 * DOM: выбранная и не выбранная строка заголовков, строка фидов, шапка, счётчик,
 * поле поиска, панель контента — для каждого текстового узла берётся его color и
 * эффективный фон (подъём по родительным до первого непрозрачного).
 * Пороги: AA 4.5:1 (обычный текст), 3:1 (крупный: ≥24px или ≥18.66px bold).
 * Тема — штатным механизмом (localStorage + storage event), в конце восстанавливается.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13g-theme.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString() };
    let page = null;

    try {
        page = await context.newPage();
        await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 0, null, { timeout: 25000 });
        await page.waitForTimeout(1500);

        out.original = await page.evaluate(() => ({ themeLocalStorage: localStorage.getItem("vite-ui-theme"), htmlClass: document.documentElement.className }));

        // выбрать 2-ю строку заголовков штатным кликом (по индексу — классы не гадаем)
        out.selected = await page.evaluate(() => {
            const rows = [...document.querySelectorAll('[aria-label="Заголовки"] [role="option"]')];
            if (!rows.length) return { rows: 0 };
            rows[Math.min(1, rows.length - 1)].click();
            return { rows: rows.length };
        });
        await page.waitForTimeout(1000);
        out.selState = await page.evaluate(() => ({ selectedRows: document.querySelectorAll('[role="option"][aria-selected="true"]').length }));

        const probeTheme = () =>
            page.evaluate(() => {
                const cv = document.createElement("canvas");
                cv.width = cv.height = 1;
                const cx = cv.getContext("2d", { willReadFrequently: true });
                const parse = (s) => {
                    if (!s) return null;
                    cx.clearRect(0, 0, 1, 1);
                    cx.fillStyle = "#000000";
                    try {
                        cx.fillStyle = s;
                    } catch (e) {
                        return null;
                    }
                    cx.fillRect(0, 0, 1, 1);
                    const d = cx.getImageData(0, 0, 1, 1).data;
                    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
                };
                const lum = (c) => {
                    const f = (v) => {
                        v /= 255;
                        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
                    };
                    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
                };
                const over = (fg, bg) => (fg.a >= 1 ? fg : { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
                const ratio = (a, b) => {
                    const l1 = lum(a),
                        l2 = lum(b);
                    return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
                };

                const TOKENS = [
                    ["fg/bg", "--foreground", "--background", 1],
                    ["muted-fg/bg", "--muted-foreground", "--background", 1],
                    ["primary-fg/primary", "--primary-foreground", "--primary", 1],
                    ["card-fg/card", "--card-foreground", "--card", 1],
                    ["sidebar-fg/sidebar", "--sidebar-foreground", "--sidebar", 1],
                    ["muted-fg/sidebar", "--muted-foreground", "--sidebar", 1],
                    ["muted-fg/card", "--muted-foreground", "--card", 1],
                    ["accent-fg/accent", "--accent-foreground", "--accent", 1],
                    ["popover-fg/popover", "--popover-foreground", "--popover", 1],
                    ["border/bg", "--border", "--background", 0],
                    ["primary/bg", "--primary", "--background", 0],
                ];
                const tokens = [];
                for (const [name, fgVar, bgVar, isText] of TOKENS) {
                    const s = document.createElement("span");
                    s.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px";
                    s.style.color = "var(" + fgVar + ")";
                    s.style.backgroundColor = "var(" + bgVar + ")";
                    document.body.appendChild(s);
                    const cs = getComputedStyle(s);
                    const fg = parse(cs.color),
                        bg = parse(cs.backgroundColor);
                    s.remove();
                    if (!fg || !bg) {
                        tokens.push({ p: name, err: "unparsed" });
                        continue;
                    }
                    const bg2 = bg.a < 1 ? { r: 255, g: 255, b: 255, a: 1 } : bg;
                    const r = ratio(over(fg, bg2), bg2);
                    tokens.push({ p: name, r: r, ok: r >= (isText ? 4.5 : 3) });
                }

                const bgOf = (el) => {
                    let e = el;
                    while (e && e !== document.documentElement) {
                        const c = parse(getComputedStyle(e).backgroundColor);
                        if (c && c.a > 0.99) return c;
                        e = e.parentElement;
                    }
                    const b = parse(getComputedStyle(document.body).backgroundColor);
                    return b && b.a > 0.99 ? b : { r: 255, g: 255, b: 255, a: 1 };
                };
                const measure = (el) => {
                    const cs = getComputedStyle(el);
                    const bg = bgOf(el);
                    const emptyInput = el.tagName === "INPUT" && !(el.value || "");
                    const csF = emptyInput ? getComputedStyle(el, "::placeholder") : cs;
                    const fg = parse(csF.color);
                    if (!fg) return null;
                    const r = ratio(over(fg, bg), bg);
                    const fs = parseFloat(cs.fontSize) || 16;
                    const fw = parseInt(cs.fontWeight, 10) || 400;
                    const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
                    return { r: r, ok: r >= (large ? 3 : 4.5), fs: fs + "/" + fw, c: "rgb(" + Math.round(over(fg, bg).r) + "," + Math.round(over(fg, bg).g) + "," + Math.round(over(fg, bg).b) + ")" };
                };
                const tag = (el) => (el.tagName.toLowerCase() + "." + (el.className || "").toString().split(/\s+/).filter(Boolean).slice(0, 2).join(".")).slice(0, 34);
                const region = (name, root) => {
                    if (!root) return { p: name, err: "нет элемента" };
                    const leaves = root.tagName === "INPUT" ? [root] : [root, ...root.querySelectorAll("*")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && (n.nodeValue || "").trim())).slice(0, 14);
                    const items = [];
                    for (const el of leaves) {
                        const m = measure(el);
                        if (!m) continue;
                        items.push(Object.assign({ p: tag(el), t: (el.innerText || el.placeholder || "").replace(/\s+/g, " ").trim().slice(0, 18) }, m));
                    }
                    const fails = items.filter((i) => !i.ok);
                    const worst = items.length ? items.reduce((a, b) => (b.r < a.r ? b : a)) : null;
                    return { p: name, n: items.length, worst: worst ? worst.p + " " + worst.r + " (" + worst.fs + ") «" + worst.t + "»" : null, failCount: fails.length, fails: fails.slice(0, 4).map((f) => f.p + " " + f.r + " (" + f.fs + ") «" + f.t + "» " + f.c) };
                };
                const q = (s) => document.querySelector(s);
                const regions = [
                    region("поле поиска", q('input[type="search"], input[type="text"], input')),
                    region("шапка", (q('[aria-label="Переключить тему"]') || q('button[aria-haspopup]'))?.parentElement),
                    region("список фидов", q('[aria-label="Фиды"]')),
                    region("заголовки: выбранная", q('[aria-label="Заголовки"] [role="option"][aria-selected="true"]') || q('[role="option"][aria-selected="true"]')),
                    region("заголовки: обычная", [...document.querySelectorAll('[aria-label="Заголовки"] [role="option"]')].find((r) => r.getAttribute("aria-selected") !== "true")),
                    region("счётчик", q('span[aria-live="polite"]')),
                    region("панель контента", q("main")),
                ];
                return {
                    htmlClass: document.documentElement.className,
                    bodyBg: getComputedStyle(document.body).backgroundColor,
                    tokens: tokens,
                    regions: regions,
                    dom: document.getElementsByTagName("*").length,
                    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
                };
            });

        const setTheme = (t) =>
            page.evaluate((theme) => {
                localStorage.setItem("vite-ui-theme", theme);
                window.dispatchEvent(new StorageEvent("storage", { key: "vite-ui-theme", newValue: theme, storageArea: localStorage }));
                return null;
            }, t);

        out.themes = {};
        for (const t of ["light", "dark"]) {
            await setTheme(t);
            await page.waitForTimeout(700);
            out.themes[t] = await probeTheme();
            await page.screenshot({ path: ".e2e-fixtures/shots/theme-" + t + "-s13.png" }).catch(() => {});
        }

        const orig = out.original && out.original.themeLocalStorage;
        if (orig) {
            await setTheme(orig);
            await page.waitForTimeout(500);
        }
        out.afterRestore = await page.evaluate(() => ({ themeLocalStorage: localStorage.getItem("vite-ui-theme"), htmlClass: document.documentElement.className }));
    } catch (e) {
        out.fatal = String(e).slice(0, 500);
    } finally {
        if (page) {
            if (out.fatal) out.leftOpen = true;
            else await page.close().catch(() => {});
        }
        out.finishedAt = new Date().toISOString();
    }

    const brief = (t) =>
        t && {
            htmlClass: t.htmlClass,
            bodyBg: t.bodyBg,
            dom: t.dom,
            heapMB: t.heapMB,
            tokenFail: (t.tokens || []).filter((x) => x.ok === false).map((x) => x.p + " " + x.r),
            tokenMin: Math.min(...(t.tokens || []).filter((x) => typeof x.r === "number").map((x) => x.r)),
            regionFails: (t.regions || []).flatMap((r) => (r.fails || []).map((f) => r.p + ": " + f)),
            regionErr: (t.regions || []).filter((r) => r.err).map((r) => r.p),
            regionWorst: (t.regions || []).map((r) => r.p + " → " + (r.err || (r.n + " текств, худш. " + (r.worst || "-")))),
        };
    return {
        fatal: out.fatal || null,
        timing: [out.startedAt, out.finishedAt],
        original: out.original,
        selected: out.selected,
        selState: out.selState,
        afterRestore: out.afterRestore,
        light: brief(out.themes && out.themes.light),
        dark: brief(out.themes && out.themes.dark),
    };
}
