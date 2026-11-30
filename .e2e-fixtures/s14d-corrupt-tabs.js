/**
 * S14-4 (повреждённый JSON в ключах) и S14-5 (параллельные вкладки, storage/BroadcastChannel).
 *
 * S14-4: каждый сценарий — запись битого значения в localStorage + reload, снимок состояния.
 * S14-5: две вкладки одной origin; проверяется синхронизация темы (storage-событие),
 *        синхронизация настроек (BroadcastChannel), реакция на битый payload в storage-событии
 *        и отсутствие цикла перезагрузок (счётчик документов на вкладку).
 *
 * Run: node .e2e-fixtures/s14d-corrupt-tabs.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

const STATE = () => ({
    rootChildren: document.getElementById("root") ? document.getElementById("root").children.length : -1,
    options: document.querySelectorAll('[role="option"]').length,
    layout: document.querySelector("[data-layout]") ? document.querySelector("[data-layout]").getAttribute("data-layout") : null,
    htmlClass: document.documentElement.className,
    lang: document.documentElement.lang,
    errorText: (document.body.innerText.match(/Unexpected Application Error|Cannot read|TypeError/) || [null])[0],
    selection: localStorage.getItem("rss-reader:selection:41"),
    theme: localStorage.getItem("vite-ui-theme"),
    loads: +(sessionStorage.getItem("__loads") || 0),
    uncaught: window.__h ? window.__h.uncaught : -1,
    errs: window.__h ? window.__h.errs.slice(-3) : [],
});

const COUNT_LOADS = () => { try { sessionStorage.setItem("__loads", String(+(sessionStorage.getItem("__loads") || 0) + 1)); } catch (e) {} };

run("s14d-corrupt-tabs", async ({ page, context, mock, diag, keep }) => {
    const out = { s14_4: {}, s14_5: {} };
    keep(out);
    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1200);
    out.s14_4.baseline = await page.evaluate(STATE);

    const SCENARIOS = {
        settingsBrokenJson: { "rss-reader:settings": "{" },
        selectionBrokenJson: { "rss-reader:selection:41": "{bad" },
        selectionWrongTypes: { "rss-reader:selection:41": '{"feed":123,"rssId":"42"}' },
        themeGarbage: { "vite-ui-theme": "garbage" },
        langGarbage: { "rss-language": "xx" },
        settingsWrongTypes: { "rss-reader:settings": '{"layout":123,"columnWidths":"x","fontScales":null,"rowHeights":7}' },
        allAtOnce: { "rss-reader:settings": "{", "rss-reader:selection:41": "[", "vite-ui-theme": "", "rss-language": "99" },
    };
    for (const [name, patch] of Object.entries(SCENARIOS)) {
        await page.evaluate((p) => { for (const k in p) localStorage.setItem(k, p[k]); }, patch);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(2500);
        out.s14_4[name] = await page.evaluate(STATE);
    }

    // восстановление
    await page.evaluate(() => {
        ["rss-reader:settings", "rss-reader:selection:41"].forEach((k) => localStorage.removeItem(k));
        localStorage.setItem("vite-ui-theme", "light");
        localStorage.setItem("rss-language", "ru");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
    await page.waitForTimeout(1500);
    out.s14_4.restored = await page.evaluate(STATE);

    // --- S14-5: вторая вкладка ---
    const tabB = await context.newPage();
    try {
        await tabB.addInitScript(installPatch);
        await tabB.addInitScript(COUNT_LOADS);
        await page.addInitScript(COUNT_LOADS);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await tabB.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await tabB.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(1500);

        out.s14_5.start = { A: await page.evaluate(STATE), B: await tabB.evaluate(STATE) };

        // 1) тема: пишет B → storage-событие в A (без перезагрузки)
        await tabB.evaluate(() => localStorage.setItem("vite-ui-theme", "dark"));
        await page.waitForTimeout(900);
        out.s14_5.themeSync = {
            Aclass: await page.evaluate(() => document.documentElement.className),
            Bclass: await tabB.evaluate(() => document.documentElement.className),
            Aloads: await page.evaluate(() => +sessionStorage.getItem("__loads")),
        };

        // 2) настройки: правка макета в A (PUT + BroadcastChannel) → должна отразиться в B
        await page.click('button[aria-label="Outlook"]');
        await page.waitForTimeout(1500);
        out.s14_5.settingsSync = {
            A: await page.evaluate(() => document.querySelector("[data-layout]").getAttribute("data-layout")),
            B: await tabB.evaluate(() => document.querySelector("[data-layout]").getAttribute("data-layout")),
            Blocs: await tabB.evaluate(() => +sessionStorage.getItem("__loads")),
        };

        // 3) битый payload в storage-событии (пишет B, читает A)
        await tabB.evaluate(() => localStorage.setItem("rss-reader:settings", "{oops"));
        await page.waitForTimeout(900);
        out.s14_5.corruptBroadcast = {
            A: await page.evaluate(STATE),
            Blocs: await tabB.evaluate(() => +sessionStorage.getItem("__loads")),
        };

        // 4) валидный payload из B → A применяет без перезагрузки
        await tabB.evaluate(() => localStorage.setItem("rss-reader:settings", JSON.stringify({ language: "ru", layout: "three", readTtlDays: 7, firstFeedDone: false, sound: false, soundFile: null, soundVolume: 50, showMessage: true, fontScales: { feeds: 100, headlines: 100, content: 100 }, columnWidths: { feeds: 220, headlines: 420 }, rowHeights: { headlines: 72, content: 320 } })));
        await page.waitForTimeout(1200);
        out.s14_5.validBroadcast = {
            A: await page.evaluate(() => document.querySelector("[data-layout]").getAttribute("data-layout")),
            Aloads: await page.evaluate(() => +sessionStorage.getItem("__loads")),
        };

        // 5) смена «текущего» пользователя (глобальная) из A: B не перезагружается
        await api("GET", "/app-config/set-current-user/1");
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(1500);
        out.s14_5.userSwitch = {
            Auser: await page.evaluate(() => (document.querySelector('button[role="combobox"]') || {}).innerText),
            Buser: await tabB.evaluate(() => (document.querySelector('button[role="combobox"]') || {}).innerText),
            Blocs: await tabB.evaluate(() => +sessionStorage.getItem("__loads")),
            Aloads: await page.evaluate(() => +sessionStorage.getItem("__loads")),
        };
        await api("GET", "/app-config/set-current-user/41");
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(1500);
        out.s14_5.userSwitch.back = await page.evaluate(() => (document.querySelector('button[role="combobox"]') || {}).innerText);

        // 6) обе вкладки открыты 30 с — счётчик перезагрузок не должен расти
        const before = { A: await page.evaluate(() => +sessionStorage.getItem("__loads")), B: await tabB.evaluate(() => +sessionStorage.getItem("__loads")) };
        await page.waitForTimeout(30000);
        out.s14_5.idle30s = { before, after: { A: await page.evaluate(() => +sessionStorage.getItem("__loads")), B: await tabB.evaluate(() => +sessionStorage.getItem("__loads")) } };

        out.diag = await diag();
    } finally {
        await tabB.evaluate(() => { localStorage.setItem("vite-ui-theme", "light"); localStorage.setItem("rss-language", "ru"); }).catch(() => {});
        await tabB.close();
    }
    return out;
});
