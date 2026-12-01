/**
 * Замер двух дефектов блока i18n/a11y (план 01.12, P2-блоки).
 *
 *  DEF-54 (P2, S13-8)  подписи кнопок-переключателей макета «не переводятся».
 *                      В коде это не подтверждается: LayoutSwitcher сидит на useI18n()
 *                      c useSyncExternalStore(subscribeI18n) с 24.11 — за пять дней до
 *                      замера. Значит вывод «не подписан» надо либо подтвердить, либо
 *                      снять. Меряем живую подписку: язык меняется ТОЛЬКО через UI
 *                      (комбобокс + «Сохранить») и БЕЗ перезагрузки читаем aria-label
 *                      трёх кнопок в шапке — она видна и на /settings.
 *  DEF-49 (P3, S13-6)  у контейнера sonner-тостов нет явного role="status"/"alert".
 *                      Заодно снимаем фактический набор атрибутов области: в §16.6
 *                      сказано «объявление держится только на aria-label», но по
 *                      исходнику sonner там ещё и aria-live="polite".
 *
 * Правила §14.7: моки патчем XHR (addInitScript + sessionStorage.__mock), никаких
 * page.route; своя вкладка с закрытием в finally; компактный результат + diag.
 * Харнес меняет язык профиля → снимает настройки до прогона и возвращает их в конце.
 * Язык приложения на стенде ru с бэкенда, поэтому проверки двуязычные.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const USER = 1;
const SAVED_TOAST = /Settings saved|Настройки сохранены|Налаштування збережено|Ustawienia zapisane|Einstellungen gespeichert|Ajustes guardados|Paramètres enregistrés/i;
const SAVE_BTN = /^(Write|Сохранить|Зберегти|Zapisz|Speichern|Enregistrer|Guardar)$/;

// Кнопки переключателя макета — три icon-button'а в шапке с aria-pressed.
// CSS, а не XPath: aria-pressed в приложении есть только у них (проверено grep'ом),
// а document.evaluate без явного ORDERED_NODE_ITERATOR_TYPE узловой набор не итерирует.
const SWITCH = `button[aria-label][aria-pressed]`;

const waitOptions = async (page, ms = 20000) => {
    try {
        await page.waitForFunction(
            () => document.querySelector('[role="listbox"] [role="option"]') !== null,
            null, { timeout: ms });
        return true;
    } catch { return false; }
};

run("def49-54-i18n-a11y", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    const before = await api("GET", `/user-config/${USER}/settings`);
    res.settingsBefore = { status: before.status, language: before.body && before.body.language };

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "en");
    await mock({ logOnly: true });

    // ---------------- состояние до: язык с бэкенда (ru) ----------------
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await waitOptions(page);
    const readSwitch = () => page.evaluate((sel) => {
        return [...document.querySelectorAll(sel)].map((n) => ({
            label: n.getAttribute("aria-label"),
            pressed: n.getAttribute("aria-pressed"),
        }));
    }, SWITCH);

    res.d54 = {};
    res.d54.before = { htmlLang: await page.evaluate(() => document.documentElement.lang), buttons: await readSwitch() };

    // ---------------- меняем язык через UI, без перезагрузки ----------------
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3,
            null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(700);

    const langCombo = page.locator('button[role="combobox"]').filter({ hasText: /^(RU|EN|UK|PL|DE|FR|ES)$/ }).first();
    res.d54.comboFound = await langCombo.count();
    res.d54.comboText = res.d54.comboFound ? (await langCombo.innerText()).trim() : null;

    await langCombo.click();
    await page.waitForTimeout(400);
    const pl = page.locator('[role="option"]').filter({ hasText: /^PL$/ }).first();
    res.d54.plOption = await pl.count();
    await pl.click();
    await page.waitForTimeout(400);

    // Черновик выбран, но язык ещё не применён — так задумано (применение только при записи).
    res.d54.afterSelectNoReload = {
        htmlLang: await page.evaluate(() => document.documentElement.lang),
        buttons: await readSwitch(),
    };

    const save = page.locator("button").filter({ hasText: SAVE_BTN }).first();
    res.d54.saveFound = await save.count();
    await save.click();
    let toastSeen = false;
    try {
        await page.waitForFunction(([s]) => new RegExp(s, "i").test(document.body.innerText),
            [SAVED_TOAST.source], { timeout: 8000 });
        toastSeen = true;
    } catch {}
    res.d54.savedToast = toastSeen;

    // ---------------- DEF-49: чем именно объявляется тост ----------------
    // Снимаем, пока тост ещё живёт (sonner держит его ~4 с).
    res.d49 = await page.evaluate(() => {
        const pick = (el) => {
            if (!el) return null;
            const a = {};
            for (const at of el.attributes) a[at.name] = at.value;
            return { tag: el.tagName.toLowerCase(), attrs: a, text: (el.innerText || "").trim().slice(0, 60) };
        };
        const section = document.querySelector("[data-sonner-toaster]") || document.querySelector('section[aria-label*="Notification" i]');
        const list = document.querySelector("[data-sonner-toaster] ol") || (section && section.querySelector("ol"));
        const li = document.querySelector("[data-sonner-toast]");
        // Есть ли вообще live-region'ы на странице и где они.
        const live = [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]')]
            .map((e) => ({
                tag: e.tagName.toLowerCase(),
                role: e.getAttribute("role"),
                live: e.getAttribute("aria-live"),
                label: (e.getAttribute("aria-label") || "").slice(0, 40),
                own: e.hasAttribute("data-sonner-toaster"),
            }));
        return {
            section: pick(section),
            list: pick(list),
            toast: pick(li),
            toastCount: document.querySelectorAll("[data-sonner-toast]").length,
            liveRegions: live,
        };
    });

    // ---------------- DEF-54: живая подписка без перезагрузки ----------------
    // Шапка с переключателем макета есть и на /settings — читаем прямо здесь.
    res.d54.afterSaveNoReload = {
        htmlLang: await page.evaluate(() => document.documentElement.lang),
        buttons: await readSwitch(),
    };
    res.d54Snap = await snap("d54-after-save");

    // И контрольная точка: после навигации на читалку.
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await waitOptions(page);
    res.d54.afterNav = {
        htmlLang: await page.evaluate(() => document.documentElement.lang),
        buttons: await readSwitch(),
    };

    // ---------------- возврат языка профиля в ru (через тот же UI-путь) ----------------
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3,
            null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(700);
    const combo2 = page.locator('button[role="combobox"]').filter({ hasText: /^(RU|EN|UK|PL|DE|FR|ES)$/ }).first();
    if (await combo2.count()) {
        await combo2.click();
        await page.waitForTimeout(400);
        const ru = page.locator('[role="option"]').filter({ hasText: /^RU$/ }).first();
        if (await ru.count()) {
            await ru.click();
            await page.waitForTimeout(300);
            const save2 = page.locator("button").filter({ hasText: SAVE_BTN }).first();
            if (await save2.count()) await save2.click();
        } else {
            await page.keyboard.press("Escape");
        }
    }
    await page.waitForTimeout(1200);
    const after = await api("GET", `/user-config/${USER}/settings`);
    res.restore = { status: after.status, language: after.body && after.body.language };
    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    return res;
});
