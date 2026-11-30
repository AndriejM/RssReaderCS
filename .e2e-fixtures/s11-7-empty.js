/**
 * S11-7 — поведение приложения при «пустой БД» (нет ни одного пользователя).
 *
 * Настоящую чистую БД (~/%USERPROFILE%/data/rssreader) не пересоздаём: это-development
 * данные пользователя. Вместо этого два равноценных по наблюдаемому пути прогона:
 *   A. живой бэкенд + defaultUserId = 999999 (пользователя нет) — реальные ответы API;
 *   B. мок: /app-config → defaultUserId:null, /user/find → [] — «БД вообще пуста».
 *
 * Запуск: node .e2e-fixtures/s11-7-empty.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

const APP = "http://localhost:5173";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const textOf = () =>
    document.querySelector("main, body")?.innerText.replace(/\s+/g, " ").trim().slice(0, 400);
const reqs = () => (window.__h ? window.__h.reqs.map((r) => `${r.m} ${r.p} → ${r.s}`) : []);
const errs = () => (window.__h ? window.__h.errs.slice(-12) : []);

run("s11-7-empty", async ({ page, mock, keep }) => {
    const out = {};
    keep(out);

    /* ── 0. что вообще запрашивает приложение на старте ──────────────────────── */
    await mock({ logOnly: true });
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto(APP + "/", { waitUntil: "networkidle" });
    await sleep(1500);
    out.startupRequests = [...new Set(await page.evaluate(reqs))];

    /* ── A. живой бэкенд, defaultUserId = несуществующий ─────────────────────── */
    const cfg = await api("GET", "/app-config/get");
    out.realConfigBefore = cfg.body;
    const payload = cfg.body.appConfigPayload || cfg.body;
    await api("POST", "/app-config/save", {
        id: cfg.body.id,
        appConfigPayload: { ...payload, defaultUserId: 999999 },
    });
    out.realSetMissingUser = (await api("GET", "/app-config/get")).body;

    await page.goto(APP + "/", { waitUntil: "networkidle" });
    await sleep(2500);
    out.A_missingUser = {
        text: await page.evaluate(textOf),
        requests: [...new Set(await page.evaluate(reqs))].filter((r) => /\/(rss|user|feeds|user-config)/.test(r)),
        errors: await page.evaluate(errs),
        dialogs: await page.locator('[role="dialog"]').count(),
        crash: await page.locator("text=/Something went wrong|Ошибка|приложение упало/i").count(),
    };
    // действие пользователя без пользователя: «Обновить» и хоткей R
    await page.keyboard.press("r");
    await sleep(900);
    out.A_missingUser.afterHotkeyR = {
        toasts: await page.locator('[data-sonner-toast], [role="status"], [role="alert"]').allInnerTexts(),
        text: (await page.evaluate(textOf)).slice(0, 200),
    };

    /* ── B. мок «БД пуста»: ни профиля, ни конфига пользователя ───────────────── */
    await mock({
        statuses: {
            "^/app-config/get$": 200,
            "^/user/find$": 200,
            "^/user-config/": 404,
            "^/rss/": 200,
            "^/feeds/": 200,
        },
        body: {
            "^/app-config/get$": { id: 1, appConfigPayload: { defaultUserId: null, daysForSetRead: 3, daysForCleanRssItems: 4, isSetClickedRssToRead: true } },
            "^/user/find$": [],
            "^/rss/list": [],
            "^/rss/unread-count": { unread: 0 },
            "^/feeds/": [],
        },
    });
    await page.goto(APP + "/", { waitUntil: "networkidle" });
    await sleep(2500);
    out.B_emptyDb = {
        text: await page.evaluate(textOf),
        requests: [...new Set(await page.evaluate(reqs))],
        errors: await page.evaluate(errs),
        uncaught: await page.evaluate(() => window.__h.uncaught),
        crash: await page.locator("text=/Something went wrong|Ошибка|приложение упало/i").count(),
    };
    await page.keyboard.press("r");
    await sleep(900);
    out.B_emptyDb.afterHotkeyR = {
        toasts: await page.locator('[data-sonner-toast], [role="status"], [role="alert"]').allInnerTexts(),
        requests: [...new Set(await page.evaluate(reqs))].filter((r) => /\/rss\/list|\/feeds/.test(r)),
    };
    // страница настроек на пустой БД
    await page.goto(APP + "/settings", { waitUntil: "networkidle" });
    await sleep(1500);
    out.B_emptyDb.settingsPage = {
        text: await page.evaluate(textOf),
        errors: await page.evaluate(errs),
    };

    /* ── возврат defaultUserId ────────────────────────────────────────────────── */
    await api("POST", "/app-config/save", { id: cfg.body.id, appConfigPayload: payload });
    out.realConfigAfter = (await api("GET", "/app-config/get")).body;
    return out;
});
