/**
 * DEF-56 (P2, S13-9): контраст палитры Tailwind v4 ниже норм WCAG.
 *
 * Замер только читает. Палитра — oklch, поэтому цвета резолвятся через canvas
 * (fillStyle → getImageData → sRGB), как в s13g-theme.js: разбор computed style
 * для oklch даёт `unparsed`.
 *
 * Снимаются два слоя:
 *  1) токены парами «цвет/фон» с порогом 3:1 (нетекстовые границы — WCAG 1.4.11)
 *     и 4.5:1 (текстовые);
 *  2) живые текстовые узлы: meta и буква аватара в ВЫБРАННОЙ строке заголовков,
 *     обычная строка, строка фидов, счётчик, placeholder поиска, панель контента.
 *     Для текста порог AA: 4.5:1 (обычный) / 3:1 (крупный ≥24px или ≥18.66px bold).
 *
 * Тема переключается штатным механизмом (localStorage['vite-ui-theme'] +
 * StorageEvent, как в theme-provider.tsx) и восстанавливается в конце.
 * Профиль и настройки не мутируются.
 *
 * Run: cd .e2e-fixtures; node def56-contrast.js [метка-суффикс-файла]
 */
const fs = require("fs");
const path = require("path");
const { run, installPatch, APP } = require("./harness");

// Путь от каталога харнеса, а не от cwd: иначе `cd .e2e-fixtures; node …` пишет
// снимки в .e2e-fixtures/.e2e-fixtures/shots, а .catch() это молча проглатывает.
const SHOTS = path.join(__dirname, "shots");
fs.mkdirSync(SHOTS, { recursive: true });

const PROBE = () => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const parse = (s) => {
        if (!s) return null;
        cx.clearRect(0, 0, 1, 1);
        cx.fillStyle = "#000";
        cx.fillStyle = s;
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
    const over = (fg, bg) =>
        fg.a >= 1 ? fg : { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
    const ratio = (a, b) => {
        const l1 = lum(a), l2 = lum(b);
        return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
    };

    // Пары токенов: [имя, fg-переменная, bg-переменная, минимальный порог].
    // 3 — нетекстовая граница (1.4.11), 4.5 — текст обычного размера (1.4.3).
    const TOKENS = [
        ["border/bg", "--border", "--background", 3],
        ["border/sidebar", "--border", "--sidebar", 3],
        ["sidebar-border/sidebar", "--sidebar-border", "--sidebar", 3],
        ["input/bg", "--input", "--background", 3],
        ["ring/bg", "--ring", "--background", 3],
        ["fg/bg", "--foreground", "--background", 4.5],
        ["muted-fg/bg", "--muted-foreground", "--background", 4.5],
        ["muted-fg/muted", "--muted-foreground", "--muted", 4.5],
        ["muted-fg/accent", "--muted-foreground", "--accent", 4.5],
        ["accent-fg/accent", "--accent-foreground", "--accent", 4.5],
        ["primary-fg/primary", "--primary-foreground", "--primary", 4.5],
        ["card-fg/card", "--card-foreground", "--card", 4.5],
        ["popover-fg/popover", "--popover-foreground", "--popover", 4.5],
        ["sidebar-fg/sidebar", "--sidebar-foreground", "--sidebar", 4.5],
    ];
    const tokens = TOKENS.map(([name, fgVar, bgVar, min]) => {
        const s = document.createElement("span");
        s.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px";
        s.style.color = "var(" + fgVar + ")";
        s.style.backgroundColor = "var(" + bgVar + ")";
        document.body.appendChild(s);
        const cs = getComputedStyle(s);
        const fg = parse(cs.color), bg = parse(cs.backgroundColor);
        s.remove();
        if (!fg || !bg) return { p: name, err: "unparsed" };
        const r = ratio(over(fg, bg), bg);
        return { p: name, r, min, ok: r >= min };
    });

    const bgOf = (el) => {
        for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
            const c = parse(getComputedStyle(e).backgroundColor);
            if (c && c.a > 0.99) return c;
        }
        const b = parse(getComputedStyle(document.body).backgroundColor);
        return b && b.a > 0.99 ? b : { r: 255, g: 255, b: 255, a: 1 };
    };
    const measure = (el, label) => {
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
        const min = large ? 3 : 4.5;
        return { p: label, r, min, ok: r >= min, fs: fs + "/" + fw, bgL: bg.r + "," + bg.g + "," + bg.b };
    };
    const one = (label, sel, root) => {
        const el = root ? root.querySelector(sel) : document.querySelector(sel);
        if (!el) return { p: label, err: "нет элемента" };
        const m = measure(el, label);
        return m || { p: label, err: "unparsed" };
    };
    const leavesOf = (root) =>
        root ? [root, ...root.querySelectorAll("*")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && (n.nodeValue || "").trim())) : [];
    const region = (name, root) => {
        if (!root) return { p: name, err: "нет элемента" };
        const items = leavesOf(root)
            .slice(0, 12)
            .map((el) => measure(el, el.tagName.toLowerCase() + "." + (el.className || "").toString().split(/\s+/).filter(Boolean).slice(0, 2).join(".")))
            .filter(Boolean);
        const fails = items.filter((i) => !i.ok);
        const worst = items.length ? items.reduce((a, b) => (b.r < a.r ? b : a)) : null;
        return { p: name, n: items.length, min: worst ? worst.r : null, failCount: fails.length, fails: fails.slice(0, 3).map((f) => f.p + " " + f.r + " (" + f.fs + ")") };
    };
    const q = (s) => document.querySelector(s);
    // Буквенный аватар (FeedIcon без favicon) есть в DOM только там, где фавикон
    // не загрузился, поэтому ищем по всему документу, а не в выбранной строке.
    const avatar = q('[role="option"][aria-selected="true"] span.h-4.w-4') || q("span.h-4.w-4");
    const letterAvatars = document.querySelectorAll("span.h-4.w-4").length;
    const selRow = q('[aria-label="Заголовки"] [role="option"][aria-selected="true"]') || q('[role="option"][aria-selected="true"]');
    const normRow = [...document.querySelectorAll('[aria-label="Заголовки"] [role="option"]')].find((r) => r.getAttribute("aria-selected") !== "true");

    return {
        htmlClass: document.documentElement.className,
        letterAvatars,
        tokens,
        live: [
            one("meta выбранной строки", "span.mt-1.block", selRow),
            avatar ? measure(avatar, "аватар 9px (буква)") : { p: "аватар 9px (буква)", err: "буквенных аватаров в DOM нет (все фиды с favicon); та же пара — muted-fg/muted" },
            one("заголовок выбранной строки", "span.min-w-0 > span:first-child", selRow),
            one("счётчик", 'span[aria-live="polite"]'),
            one("placeholder поиска", "input"),
        ],
        regions: [
            region("выбранная строка", selRow),
            region("обычная строка", normRow),
            region("строка фидов", q('[aria-label="Фиды"] [role="option"]')),
            region("панель контента", q("main")),
        ],
        dom: document.getElementsByTagName("*").length,
        heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    };
};

run(process.argv[2] ? "def56-contrast-" + process.argv[2] : "def56-contrast", async ({ page, mock, diag }) => {
    await mock({ logOnly: true });
    await page.addInitScript(installPatch);
    await page.goto(APP + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 0, null, { timeout: 25000 });
    await page.waitForTimeout(1500);

    const original = await page.evaluate(() => ({ theme: localStorage.getItem("vite-ui-theme"), htmlClass: document.documentElement.className }));

    // Выбираем 2-ю строку заголовков штатным кликом — на ней и живут meta и аватар.
    const selected = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('[aria-label="Заголовки"] [role="option"]')];
        if (!rows.length) return { rows: 0 };
        rows[Math.min(1, rows.length - 1)].click();
        return { rows: rows.length };
    });
    await page.waitForTimeout(1000);
    const selState = await page.evaluate(() => ({
        selectedRows: document.querySelectorAll('[role="option"][aria-selected="true"]').length,
        hasMeta: !!document.querySelector('[role="option"][aria-selected="true"] span.mt-1.block'),
        hasAvatar: !!document.querySelector('[role="option"][aria-selected="true"] span.h-4.w-4'),
    }));

    const setTheme = (t) =>
        page.evaluate((theme) => {
            localStorage.setItem("vite-ui-theme", theme);
            window.dispatchEvent(new StorageEvent("storage", { key: "vite-ui-theme", newValue: theme, storageArea: localStorage }));
            return null;
        }, t);

    const themes = {};
    for (const t of ["light", "dark"]) {
        await setTheme(t);
        await page.waitForTimeout(700);
        themes[t] = await page.evaluate(PROBE);
        await page.screenshot({ path: path.join(SHOTS, "def56-" + t + (process.argv[2] ? "-" + process.argv[2] : "") + ".png") });
    }

    if (original.theme) {
        await setTheme(original.theme);
        await page.waitForTimeout(500);
    }
    const afterRestore = await page.evaluate(() => ({ theme: localStorage.getItem("vite-ui-theme"), htmlClass: document.documentElement.className }));

    const brief = (t) =>
        t && {
            htmlClass: t.htmlClass,
            dom: t.dom,
            heapMB: t.heapMB,
            letterAvatars: t.letterAvatars,
            tokenFail: (t.tokens || []).filter((x) => x.ok === false).map((x) => x.p + " " + x.r + "/" + x.min),
            tokenErr: (t.tokens || []).filter((x) => x.err).map((x) => x.p),
            tokens: (t.tokens || []).map((x) => (x.err ? x.p + " ERR" : x.p + " " + x.r)),
            liveFail: (t.live || []).filter((x) => x.ok === false).map((x) => x.p + " " + x.r + "/" + x.min + " (" + x.fs + ")"),
            liveErr: (t.live || []).filter((x) => x.err).map((x) => x.p + " " + x.err),
            live: (t.live || []).map((x) => (x.err ? x.p + " ERR" : x.p + " " + x.r)),
            regionFail: (t.regions || []).flatMap((r) => (r.fails || []).map((f) => r.p + ": " + f)),
            regionErr: (t.regions || []).filter((r) => r.err).map((r) => r.p),
            regionMin: (t.regions || []).map((r) => r.p + " → " + (r.err || r.n + " текств, худш. " + r.min)),
        };

    const fails = (t) => (t ? (t.tokens || []).filter((x) => x.ok === false).length + (t.live || []).filter((x) => x.ok === false).length + (t.regions || []).reduce((a, r) => a + (r.failCount || 0), 0) : null);

    return {
        original,
        selected,
        selState,
        afterRestore,
        failCount: { light: fails(themes.light), dark: fails(themes.dark) },
        light: brief(themes.light),
        dark: brief(themes.dark),
        diag: await diag(),
    };
});
