/**
 * DEF-7 — несуществующий маршрут (03.12.2026, кейс S0-4).
 *
 * Ожидалось: «UI не ломается: шапка и навигация доступны, есть ссылка „Настройки“/возврат
 * в читалку». Фактически на `/nope` приложение уходит в errorElement: шелл (шапка, навигация,
 * выбор пользователя) размонтируется целиком, остаётся только текст ошибки с кнопкой
 * «Повторить», которая перезагружает ту же несуществующую страницу.
 *
 * Причина: в `src/app/router.tsx` нет catch-all маршрута `*`. React Router не находит ни одного
 * совпадения, бросает ErrorResponse(404) и поднимается к ближайшему `errorElement` — а он
 * объявлен на корневом маршруте, поэтому заменяет собой и `<App/>`, то есть весь шелл.
 *
 * Что меряет харнес (всё — только чтение, бэкенд не мутируется):
 *  A  — холодный заход на `/nope`: есть ли шапка, ссылки навигации, выбор пользователя; что
 *       именно видно пользователю (текст, кнопки); дошли ли реджекции до консоли;
 *  A2 — можно ли вернуться в приложение из этого состояния (есть во что кликнуть);
 *  B  — SPA-переход на `/nope` из читалки (клик по ссылке внутри роутера) — та же проверка,
 *       потому что прямой заход и переход из приложения это разные пути;
 *  C  — `/rss-list/unknown-sub` (битый подмаршрут существующего раздела);
 *  D  — возврат из состояния 404 в читалку кликом по навигации (если она есть) — приложение
 *       обязано остаться рабочим, а не потребовать перезагрузки.
 *
 * Правила §14.7: перехвата трафика нет (`mock({ logOnly: true })`), CDP только читает,
 * своя вкладка закрывается в finally, результат — компактный объект + diag.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

/**
 * Снимок состояния страницы изнутри. Все регулярки — внутри функции: наружные константы
 * Node в page.evaluate не видны (§14.7 п.2).
 */
const STATE = () => {
    const txt = (n) => String(n && n.textContent || "").replace(/\s+/g, " ").trim();
    const header = document.querySelector("header");
    const alert = document.querySelector('[role="alert"]');
    const links = [...document.querySelectorAll("a")];
    const hrefs = links.map((a) => a.getAttribute("href"));
    const bodyText = txt(document.body);
    return {
        url: location.pathname,
        header: !!header,
        navLinks: {
            reader: hrefs.filter((h) => h === "/" || h === "/rss-list").length,
            settings: hrefs.filter((h) => h === "/settings").length,
            total: links.length,
        },
        // Выбор пользователя и переключатель темы — маркеры живого шелла.
        userSelector: document.querySelectorAll('[role="combobox"]').length,
        buttons: [...document.querySelectorAll("button")].map((b) => txt(b) || b.getAttribute("aria-label") || "?").slice(0, 8),
        alert: alert ? { text: txt(alert).slice(0, 200), buttons: alert.querySelectorAll("button").length } : null,
        // Служебный текст для разработчика (дефолтный errorBoundary react-router).
        devText: /Unexpected Application Error|ErrorBoundary|404 Not Found|Route boundary/i.test(bodyText),
        bodyText: bodyText.slice(0, 220),
        dom: document.getElementsByTagName("*").length,
        reqs: window.__h ? window.__h.reqs.length : -1,
        uncaught: window.__h ? window.__h.uncaught : -1,
        uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
        errs: window.__h ? window.__h.errs.slice(-3) : [],
    };
};

/** Клик по ссылке навигации внутри шелла (href читается на странице). */
const CLICK_LINK = (href) => {
    const a = [...document.querySelectorAll("a")].find((x) => x.getAttribute("href") === href);
    if (!a) return false;
    a.click();
    return true;
};

run("def7-not-found", async ({ page, mock, keep }) => {
    const res = {};
    keep(res);

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "ru");
    await mock({ logOnly: true });

    // ── A: холодный заход на битый URL ────────────────────────────────────────────
    await page.goto(APP + "/nope", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    res.A_cold = await page.evaluate(STATE);

    // ── A2: есть ли во что кликнуть, чтобы вернуться в приложение ─────────────────
    // Только счётчики и навигационные ссылки: полный список кнопок читалки раздувает
    // out-файл (п.5 §14.7 — результат обязан быть компактным и фиксированной формы).
    res.A2_escape = await page.evaluate(() => {
        const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
        const nav = hrefs.filter((h) => h === "/" || h === "/rss-list" || h === "/settings");
        const labels = [...document.querySelectorAll("button")].map(
            (b) => String(b.textContent || "").replace(/\s+/g, " ").trim() || b.getAttribute("aria-label") || "?"
        );
        return {
            navLinks: nav.length,
            hasReaderLink: nav.includes("/") || nav.includes("/rss-list"),
            hasSettingsLink: nav.includes("/settings"),
            linksTotal: hrefs.length,
            buttonsTotal: labels.length,
            firstButtons: labels.slice(0, 4),
            reloadOnly: labels.length > 0 && nav.length === 0,
        };
    });

    // ── B: SPA-переход из читалки (клик по ссылке внутри роутера) ─────────────────
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[role="listbox"]', { timeout: 20000 });
    await page.waitForTimeout(800);
    res.B_before = await page.evaluate(STATE);

    // Ссылку вставляем в DOM и кликаем по ней: react-router перехватывает клик как
    // клиентскую навигацию, поэтому это честная имитация битой ссылки в приложении.
    await page.evaluate(() => {
        const a = document.createElement("a");
        a.id = "__h-broken-link";
        a.href = "/nope";
        a.textContent = "__h broken";
        a.style.cssText = "position:fixed;left:0;top:0;z-index:99999";
        document.body.appendChild(a);
    });
    await page.click("#__h-broken-link");
    await page.waitForTimeout(1200);
    res.B_spa = await page.evaluate(STATE);

    // ── C: битый подмаршрут существующего раздела ────────────────────────────────
    await page.goto(APP + "/rss-list/unknown-sub", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    res.C_subpath = await page.evaluate(STATE);

    // ── D: возврат в читалку из состояния 404 (только если навигация уцелела) ─────
    const clicked = await page.evaluate(CLICK_LINK, "/settings");
    if (clicked) {
        await page.waitForTimeout(1200);
        res.D_recovery = await page.evaluate(STATE);
    } else {
        res.D_recovery = { skipped: "ссылок нет — вернуться можно только вручную изменив URL" };
    }

    return res;
});
