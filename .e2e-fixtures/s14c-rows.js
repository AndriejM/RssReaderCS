/**
 * S14-1 (дополнение): персистентность выбора записи, высот строк, масштаба шрифта.
 * Отличие от s14b: выбор делается по фиду с записями, а чтение высот — из колонки
 * заголовков (в s14b `[aria-selected]` попал ряд фидов, у него min-height нет).
 *
 * Run: node .e2e-fixtures/s14c-rows.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

const BASE = {
    language: "ru", layout: "three", readTtlDays: 7, firstFeedDone: false,
    sound: false, soundFile: null, soundVolume: 50, showMessage: true,
    fontScales: { feeds: 100, headlines: 100, content: 100 },
    columnWidths: { feeds: 220, headlines: 420 },
    rowHeights: { headlines: 72, content: 320 },
};

const READ = () => {
    const heads = document.querySelector('[role="listbox"][aria-label="Заголовки"]');
    const feeds = document.querySelector('[role="listbox"][aria-label="Фиды"]');
    const opt = heads && heads.querySelector('[role="option"]');
    const sel = heads && heads.querySelector('[role="option"][aria-selected="true"]');
    const main = document.querySelector("main");
    return {
        layout: document.querySelector("[data-layout]").getAttribute("data-layout"),
        feedsW: feeds ? Math.round(feeds.getBoundingClientRect().width) : null,
        headsW: heads ? Math.round(heads.getBoundingClientRect().width) : null,
        feedsFont: feeds ? getComputedStyle(feeds).fontSize : null,
        headsFont: heads ? getComputedStyle(heads).fontSize : null,
        mainFont: main ? getComputedStyle(main).fontSize : null,
        rowMinH: opt ? getComputedStyle(opt).minHeight : null,
        headOptions: heads ? heads.querySelectorAll('[role="option"]').length : 0,
        selectedHead: sel ? sel.innerText.replace(/\s+/g, " ").slice(0, 40) : null,
        selectionKey: localStorage.getItem("rss-reader:selection:41"),
        contentMinH: main ? getComputedStyle(main).minHeight : null,
    };
};

run("s14c-rows", async ({ page, mock, diag, keep }) => {
    const out = {};
    keep(out);
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    const server = async () => { const b = (await api("GET", "/user-config/41/settings")).body; return b && b.userConfigPayload ? b.userConfigPayload.settings : b; };

    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1200);

    // колонка фидов есть только в three/outlook — при split переключаемся
    if (!(await page.locator('[role="listbox"][aria-label="Фиды"]').count())) {
        await page.click('button[aria-label="Три панели"]');
        await page.waitForFunction(() => document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]').length > 1, null, { timeout: 10000 });
        await page.waitForTimeout(800);
    }

    // фид с записями: «E2E Huge» (40 записей), если есть; иначе «Все фиды»
    const feedIdx = await page.evaluate(() => {
        const opts = [...document.querySelectorAll('[role="listbox"][aria-label="Фиды"] [role="option"]')];
        const i = opts.findIndex((o) => /E2E Huge/.test(o.innerText));
        return i >= 0 ? i : 0;
    });
    await page.locator('[role="listbox"][aria-label="Фиды"] [role="option"]').nth(feedIdx).click();
    await page.waitForTimeout(1000);
    out.feed = { idx: feedIdx, ...(await page.evaluate(READ)) };

    // выбор 3-й записи
    const n = await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').count();
    await page.locator('[role="listbox"][aria-label="Заголовки"] [role="option"]').nth(Math.min(3, n - 1)).click();
    await page.waitForTimeout(1000);
    out.afterSelect = await page.evaluate(READ);

    // высоты/шрифты — через сервер (UI-форма проверена в S7)
    const PUT = { ...BASE, rowHeights: { headlines: 111, content: 333 }, fontScales: { feeds: 125, headlines: 150, content: 175 }, columnWidths: { feeds: 250, headlines: 400 } };
    out.put = (await api("PUT", "/user-config/41/settings", PUT)).status;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1500);
    out.s14_1 = { afterReload: await page.evaluate(READ), server: await server() };

    const tab2 = await page.context().newPage();
    try {
        await tab2.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await tab2.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await tab2.waitForTimeout(1200);
        out.s14_1.newTab = await tab2.evaluate(READ);
    } finally { await tab2.close(); }

    out.restore = (await api("PUT", "/user-config/41/settings", { ...BASE, layout: "split" })).status;
    out.diag = await diag();
    return out;
});
