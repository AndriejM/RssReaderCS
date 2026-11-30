/**
 * S14-1 (полный цикл reload), S14-2 (инвентарь ключей localStorage), S14-6 (settings ↔ сервер).
 *
 * Мутации идут только по профилю QA-User-R (41) — он всё равно удаляется на финальной
 * очистке (§17.3 п.7). В конце харнес возвращает настройки к базовым.
 *
 * Run: node .e2e-fixtures/s14b-persistence.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

const BASE = {
    language: "ru", layout: "split", readTtlDays: 7, firstFeedDone: false,
    sound: false, soundFile: null, soundVolume: 50, showMessage: true,
    fontScales: { feeds: 100, headlines: 100, content: 100 },
    columnWidths: { feeds: 220, headlines: 420 },
    rowHeights: { headlines: 72, content: 320 },
};

const READ = () => {
    const root = document.querySelector("[data-layout]");
    const asides = [...document.querySelectorAll("[data-layout] aside")].map((a) => Math.round(a.getBoundingClientRect().width));
    const opt = document.querySelector('[role="option"][aria-selected="true"]') || document.querySelector('[role="option"]');
    const feedsList = document.querySelector('[role="listbox"][aria-label="Фиды"]');
    return {
        layout: root && root.getAttribute("data-layout"),
        asides,
        feedsFont: feedsList ? getComputedStyle(feedsList).fontSize : null,
        rowMinH: opt ? getComputedStyle(opt).minHeight : null,
        htmlClass: document.documentElement.className,
        lang: document.documentElement.lang,
        title: document.title,
        options: document.querySelectorAll('[role="option"]').length,
        selected: [...document.querySelectorAll('[role="option"][aria-selected="true"]')].map((o) => o.innerText.replace(/\s+/g, " ").slice(0, 34)),
        ls: {
            theme: localStorage.getItem("vite-ui-theme"),
            lang: localStorage.getItem("rss-language"),
            settings: (localStorage.getItem("rss-reader:settings") || "").slice(0, 120),
            selection: localStorage.getItem("rss-reader:selection:41"),
        },
    };
};

run("s14b-persistence", async ({ page, mock, diag, keep }) => {
    const out = { steps: {} };
    keep(out);
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    const settingsApi = async () => (await api("GET", "/user-config/41/settings")).body;
    const serverSettings = async () => { const b = await settingsApi(); return b && b.userConfigPayload ? b.userConfigPayload.settings : b; };

    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1200);

    // --- S14-2: инвентарь ключей ---
    out.s14_2 = await page.evaluate(() => {
        const keys = Object.keys(localStorage).sort();
        return {
            keys,
            detail: keys.map((k) => {
                const v = localStorage.getItem(k);
                let json = null;
                try { json = true; JSON.parse(v); } catch (e) { json = false; }
                return { k, json, len: v.length, val: v.length > 60 ? v.slice(0, 60) + "…" : v };
            }),
            perUser: keys.filter((k) => /^rss-reader:selection:/.test(k)),
            expectedOnly: keys.every((k) => /^rss-reader:selection:\d+$/.test(k) || k === "vite-ui-theme"),
        };
    });

    // --- S14-1: мутации через UI ---
    // 1) макет → «Три панели»
    await page.click('button[aria-label="Три панели"]');
    await page.waitForFunction(() => document.querySelector("[data-layout]").getAttribute("data-layout") === "three", null, { timeout: 8000 });
    out.steps.layoutClick = { requests: await page.evaluate(() => window.__h.reqs.slice(-3).map((r) => r.m + " " + r.p + " " + r.s)) };

    // 2) ресайз колонки фидов мышью (+80 px)
    const sep = await page.locator('[role="separator"]').first().boundingBox();
    if (sep) {
        await page.mouse.move(sep.x + sep.width / 2, sep.y + 120);
        await page.mouse.down();
        await page.mouse.move(sep.x + sep.width / 2 + 80, sep.y + 120, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(900);
    }
    out.steps.afterDrag = await page.evaluate(READ);

    // 3) выбор фида (2-я строка) и записи (3-я доступная строка)
    const feedOpts = page.locator('[role="listbox"][aria-label="Фиды"] [role="option"]');
    const feedCount = await feedOpts.count();
    out.steps.feedCount = feedCount;
    await feedOpts.nth(Math.min(2, feedCount - 1)).click();
    await page.waitForTimeout(900);
    const headOpts = page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]');
    const headCount = await headOpts.count();
    out.steps.headCountAfterFeed = headCount;
    if (headCount > 0) {
        await headOpts.nth(Math.min(3, headCount - 1)).click();
        await page.waitForTimeout(900);
    }
    out.steps.afterSelect = await page.evaluate(READ);

    // 4) тема через меню шапки → «Тёмная» (кнопка опознана по sr-only подписи)
    const themeBtn = page.locator("button:has(span.sr-only)").last();
    out.steps.themeBtn = { count: await themeBtn.count(), text: (await themeBtn.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 30) };
    await themeBtn.click();
    await page.waitForTimeout(400);
    const darkItem = page.locator('[role="menuitem"], [role="option"], [role="radio"]', { hasText: "Тёмная" }).first();
    out.steps.themeMenu = { itemFound: await darkItem.count() > 0 };
    if (out.steps.themeMenu.itemFound) {
        await darkItem.click();
        await page.waitForTimeout(600);
    }
    out.steps.afterTheme = await page.evaluate(READ);

    // 5) язык через меню «Настройки» — только локально (без сохранения на сервер)
    out.steps.langLocal = await page.evaluate(async () => {
        const mod = await import("/src/shared/i18n/i18n.ts");
        mod.setLanguage("pl");
        return { htmlLang: document.documentElement.lang, ls: localStorage.getItem("rss-language") };
    });

    // --- S14-1: reload и сверка ---
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1500);
    out.s14_1 = { afterReload: await page.evaluate(READ) };

    // новая вкладка той же origin (общий localStorage)
    const tab2 = await page.context().newPage();
    try {
        await tab2.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await tab2.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await tab2.waitForTimeout(1200);
        out.s14_1.newTab = await tab2.evaluate(READ);
    } finally {
        await tab2.close();
    }

    // --- S14-6: ручная правка через PUT + reload ---
    const PUT = { ...BASE, layout: "three", readTtlDays: 9, fontScales: { feeds: 125, headlines: 100, content: 100 }, columnWidths: { feeds: 277, headlines: 433 }, rowHeights: { headlines: 101, content: 333 }, language: "de" };
    const putRes = await api("PUT", "/user-config/41/settings", PUT);
    out.s14_6 = { put: putRes.status, serverAfter: await serverSettings() };
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1500);
    out.s14_6.afterReload = await page.evaluate(READ);
    // значения в форме настроек
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll("input[type=number]").length >= 5, null, { timeout: 20000 });
    await page.waitForTimeout(1200);
    out.s14_6.settingsForm = await page.evaluate(() => {
        const nums = [...document.querySelectorAll("input[type=number]")].map((i) => i.id + "=" + i.value);
        const combos = [...document.querySelectorAll('button[role="combobox"]')].map((b) => (b.getAttribute("aria-label") || "") + ":" + b.innerText.replace(/\s+/g, " ").slice(0, 24));
        return { nums, combos, lang: document.documentElement.lang };
    });

    // --- восстановление базовых значений ---
    await api("PUT", "/user-config/41/settings", BASE);
    out.restore = { server: await serverSettings() };
    await page.evaluate(() => { localStorage.setItem("vite-ui-theme", "light"); localStorage.setItem("rss-language", "ru"); });
    out.diag = await diag();
    return out;
});
