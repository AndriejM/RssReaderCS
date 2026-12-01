/**
 * DEF-54 (P2, S13-8) — почему §16.8 увидел «подписи макета не переводятся».
 *
 * def54-live-subscription.js показал: переключатель макета ПЕРЕВОДИТСЯ живьём —
 * язык сменили во второй вкладке, в уже смонтированной читалке aria-label стали
 * польскими через 2 мс, без перезагрузки (navigation.type = 0). Значит вывод
 * «LayoutSwitcher не подписан на subscribeI18n» неверен, и надо объяснить, откуда
 * он взялся в §16.8.
 *
 * Разница между прогонами — только способ применить язык:
 *   §16.8  — `await import("/src/shared/i18n/i18n.ts")` из страницы и setLanguage()
 *            из полученного модуля (s13c-i18n.js:35, 83);
 *   сегодня — штатный путь приложения (комбобокс + «Сохранить» → PUT → storage).
 *
 * Гипотеза: динамический import отдаёт ВТОРОЙ экземпляр модуля. У него свой
 * currentLanguage и свой Set слушателей, поэтому setLanguage() в нём двигает
 * document.documentElement.lang и localStorage, но НЕ будит подписчиков приложения.
 * Тогда в §16.8 не переводился весь интерфейс, а заметить это было нечем: счётчики
 * textUniq/keyLeak на это не смотрели, а latin-детектор Cyrillic не ловит (§16.8,
 * сноска про DEF-54). Проверяем двумя способами на одной и той же странице:
 *   (b) синтетическое StorageEvent — попадает в слушателя i18n.ts:1339 приложения;
 *   (a) setLanguage() из динамического import() — путь прогона §16.8.
 * Если (b) перекрашивает подписи, а (a) нет — экземпляр действительно другой.
 *
 * Правила §14.7: без page.route/CDP Fetch, моки только патчем XHR (addInitScript +
 * sessionStorage.__mock); своя вкладка с закрытием в finally; компактный результат.
 * Язык приложения не меняется на сервере: обе пробы откатываются в ru на месте.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

const SWITCH = "button[aria-label][aria-pressed]";
const CYR = /[а-яё]/i;

run("def54-cause", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "en");
    await mock({ logOnly: true });
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelector('[role="listbox"] [role="option"]') !== null,
            null, { timeout: 20000 });
    } catch {}

    const read = () => page.evaluate((sel) => ({
        htmlLang: document.documentElement.lang,
        stored: localStorage.getItem("rss-language"),
        buttons: [...document.querySelectorAll(sel)].map((b) => b.getAttribute("aria-label")),
    }), SWITCH);

    res.before = await read();

    // ---------- (b) путь приложения: событие storage, как между вкладками ----------
    await page.evaluate(() => {
        localStorage.setItem("rss-language", "de");
        window.dispatchEvent(new StorageEvent("storage", { key: "rss-language", newValue: "de" }));
    });
    await page.waitForTimeout(700);
    res.b_storageEvent = await read();

    // откат в ru тем же способом
    await page.evaluate(() => {
        localStorage.setItem("rss-language", "ru");
        window.dispatchEvent(new StorageEvent("storage", { key: "rss-language", newValue: "ru" }));
    });
    await page.waitForTimeout(700);
    res.b_backToRu = await read();

    // ---------- (a) путь прогона §16.8: динамический import модуля ----------
    res.a_import = await page.evaluate(async () => {
        const m = await import("/src/shared/i18n/i18n.ts");
        const own = m.getLanguage();
        m.setLanguage("de");
        return {
            moduleLanguageAfterSet: m.getLanguage(),
            htmlLang: document.documentElement.lang,
            stored: localStorage.getItem("rss-language"),
        };
    });
    await page.waitForTimeout(700);
    res.a_afterImportSetLanguage = await read();

    // Тот же setLanguage, но из модуля, который приложение уже загрузило: если
    // экземпляры разные, второй вызов ничего не изменит, а событие storage — изменит.
    await page.evaluate(() => {
        window.dispatchEvent(new StorageEvent("storage", { key: "rss-language", newValue: "de" }));
    });
    await page.waitForTimeout(700);
    res.c_storageAfterImport = await read();

    // ---------- откат в ru (язык профиля на стенде ru) ----------
    await page.evaluate(() => {
        localStorage.setItem("rss-language", "ru");
        window.dispatchEvent(new StorageEvent("storage", { key: "rss-language", newValue: "ru" }));
    });
    await page.waitForTimeout(700);
    res.restored = await read();
    res.snap = await snap("end");
    res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    return res;
});
