/**
 * DEF-3 — тема «Системная» не реагирует на смену темы ОС (03.12.2026, кейс S1-8).
 *
 * Ожидалось: при теме «Системная» класс на <html> меняется на актуальную схему ОС БЕЗ
 * перезагрузки страницы. Фактически резолв `system` происходит только в effect на монтирование:
 * слушатель `change` у `matchMedia("(prefers-color-scheme: dark)")` не регистрируется, поэтому
 * после смены схемы ОС `matchMedia(...).matches` уже true, а `document.documentElement.className`
 * остаётся прежним до перезагрузки.
 *
 * Причина: `src/shared/ui/components/theme/theme-provider.tsx`, effect по `[theme]` читает
 * `.matches` один раз и не подписывается на изменения.
 *
 * Что меряет харнес (схема ОС меняется эмуляцией `Emulation.setEmulatedMedia`, то есть тем же
 * механизмом, которым менялась в прогоне 29.11; бэкенд не мутируется):
 *  A  — тема `system`, схема light → dark без перезагрузки: класс до/после, задержка смены,
 *       живёт ли подписка (обратно dark → light);
 *  B  — контроль: явная тема `light` при схеме ОС dark — класс обязан ОСТАТЬСЯ `light`
 *       (правка не должна заставить явную тему следовать за ОС);
 *  C  — тема `system` + схема dark на момент монтирования (холодный заход) — класс сразу `dark`;
 *  D  — смена схемы при явной теме `dark`, затем возврат к `system` без перезагрузки — класс
 *       обязан подхватить текущую схему;
 *  E  — сохранность выбора: значение `vite-ui-theme` в localStorage не меняется от смены схемы.
 *
 * Правила §14.7: перехвата трафика нет (`mock({ logOnly: true })`), своя вкладка закрывается
 * в finally (эмуляция media живёт только в ней), `vite-ui-theme` снимается до прогона и
 * возвращается в finally, результат — компактный объект.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

const STORAGE_KEY = "vite-ui-theme";

/**
 * Снимок состояния темы изнутри страницы. Всё внутри функции: наружные константы Node
 * в page.evaluate не видны (§14.7 п.2).
 */
const THEME_STATE = () => {
    const root = document.documentElement;
    return {
        htmlClass: root.className,
        hasLight: root.classList.contains("light"),
        hasDark: root.classList.contains("dark"),
        bothClasses: root.classList.contains("light") && root.classList.contains("dark"),
        stored: localStorage.getItem("vite-ui-theme"),
        osDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
        reqs: window.__h ? window.__h.reqs.length : -1,
        uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
    };
};

/**
 * Ждёт, пока класс на <html> станет `want` (или `both` — обе сразу, это тоже дефект).
 * Возвращает { changed, ms, state }. Ожидание живёт в странице, Node только коротко опрашивает.
 */
const WAIT_CLASS = ({ want, timeoutMs }) =>
    new Promise((resolve) => {
        const root = document.documentElement;
        const t0 = performance.now();
        const has = () => root.classList.contains(want) && !root.classList.contains(want === "dark" ? "light" : "dark");
        if (has()) return resolve({ changed: true, ms: 0 });
        const mo = new MutationObserver(() => {
            if (has()) {
                mo.disconnect();
                resolve({ changed: true, ms: Math.round(performance.now() - t0) });
            }
        });
        mo.observe(root, { attributes: true, attributeFilter: ["class"] });
        setTimeout(() => {
            mo.disconnect();
            resolve({ changed: false, ms: Math.round(performance.now() - t0) });
        }, timeoutMs);
    });

run("def3-system-theme", async ({ page, mock, keep }) => {
    const res = {};
    keep(res);

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    // Снимаем текущий выбор темы, чтобы вернуть его в finally.
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    const storedBefore = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
    res.storedBefore = storedBefore;

    try {
        // ── A: тема system, смена схемы ОС без перезагрузки ───────────────────────
        await page.emulateMedia({ colorScheme: "light" });
        await page.evaluate((k) => localStorage.setItem(k, "system"), STORAGE_KEY);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector('[role="listbox"]', { timeout: 20000 });
        await page.waitForTimeout(600);
        res.A_mountLight = await page.evaluate(THEME_STATE);

        await page.emulateMedia({ colorScheme: "dark" });
        const toDark = await page.evaluate(WAIT_CLASS, { want: "dark", timeoutMs: 4000 });
        res.A_osToDark = { ...toDark, state: await page.evaluate(THEME_STATE) };

        await page.emulateMedia({ colorScheme: "light" });
        const backToLight = await page.evaluate(WAIT_CLASS, { want: "light", timeoutMs: 4000 });
        res.A_osBackToLight = { ...backToLight, state: await page.evaluate(THEME_STATE) };

        // ── B: контроль — явная тема light при схеме ОС dark ──────────────────────
        await page.evaluate((k) => localStorage.setItem(k, "light"), STORAGE_KEY);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(600);
        res.B_mountExplicitLight = await page.evaluate(THEME_STATE);

        await page.emulateMedia({ colorScheme: "dark" });
        // Класс НЕ должен меняться: ждём полный таймаут и сверяем, что он всё ещё light.
        const moved = await page.evaluate(WAIT_CLASS, { want: "dark", timeoutMs: 1500 });
        res.B_explicitLightIgnoresOs = { ...moved, state: await page.evaluate(THEME_STATE) };

        // ── C: тема system, холодный заход при схеме ОС dark ──────────────────────
        await page.evaluate((k) => localStorage.setItem(k, "system"), STORAGE_KEY);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(600);
        res.C_systemColdAtDark = await page.evaluate(THEME_STATE);

        // ── D: возврат к «Системной» без перезагрузки при уже тёмной схеме ОС ──────
        // Монтируем явную `light` при светлой схеме, затем ОС уходит в dark, и тема
        // переключается на `system`. Класс обязан стать `dark`: подписка на matchMedia
        // обязана заработать и для темы, включённой уже после монтирования.
        await page.emulateMedia({ colorScheme: "light" });
        await page.evaluate((k) => localStorage.setItem(k, "light"), STORAGE_KEY);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(600);
        res.D_mountExplicitLight = await page.evaluate(THEME_STATE);

        await page.emulateMedia({ colorScheme: "dark" });
        // Смена темы через localStorage сама по себе класс не перекладывает (в приложении
        // это делает setTheme), поэтому дёргаем тот же путь, что и UI: событие storage.
        await page.evaluate((k) => {
            window.dispatchEvent(new StorageEvent("storage", { key: k, newValue: "system" }));
        }, STORAGE_KEY);
        const dChanged = await page.evaluate(WAIT_CLASS, { want: "dark", timeoutMs: 4000 });
        res.D_backToSystem = { ...dChanged, state: await page.evaluate(THEME_STATE) };

        // ── E: выбор темы не меняется от смены схемы ОС ───────────────────────────
        const storedBeforeE = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
        await page.emulateMedia({ colorScheme: "light" });
        await page.waitForTimeout(400);
        res.E_afterOsLight = await page.evaluate(THEME_STATE);
        res.E_storageUnchanged = res.E_afterOsLight.stored === storedBeforeE;
    } finally {
        // Эмуляция media живёт в этой вкладке и умрёт вместе с ней; тему возвращаем явно.
        await page.evaluate(([k, v]) => {
            if (v === null) localStorage.removeItem(k);
            else localStorage.setItem(k, v);
        }, [STORAGE_KEY, storedBefore]).catch(() => {});
    }

    res.verdict = {
        systemFollowsOs: res.A_osToDark?.changed && res.A_osBackToLight?.changed,
        explicitThemeStays: res.B_explicitLightIgnoresOs?.changed === false,
        systemResolvesOnMount: res.C_systemColdAtDark?.hasDark === true,
        backToSystemFollowsOs: res.D_backToSystem?.changed,
        noDoubleClass: ![res.A_osToDark, res.B_explicitLightIgnoresOs, res.C_systemColdAtDark]
            .some((s) => s?.state?.bothClasses),
    };
    return res;
});
