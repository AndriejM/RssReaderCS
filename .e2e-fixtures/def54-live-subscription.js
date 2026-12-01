/**
 * DEF-54 (P2, S13-8) — живая подписка переключателя макета на смену языка.
 *
 * В §16.8 записано: «подписи кнопок макета остаются русскими во всех языках»,
 * а в §20.1 — «компонент не подписан на смену языка». Исходник этому противоречит:
 * LayoutSwitcher берёт t() из useI18n(), а тот сидит на useSyncExternalStore(
 * subscribeI18n) с коммита 49af1fe от 24.11 — за пять дней до замера.
 *
 * Прошлый прогон (§16.8) менял язык через setLanguage() из модуля i18n, а проверял
 * подписи после перехода по страницам. Первый замер сегодня (def49-54-i18n-a11y)
 * менял язык на /settings, где переключателя вообще нет (в AppHeader он обёрнут в
 * {isReader && ...}), и читал подписи только после навигации на /rss-list — то есть
 * после remount. Оба прогона не трогали единственный спорный случай: язык сменился,
 * а переключатель УЖЕ СМОНТИРОВАН и перемонтироваться не должен.
 *
 * Здесь именно он: вкладка A держит открытым /rss-list, вкладка B в том же контексте
 * меняет язык штатным UI-путём (комбобокс + «Сохранить» → PUT). Смена приходит в A
 * событием `storage` (i18n.ts:1339). Если подписка живая — aria-label поменяются в A
 * БЕЗ перезагрузки и без навигации. Разделяем два сигнала:
 *   htmlLang в A меняется, а aria-label нет  → DEF-54 подтверждён;
 *   меняются и то и другое                   → DEF-54 не воспроизводится.
 *
 * Правила §14.7: никаких page.route/CDP Fetch; моки только патчем XHR через
 * addInitScript + sessionStorage.__mock; вкладки свои, закрываются в finally;
 * результат компактный + diag. Харнес меняет язык профиля → снимает настройки до
 * прогона и возвращает их в конце. Язык на стенде ru с бэкенда, проверки двуязычные.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const USER = 1;
const SAVE_BTN = /^(Write|Сохранить|Зберегти|Zapisz|Speichern|Enregistrer|Guardar)$/;
const SAVED_TOAST = /Settings saved|Настройки сохранены|Налаштування збережено|Ustawienia zapisane|Einstellungen gespeichert|Ajustes guardados|Paramètres enregistrés/i;
const SWITCH = "button[aria-label][aria-pressed]";

const labelsOf = (page) => page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].map((n) => ({
        label: n.getAttribute("aria-label"),
        pressed: n.getAttribute("aria-pressed"),
    }));
}, SWITCH);

const stateOf = async (page) => ({
    htmlLang: await page.evaluate(() => document.documentElement.lang),
    stored: await page.evaluate(() => localStorage.getItem("rss-language")),
    buttons: await labelsOf(page),
});

/** Смена языка в вкладке settings штатным UI-путём: комбобокс + «Сохранить». */
async function setLanguageViaUi(page, code) {
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3,
            null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(700);
    const combo = page.locator('button[role="combobox"]').filter({ hasText: /^(RU|EN|UK|PL|DE|FR|ES)$/ }).first();
    if (!(await combo.count())) return { ok: false, why: "no combobox" };
    const from = (await combo.innerText()).trim();
    if (from === code) return { ok: true, from, to: code, noop: true };
    await combo.click();
    await page.waitForTimeout(400);
    const opt = page.locator('[role="option"]').filter({ hasText: new RegExp("^" + code.toUpperCase() + "$") }).first();
    if (!(await opt.count())) {
        await page.keyboard.press("Escape");
        return { ok: false, why: "no option " + code, from };
    }
    await opt.click();
    await page.waitForTimeout(400);
    const save = page.locator("button").filter({ hasText: SAVE_BTN }).first();
    if (!(await save.count())) {
        await page.keyboard.press("Escape");
        return { ok: false, why: "no save button", from };
    }
    await save.click();
    let toast = false;
    try {
        await page.waitForFunction(([s]) => new RegExp(s, "i").test(document.body.innerText),
            [SAVED_TOAST.source], { timeout: 8000 });
        toast = true;
    } catch {}
    await page.waitForTimeout(600);
    return { ok: true, from, to: code, toast };
}

run("def54-live-subscription", async ({ context, mock, snap, keep }) => {
    const res = {};
    keep(res);

    const before = await api("GET", `/user-config/${USER}/settings`);
    res.settingsBefore = { status: before.status, language: before.body && before.body.language };

    // Вкладка A — читалка, переключатель макета смонтирован и перемонтироваться не будет.
    const reader = await context.newPage();
    let settings = null;
    try {
        reader.setDefaultTimeout(20000);
        await reader.addInitScript(installPatch);
        await reader.addInitScript(initEnv, "en");
        await reader.addInitScript((s) => { try { sessionStorage.setItem("__mock", s); } catch (e) {} }, JSON.stringify({ logOnly: true }));
        await reader.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        try {
            await reader.waitForFunction(() => document.querySelector('[role="listbox"] [role="option"]') !== null,
                null, { timeout: 20000 });
        } catch {}

        res.readerBefore = await stateOf(reader);
        res.readerMounted = await reader.evaluate((sel) => document.querySelectorAll(sel).length, SWITCH);

        // Вкладка B — настройки, тот же origin: запись rss-language придёт в A событием storage.
        settings = await context.newPage();
        settings.setDefaultTimeout(20000);
        await settings.addInitScript(installPatch);
        await settings.addInitScript((s) => { try { sessionStorage.setItem("__mock", s); } catch (e) {} }, JSON.stringify({ logOnly: true }));

        res.change = await setLanguageViaUi(settings, "pl");

        // Ключевой замер: ждём, пока подписи в A поменяются САМИ, без reload и без навигации.
        const t0 = Date.now();
        let switched = false;
        try {
            await reader.waitForFunction((sel) => {
                const btns = [...document.querySelectorAll(sel)];
                return btns.length === 3 && btns.every((b) => !/[а-яё]/i.test(b.getAttribute("aria-label") || ""));
            }, SWITCH, { timeout: 10000 });
            switched = true;
        } catch {}
        res.switchWaitMs = Date.now() - t0;
        res.readerAfter = await stateOf(reader);
        // navigation.type 0 = обычный переход, 1 = перезагрузка. Должно остаться 0:
        // иначе «живая подписка» свелась бы к перезагрузке, а не к перерисовке.
        res.readerNavigationType = await reader.evaluate(() => performance.navigation.type);
        res.d54Snap = await snapFrom(reader, "after");

        // Тот же вопрос к другому подписчику i18n — заголовку шапки (nav.reader).
        res.headerLabels = await reader.evaluate(() =>
            [...document.querySelectorAll("header button[aria-label], a button[aria-label]")]
                .map((b) => b.getAttribute("aria-label")).slice(0, 8));

        // Возврат ru — тем же UI-путём, уже в польском интерфейсе.
        res.restoreChange = await setLanguageViaUi(settings, "ru");
        let back = false;
        try {
            await reader.waitForFunction((sel) => {
                const btns = [...document.querySelectorAll(sel)];
                return btns.length === 3 && btns.some((b) => /[а-яё]/.test(b.getAttribute("aria-label") || ""));
            }, SWITCH, { timeout: 10000 });
            back = true;
        } catch {}
        res.readerRestored = await stateOf(reader);
        res.ruBackInReader = back;

        res.errs = await reader.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
        res.uncaughtShown = await reader.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
    } finally {
        if (settings) { try { await settings.close(); } catch {} }
        try { await reader.close(); } catch {}
    }

    const after = await api("GET", `/user-config/${USER}/settings`);
    res.settingsAfter = { status: after.status, language: after.body && after.body.language };
    return res;
});

async function snapFrom(page, at) {
    const d = await page.evaluate(() => ({
        url: location.pathname,
        dom: document.getElementsByTagName("*").length,
        reqs: window.__h ? window.__h.reqs.length : -1,
        uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
    }));
    d.at = at;
    return d;
}
