/**
 * DEF-23 (P3) — двойной клик по записи отправляет два одинаковых PUT set-status-read.
 *
 * Кейс S3-6: при isSetClickedRssToRead=true два быстрых клика по одной записи
 * шлют PUT /rss/rss/{id}/set-status-read дважды: select() проверяет
 * item.status !== 'READ' по устаревшему списку (invalidate() перечитывает ленту
 * только ПОСЛЕ await), поэтому второй клик видит тот же NEW и проходит мимо
 * in-flight-защиты, которой нет.
 *
 * Кейсы:
 *   A1 — на кликнувшую запись уходит ровно один PUT set-status-read (дефектный;
 *        до правки два);
 *   A2 — страж: запись действительно помечена прочитанной (PUT 200, записи нет
 *        в GET /rss/list/1 — правка не сломала штатный путь);
 *   B1 — страж: профиль не изменился (GET /user-config/find до и после идентичен);
 *   B2 — страж: uncaughtShown === 0;
 *   B3 — страж: очистка вернула запись в NEW (mark-unread отработал, стенд чист).
 * До правки A1 красный (2 PUT), A2…B3 зелёные.
 *
 * Харнес МУТИРУЕТ стенд (клик = пометка прочитанной), поэтому в finally возвращает
 * запись через POST /rss/rss/{id}/mark-unread (status NEW + снятие read-маркера —
 * тот же эндпоинт, что кнопка «Отметить непрочитанным» в панели контента) и
 * возвращает прежний выбор из localStorage (клик его меняет).
 *
 * Запуск: node .e2e-fixtures/def23-double-click.js   (стенд: бэкенд :8080, Vite :5173)
 */
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const PUT_RX = "/rss/rss/\\d+/set-status-read";

run("def23-double-click", async ({ page, diag }) => {
  const out = { cases: [] };

  // Дефектный путь включается только при isSetClickedRssToRead=true.
  const appConfig = await api("GET", "/app-config/get");
  if (!appConfig.body || appConfig.body.appConfigPayload?.isSetClickedRssToRead !== true) {
    return {
      fatal: "isSetClickedRssToRead не true — клик не помечает запись прочитанной",
      appConfigStatus: appConfig.status,
    };
  }

  // Снимок профиля для стража B1.
  const profileBefore = await api("GET", "/user-config/find");

  await page.addInitScript(installPatch);
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-rss-option-index="0"]', { timeout: 20000 });

  const selKey = `rss-reader:selection:${USER_ID}`;
  const prevSel = await page.evaluate((k) => localStorage.getItem(k), selKey);

  let itemId = null;
  try {
    // Двойной клик по первой записи ленты (все записи ленты — NEW).
    await page.dblclick('[data-rss-option-index="0"]');

    // Ждём, пока сядут ВСЕ PUT set-status-read (включая второй, если он есть):
    // polling таймером — rAF в фоновой вкладке не крутится (§7 сессии DEF-5).
    await page.waitForFunction(
      (rx) => {
        const puts = window.__h.reqs.filter((r) => r.m === "PUT" && new RegExp(rx).test(r.p));
        return puts.length > 0 && puts.every((r) => typeof r.s === "number" && r.s > 0);
      },
      PUT_RX,
      { timeout: 20000, polling: 500 },
    );
    await page.waitForTimeout(600); // запас на запоздавший второй PUT.

    const reqs = await page.evaluate(
      (rx) => window.__h.reqs.filter((r) => r.m === "PUT" && new RegExp(rx).test(r.p)),
      PUT_RX,
    );
    const ids = [...new Set(reqs.map((r) => Number(/\/rss\/rss\/(\d+)\//.exec(r.p)[1])))];
    itemId = ids[0] ?? null;
    out.put = { count: reqs.length, ids, statuses: reqs.map((r) => r.s) };

    out.cases.push({
      key: "A1 (двойной клик шлёт ровно один PUT set-status-read)",
      count: reqs.length,
      pass: reqs.length === 1 && ids.length === 1,
    });

    // A2: запись помечена прочитанной — пропала из ленты на сервере.
    const listAfter = await api("GET", `/rss/list/${USER_ID}`);
    const stillThere = Array.isArray(listAfter.body) && listAfter.body.some((it) => it.id === itemId);
    out.cases.push({
      key: "A2 (страж: запись помечена прочитанной — её нет в ленте)",
      itemId,
      stillThere,
      pass: itemId !== null && reqs.every((r) => r.s === 200) && !stillThere,
    });

    const profileAfter = await api("GET", "/user-config/find");
    out.cases.push({
      key: "B1 (страж: профиль не изменился)",
      identical: JSON.stringify(profileBefore.body) === JSON.stringify(profileAfter.body),
      pass: profileBefore.status === 200 && profileAfter.status === 200 &&
        JSON.stringify(profileBefore.body) === JSON.stringify(profileAfter.body),
    });

    const d = await diag();
    out.cases.push({
      key: "B2 (страж: uncaughtShown === 0)",
      uncaughtShown: d.uncaughtShown,
      pass: d.uncaughtShown === 0,
    });

    out.diag = d;
  } finally {
    // Возвращаем запись в NEW (status + read-маркер) и прежний выбор.
    if (itemId !== null) {
      const unread = await api("POST", `/rss/rss/${itemId}/mark-unread`);
      const restored = await api("GET", `/rss/rss/${itemId}`);
      out.cases.push({
        key: "B3 (страж: очистка вернула запись в NEW)",
        markUnreadStatus: unread.status,
        status: restored.body && restored.body.status,
        pass: unread.status === 200 && !!restored.body && restored.body.status === "NEW",
      });
    }
    await page.evaluate(
      ([k, v]) => {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      },
      [selKey, prevSel],
    );
  }

  return out;
});