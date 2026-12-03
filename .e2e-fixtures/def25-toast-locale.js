/**
 * Замер DEF-25 (P3, S7-2): тост об успехе выходит на ПРЕДЫДУЩЕЙ локали.
 *
 * Шаги из карточки дефекта: Настройки → сменить язык RU → UK → «Сохранить».
 * Ожидалось: тост «Налаштування збережено.»; фактически «Настройки сохранены.»
 * при уже украинском UI.
 *
 * Меряем в один момент времени три вещи, чтобы вывод был неоспорим:
 *   1) текст тоста (sonner, [data-sonner-toast]);
 *   2) язык приложения — documentElement.lang и localStorage rss-language;
 *   3) язык живого UI — заголовок карточки настроек (settings.user.title).
 * Если (2) и (3) уже uk, а (1) по-русски — дефект подтверждён.
 *
 * Прогон B меряет тост об ОШИБКЕ сохранения: язык при этом не меняется, так что
 * он обязан остаться на текущем — правка не должна это сломать. Конфиг моков
 * меняется на лету: патч читает sessionStorage.__mock на КАЖДЫЙ запрос (harness.js,
 * cfg()), перезагрузка страницы не нужна.
 *
 * Правила §14.7: моки патчем XHR (addInitScript + sessionStorage.__mock), никаких
 * page.route; своя вкладка с закрытием в finally; компактный результат + diag.
 * Харнес меняет язык профиля → снимает настройки (GET /user-config/1/settings) и
 * возвращает их в конце через тот же UI-путь.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const USER = 1;
const SAVE_BTN = /^(Write|Сохранить|Зберегти|Zapisz|Speichern|Enregistrer|Guardar)$/;

const TOAST_TEXT = () => [...document.querySelectorAll("[data-sonner-toast]")]
    .map((n) => (n.innerText || "").trim().replace(/\s+/g, " ").slice(0, 80));

const UI_STATE = () => ({
    htmlLang: document.documentElement.lang,
    stored: localStorage.getItem("rss-language"),
    cardTitle: (document.querySelector("[data-slot='card-title']") || {}).innerText || null,
});

// Конфиг моков ставится ПОСЛЕ goto: addInitScript перелистывается на каждой навигации
// и на следующем goto затирает sessionStorage.__mock обратно (в первом прогоне B
// из-за этого PUT ушёл на настоящий бэкенд).
const openSettings = async (page, cfg) => {
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    await setMock(page, cfg);
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3,
            null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(700);
};

const pickLanguage = async (page, code) => {
    const combo = page.locator('button[role="combobox"]')
        .filter({ hasText: /^(RU|EN|UK|PL|DE|FR|ES)$/ }).first();
    if (!(await combo.count())) return { combo: 0 };
    const from = (await combo.innerText()).trim();
    await combo.click();
    await page.waitForTimeout(400);
    const opt = page.locator('[role="option"]').filter({ hasText: new RegExp("^" + code + "$") }).first();
    if (!(await opt.count())) {
        await page.keyboard.press("Escape");
        return { combo: 1, from, option: 0 };
    }
    await opt.click();
    await page.waitForTimeout(400);
    return { combo: 1, from, option: 1 };
};

const clickSave = async (page) => {
    const save = page.locator("button").filter({ hasText: SAVE_BTN }).first();
    if (!(await save.count())) return { save: 0 };
    await save.click();
    try {
        await page.waitForFunction(() => document.querySelectorAll("[data-sonner-toast]").length > 0,
            null, { timeout: 8000 });
    } catch {}
    await page.waitForTimeout(250);
    return { save: 1 };
};

const setMock = (page, obj) => page.evaluate((s) => {
    try { sessionStorage.setItem("__mock", s); } catch (e) {}
}, JSON.stringify(obj));

run("def25-toast-locale", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    const before = await api("GET", `/user-config/${USER}/settings`);
    const snapshot = before.body;
    res.settingsBefore = { status: before.status, language: snapshot && snapshot.language };

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    // ---------------- A: успех — язык RU → UK, тост обязан быть uk ----------------
    await openSettings(page, { logOnly: true });
    res.A = {};
    res.A.pick = await pickLanguage(page, "UK");
    // Черновик выбран, язык ещё не применён — так задумано.
    res.A.beforeSave = await page.evaluate(UI_STATE);

    Object.assign(res.A, await clickSave(page));
    res.A.toast = await page.evaluate(TOAST_TEXT);
    res.A.afterSave = await page.evaluate(UI_STATE);
    res.A.diag = await snap("A-after-save");

    // Тот же тост спустя секунду — задним числом он не переводится.
    await page.waitForTimeout(1000);
    res.A.toastLater = await page.evaluate(TOAST_TEXT);

    // ---------------- B: ошибка — язык не меняется, тост на текущем ----------------
    await openSettings(page, { statuses: { "PUT ^/user-config/\\d+/settings$": 500 } });
    res.B = {};
    res.B.pick = await pickLanguage(page, "PL");
    Object.assign(res.B, await clickSave(page));
    res.B.toast = await page.evaluate(TOAST_TEXT);
    res.B.afterSave = await page.evaluate(UI_STATE);

    // ---------------- возврат языка профиля ----------------
    // Через API, а не UI: UI-путь уже отработан прогонами A и B, а здесь важна
    // гарантированность (в первом прогоне харнес упал на кнопке «Сохранить» и
    // оставил профиль на pl).
    if (snapshot) {
        await api("PUT", `/user-config/${USER}/settings`, snapshot);
    }
    await page.waitForTimeout(800);
    const after = await api("GET", `/user-config/${USER}/settings`);
    res.restore = { status: after.status, language: after.body && after.body.language };
    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    return res;
});
