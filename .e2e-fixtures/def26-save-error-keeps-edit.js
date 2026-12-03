/**
 * DEF-26 — при ошибке сохранения формы настроек правка теряется (03.12.2026, кейс S7-10).
 *
 * Ожидалось: PUT /user-config/{id}/settings → 500 показывает ошибку, но введённое значение
 * остаётся в форме, «Изменения не сохранены» горит, кнопка «Сохранить» доступна, и повторный
 * клик (уже без заглушки) реально отправляет правку.
 * Фактически: тост есть, а поле откатывается к серверному значению, плашка о несохранённом
 * гаснет, кнопка становится disabled — второй клик не отправляет ничего.
 *
 * Причина: `src/features/settings/user-settings.tsx` принимает новый снимок стора
 * (`if (settings !== base) setDraft(settings)`), а leo-query после завершения эффекта
 * `saveUserSettings` — УСПЕШНО ИЛИ С ОШИБКОЙ — инвалидирует зависимый запрос
 * `getUserSettings` (deps `[s.saveUserSettings, s.userId]`), то есть после 500 приходит
 * свежий снимок с серверным значением и затирает dirty-состояние формы.
 *
 * Что меряет харнес (мок — только PUT по настройкам, патчем внутри страницы; GET и остальной
 * трафик идут на живой бэкенд; профиль возвращается через API в finally):
 *  A — форма на загрузке: серверные значения, плашки нет, кнопка disabled;
 *  B — правка двух числовых полей (readTtlDays 7→9, rowHeights.headlines 72→96): плашка
 *    «Изменения не сохранены», кнопка активна;
 *  C — сохранение с заглушкой 500: тост об ошибке, состояние «Сохранение…» снято,
 *    ЗНАЧЕНИЯ В ФОРМЕ, плашка, кнопка, сколько PUT и сколько GET настроек ушло в сеть;
 *  D — сняли заглушку, клик ещё раз: отправился ли PUT, тост об успехе, что легло на сервер;
 *  E — контроль регрессии: успешное сохранение не оставляет dirty-флага и не ломает
 *    последующие сохранения (после D правка сохранена, плашки нет).
 *
 * Правила §14.7: никакого `page.route`/CDP Fetch; своя вкладка закрывается в finally;
 * конфиг мока — `sessionStorage.__mock`, который патч перечитывает на каждый запрос, поэтому
 * заглушку можно снять прямо в рантайме; результат — компактный объект + `diag`.
 */
const { run, installPatch, initEnv, api, APP, API } = require("./harness");

const USER_ID = 1;
const PUT_RX = "PUT ^/user-config/\\d+/settings$";

/** Снимок формы настроек изнутри страницы. Всё внутри функции (п.2 §14.7). */
const FORM_STATE = () => {
    const card = document.querySelector('[data-slot="card"]:has(#readTtl)');
    const btn = card && [...card.querySelectorAll("button")].find((b) => /Сохранить|Write|Зберегти|Zapisać/.test(b.textContent || ""));
    // sonner рендерит тосты в shadow root — обычный querySelector их не видит (page.locator
    // piercing-ом видит, evaluate — нет).
    const toaster = document.querySelector("[data-sonner-toaster]");
    const root = toaster && toaster.shadowRoot ? toaster.shadowRoot : document;
    const toasts = [...root.querySelectorAll("[data-sonner-toast]")].map((n) => (n.textContent || "").replace(/\s+/g, " ").trim().slice(0, 90));
    const reqs = (window.__h ? window.__h.reqs : []).filter((r) => /\/user-config\/\d+\/settings/.test(r.p));
    return {
        ttl: card ? card.querySelector("#readTtl").value : null,
        rowHeadlines: card ? card.querySelector("#rowHeadlines").value : null,
        dirtyLabel: !!(card && card.querySelector("[data-slot='card-action']") && /не сохранены|not saved|не збережено|niezapisane/.test(card.querySelector("[data-slot='card-action']").textContent || "")),
        saveDisabled: btn ? btn.disabled : null,
        savingText: btn ? /Сохранение|Saving/.test(btn.textContent || "") : null,
        toasts,
        puts: reqs.filter((r) => r.m === "PUT").length,
        gets: reqs.filter((r) => r.m === "GET").length,
        putStatuses: reqs.filter((r) => r.m === "PUT").map((r) => r.s),
        uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
    };
};

const setMock = (obj) => {
    try { sessionStorage.setItem("__mock", JSON.stringify(obj)); } catch (e) {}
};

run("def26-save-error-keeps-edit", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    // Снимок профиля — вернуть в finally (харнес что-то сохраняет через UI).
    const before = await api("GET", `/user-config/${USER_ID}/settings`);
    res.serverBefore = { status: before.status, ttl: before.body.readTtlDays, rowHeadlines: before.body.rowHeights && before.body.rowHeights.headlines };

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    try {
        await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#readTtl", { timeout: 20000 });
        await page.waitForTimeout(700);
        res.A_loaded = await page.evaluate(FORM_STATE);

        // ── B: правка двух числовых полей ──────────────────────────────────────────
        await page.fill("#readTtl", "9");
        await page.fill("#rowHeadlines", "96");
        await page.waitForTimeout(250);
        res.B_edited = await page.evaluate(FORM_STATE);

        // ── C: сохранение с заглушкой 500 ──────────────────────────────────────────
        await page.evaluate(setMock, { statuses: { [PUT_RX]: 500 } });
        const card = page.locator('[data-slot="card"]', { has: page.locator("#readTtl") }).first();
        const saveBtn = card.locator("button", { hasText: "Сохранить" }).first();
        await saveBtn.click();
        // Откат формы приходит не сразу: сначала 500, затем инвалидированный leo-query
        // дотягивает серверный снимок. Снимаем таймлайн, чтобы видеть момент отката.
        const timeline = [];
        for (const waitMs of [400, 1200, 2400]) {
            await page.waitForTimeout(waitMs);
            timeline.push({ atMs: waitMs, ...(await page.evaluate(FORM_STATE)) });
        }
        res.C_timeline = timeline.map((s) => ({ atMs: s.atMs, ttl: s.ttl, rowHeadlines: s.rowHeadlines, dirtyLabel: s.dirtyLabel, saveDisabled: s.saveDisabled, toasts: s.toasts, puts: s.puts, gets: s.gets }));
        res.C_afterError = timeline[timeline.length - 1];

        // ── D/E: снимаем заглушку и сохраняем ещё раз ──────────────────────────────
        await page.evaluate(setMock, { logOnly: true });
        res.D_buttonEnabled = await saveBtn.isEnabled();
        if (res.D_buttonEnabled) {
            await saveBtn.click();
        } else {
            // Так выглядит сам дефект: кнопка disabled, повторный клик невозможен —
            // правку приходится вводить заново. Вводим заново и сохраняем ради D/E.
            res.D_editLost = (await page.inputValue("#readTtl")) !== "9";
            await page.fill("#readTtl", "9");
            await page.fill("#rowHeadlines", "96");
            await page.waitForTimeout(200);
            await saveBtn.click();
        }
        await page.waitForTimeout(1500);
        res.D_retry = await page.evaluate(FORM_STATE);

        const after = await api("GET", `/user-config/${USER_ID}/settings`);
        res.E_serverAfter = { status: after.status, ttl: after.body.readTtlDays, rowHeadlines: after.body.rowHeights && after.body.rowHeights.headlines };
        res.diag = await snap("end");
    } finally {
        await page.evaluate(setMock, { logOnly: true });
        const restored = await api("PUT", `/user-config/${USER_ID}/settings`, before.body);
        res.restored = { status: restored.status };
    }

    res.verdict = {
        editKeptAfterError: res.C_afterError?.ttl === "9" && res.C_afterError?.rowHeadlines === "96",
        stillDirtyAfterError: res.C_afterError?.dirtyLabel === true,
        saveEnabledAfterError: res.C_afterError?.saveDisabled === false,
        errorToastShown: !!res.C_afterError?.toasts?.some((t) => /не удалось|could not/i.test(t)),
        noSavingStateAfterError: res.C_afterError?.savingText === false,
        refetchAfterError: (res.C_afterError?.gets || 0) > (res.B_edited?.gets || 0),
        retryButtonEnabled: res.D_buttonEnabled === true,
        editLostBeforeRetry: res.D_editLost === true,
        retrySentPut: (res.D_retry?.puts || 0) > (res.C_afterError?.puts || 0),
        retryPersisted: res.E_serverAfter?.ttl === 9 && res.E_serverAfter?.rowHeadlines === 96,
        cleanAfterSuccess: res.D_retry?.dirtyLabel === false && res.D_retry?.saveDisabled === true,
        noUncaught: (res.C_afterError?.uncaughtShown ?? 0) === 0 && (res.D_retry?.uncaughtShown ?? 0) === 0,
    };
    return res;
});
