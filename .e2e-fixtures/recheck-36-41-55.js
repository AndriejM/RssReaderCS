/**
 * Перепроверка трёх кейсов, которых коснула правка §30 (план 01.12, п.1).
 *
 *  DEF-36 (P3, S11-1)  колонки читалки не показывают состояние загрузки.
 *                      Правка §30.1 прошла ровно по этим местам: теперь isLoading
 *                      доступен из non-suspense-хуков. Замер: задержка реальных
 *                      GET /rss/list/{id} и GET /user-config/find/{id} на 2.5 с и
 *                      подсчёт индикаторов в окне загрузки.
 *  DEF-41 (P2, S11-6)  хоткей R обходил блокировку кнопки «Обновить». В HEAD есть
 *                      guard по refreshingAllRef (11459d9) — считаем, сколько
 *                      POST /rss/refresh-all реально уходит с 6 нажатий R подряд.
 *  DEF-55 (P2, S13-8/S14-1)  язык, выбранный в UI, теряется при F5. Оригинальная
 *                      проба ставила язык напрямую через setLanguage(), минуя
 *                      единственную путь приложения (черновик + «Сохранить»).
 *                      Здесь проверяются обе ветки: (a) как в оригинале, (b) через UI.
 *
 * Правила §14.7: моки патчем XHR (addInitScript + sessionStorage.__mock), никаких
 * page.route; своя вкладка, закрывается в finally; компактный результат + diag.
 * Язык приложения — ru с бэкенда, поэтому все строковые проверки двуязычные.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const USER = 1;

const LOADING_TEXT = /Loading|Загрузка|Завантаження|Ładowanie|Wird geladen|Chargement|Cargando/i;
const SAVED_TOAST = /Settings saved|Настройки сохранены|Налаштування збережено|Zapisz|Ustawienia zapisane/i;
const REFRESH_TOAST = /Refreshed feeds|Фиды обновлены|Стрічки оновлено|Odświeżono/i;

const HEAD_LB = `xpath=//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Headlines ") or contains(concat(" ", normalize-space(@aria-label), " "), " Заголовки ")]`;
const FEED_LB = `xpath=//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Feeds ") or contains(concat(" ", normalize-space(@aria-label), " "), " Фиды ")]`;
const HEAD_OPT = HEAD_LB + `//button[@role="option"]`;

const waitOptions = async (page, ms = 20000) => {
    try {
        await page.waitForFunction(
            (s) => document.evaluate(s, document).iterateNext() !== null,
            `//div[@role="listbox"][contains(concat(" ", normalize-space(@aria-label), " "), " Headlines ") or contains(concat(" ", normalize-space(@aria-label), " "), " Заголовки ")]//button[@role="option"]`,
            { timeout: ms });
        return true;
    } catch { return false; }
};

run("recheck-36-41-55", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    // Профиль: снимаем настройки до прогона, чтобы вернуть их в конце.
    const before = await api("GET", `/user-config/${USER}/settings`);
    res.settingsBefore = { status: before.status, language: before.body && before.body.language };

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "en");

    // ================= DEF-36: состояние загрузки в колонках =====================
    // Реальные запросы задерживаются на 2.5 с (delays откладывает send, ответ настоящий).
    await mock({ delays: { "rss/list": 2500, "user-config/find": 2500 } });
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });

    const probe = () => page.evaluate(() => {
        const boxes = [...document.querySelectorAll('[role="listbox"]')];
        const opts = (re) => {
            const lb = boxes.find((b) => re.test(b.getAttribute("aria-label") || ""));
            return lb ? lb.querySelectorAll('[role="option"]').length : -1;
        };
        return {
            skeletons: document.querySelectorAll('[data-slot="skeleton"], .animate-pulse').length,
            statuses: document.querySelectorAll('[role="status"]').length,
            alerts: document.querySelectorAll('[role="alert"]').length,
            loadingText: /Loading|Загрузка|Завантаження|Ładowanie|Wird geladen|Chargement|Cargando/i
                .test(document.body.innerText),
            feeds: opts(/Feeds|Фиды/i),
            headlines: opts(/Headlines|Заголовки/i),
            reqs: window.__h.reqs.filter((r) => /rss\/list|user-config\/find/.test(r.p)).map((r) => r.m + " " + r.p + "=" + r.s + "@" + r.t),
        };
    });

    res.d36 = { samples: [] };
    for (const at of [700, 1400, 2100]) {
        await page.waitForTimeout(700);
        const s = await probe();
        s.atMs = at;
        res.d36.samples.push(s);
    }
    // После ответа колонки обязаны наполниться — иначе «индикатор» не отличить от пустоты.
    await waitOptions(page, 20000);
    await page.waitForTimeout(400);
    res.d36.afterLoad = await probe();
    res.d36Snap = await snap("d36-loaded");

    // ================= DEF-41: хоткей R против блокировки кнопки ==================
    await page.evaluate(() => { try { sessionStorage.removeItem("__mock"); } catch (e) {} });
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await waitOptions(page, 20000);
    await page.waitForTimeout(1500);          // дать доработать старым запросам
    await page.evaluate(() => document.activeElement && document.activeElement.blur());

    const base = await page.evaluate(() => Math.round(performance.now()));
    for (let i = 0; i < 6; i++) {
        await page.keyboard.press("r");
        await page.waitForTimeout(30);
    }
    await page.waitForTimeout(6000);
    res.d41 = await page.evaluate((b) => {
        const reqs = window.__h.reqs.filter((r) => r.t >= b);
        const n = (rx, m) => reqs.filter((r) => (!m || r.m === m) && rx.test(r.p)).length;
        const btn = [...document.querySelectorAll("button")]
            .find((x) => /Refresh|Обновить/i.test(x.getAttribute("aria-label") || ""));
        return {
            refreshAllPosts: n(/refresh-all/, "POST"),
            listGets: n(/rss\/list/, "GET"),
            unreadGets: n(/unread/, "GET"),
            itemGets: n(/rss\/rss\//, "GET"),
            totalAfter: reqs.length,
            refreshReqs: reqs.filter((r) => /refresh-all/.test(r.p)).map((r) => r.m + "=" + r.s + "@" + r.t),
            summaryToasts: (document.body.innerText.match(/Refreshed feeds|Фиды обновлены/g) || []).length,
            spinIcon: document.querySelectorAll("button svg.animate-spin").length,
            btnDisabled: btn ? btn.disabled : null,
        };
    }, base);
    res.d41Snap = await snap("d41-hotkey");

    // ================= DEF-55: язык и перезагрузка =================================
    // (a) оригинальная проба §16.8/§18.1: setLanguage() напрямую, БЕЗ сохранения на сервер.
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await waitOptions(page, 20000);
    res.d55 = {};
    res.d55.a_before = await page.evaluate(() => ({
        htmlLang: document.documentElement.lang,
        ls: localStorage.getItem("rss-language"),
    }));
    res.d55.a_setLocal = await page.evaluate(async () => {
        const mod = await import("/src/shared/i18n/i18n.ts");
        mod.setLanguage("pl");
        return { htmlLang: document.documentElement.lang, ls: localStorage.getItem("rss-language") };
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitOptions(page, 20000);
    res.d55.a_afterReload = await page.evaluate(() => ({
        htmlLang: document.documentElement.lang,
        ls: localStorage.getItem("rss-language"),
        serverLang: null,
    }));
    res.d55.a_server = await api("GET", `/user-config/${USER}/settings`);
    res.d55.a_serverLang = res.d55.a_server.body && res.d55.a_server.body.language;

    // (b) путь приложения: сменить язык в UI и нажать «Сохранить» — то же самое делает
    //     writeHandler(): PUT /user-config/{id}/settings c language, затем setLanguage().
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3,
            null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(800);

    // Комбобокс языка опознаётся по текущему значению — коду языка заглавными (RU/PL/…).
    const langCombo = page.locator('button[role="combobox"]').filter({ hasText: /^(RU|EN|UK|PL|DE|FR|ES)$/ }).first();
    res.d55.b_comboFound = await langCombo.count();
    res.d55.b_comboText = res.d55.b_comboFound ? (await langCombo.innerText()).trim() : null;

    res.d55.b_uiPath = "not-attempted";
    if (res.d55.b_comboFound) {
        await langCombo.click();
        await page.waitForTimeout(500);
        const popup = page.locator('[role="listbox"] [role="option"]');
        const opened = await popup.count();
        res.d55.b_popupOptions = opened;
        const pl = page.locator('[role="option"]').filter({ hasText: /^PL$/ }).first();
        if (opened && await pl.count()) {
            await pl.click();
            await page.waitForTimeout(400);
            res.d55.b_afterSelect = await page.evaluate(() => ({
                htmlLang: document.documentElement.lang,
                ls: localStorage.getItem("rss-language"),
                saveEnabled: [...document.querySelectorAll("button")]
                    .some((b) => /Write|Сохранить|Zapisz|Speichern|Зберегти|Enregistrer|Guardar/i.test(b.innerText) && !b.disabled),
            }));
            const save = page.locator("button").filter({ hasText: /^(Write|Сохранить|Zapisz|Speichern|Зберегти|Enregistrer|Guardar)$/ }).first();
            if (await save.count()) {
                await save.click();
                let toast = false;
                try {
                    await page.waitForFunction(
                        ([s]) => new RegExp(s, "i").test(document.body.innerText),
                        [SAVED_TOAST.source], { timeout: 8000 });
                    toast = true;
                } catch {}
                res.d55.b_savedToast = toast;
                res.d55.b_serverAfterSave = await api("GET", `/user-config/${USER}/settings`);
                res.d55.b_serverLangAfterSave = res.d55.b_serverAfterSave.body && res.d55.b_serverAfterSave.body.language;
                await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
                await waitOptions(page, 20000);
                await page.waitForTimeout(600);
                res.d55.b_afterReload = await page.evaluate(() => ({
                    htmlLang: document.documentElement.lang,
                    ls: localStorage.getItem("rss-language"),
                    feedsHeader: (document.querySelector('[role="listbox"]') || {}).getAttribute
                        ? document.querySelector('[role="listbox"]').getAttribute("aria-label") : null,
                }));
                res.d55.b_uiPath = "done";
            }
        } else {
            res.d55.b_uiPath = "radix-popup-not-opened";
            await page.keyboard.press("Escape");
        }
    }
    res.d55Snap = await snap("d55-lang");

    // ---------------- восстановление профиля и localStorage ----------------
    if (before.status === 200 && before.body && typeof before.body === "object") {
        const back = await api("PUT", `/user-config/${USER}/settings`, before.body);
        res.restore = { status: back.status, language: back.body && back.body.language };
    }
    await page.evaluate((lang) => { try { localStorage.setItem("rss-language", lang); } catch (e) {} },
        (before.body && before.body.language) || "ru");
    res.restoreSnap = await snap("restored");
    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    return res;
});
