/**
 * DEF-5 (P3) — GET /rss/unread-count/{userId} вызывается дважды при первой загрузке.
 *
 * Кейсы S0-6/S6-3 (журнал, карточка DEF-5 в §9.2): в цикле первой загрузки бэкенд
 * получает два одинаковых запроса счётчика непрочитанных вместо одного.
 * Гипотеза корня: в dev-сборке ленивый модуль /rss-list грузится медленнее, чем
 * app-config/get, поэтому RssListPage монтируется уже с userId=1; StrictMode
 * дважды вызывает эффект при монтировании (effect → cleanup → effect), и
 * немедленный fetch в useUnreadBadge уходит дважды.
 *
 * Кейсы:
 *   A1 — в первом цикле ровно один запрос /rss/unread-count/{userId} (дефектный;
 *        до правки красный: 2 запроса);
 *   B1 — страж: document.title соответствует count из API (запрос реально ушёл
 *        и применён);
 *   B2 — страж: в первом цикле нет ДРУГИХ дублей путей (unread-count исключён —
 *        это работа A1);
 *   B3 — страж: нет unhandled rejection (uncaughtShown === 0);
 *   B4 — страж: опрос раз в 60 с жив — второй запрос приходит сам (до правки
 *        и после; защита от «фикса», который убил бы polling).
 *
 * Харнес READ-ONLY: только открывает вкладку, ничего не кликает и не мутирует.
 * Вкладка своя, закрывается в finally (harness.run).
 *
 * Запуск: node .e2e-fixtures/def5-unread-dup.js   (стенд: бэкенд :8080, Vite :5173)
 */
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const UNREAD_RX = /^\/rss\/unread-count\//;

run("def5-unread-dup", async ({ page, diag }) => {
  const out = { cases: [] };

  // Ожидаемый title — из живого API (страж B1).
  const uc = await api("GET", `/rss/unread-count/${USER_ID}`);
  const unread = uc.status === 200 && uc.body ? uc.body.unread : null;
  const expectedTitle =
    unread === null
      ? null
      : unread > 99
        ? "(99+) RssReader"
        : unread > 0
          ? `(${unread}) RssReader`
          : "RssReader";
  out.expectedTitle = expectedTitle;

  await page.addInitScript(installPatch);
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });
  // Дать первому циклу завершиться (первый тик интервала — через 60 с, далеко).
  await page.waitForTimeout(1500);

  const m = await page.evaluate((unreadRxSource) => {
    const unreadRx = new RegExp(unreadRxSource);
    const unreadReqs = window.__h.reqs
      .filter((r) => unreadRx.test(r.p))
      .map((r) => ({ m: r.m, p: r.p, s: r.s, t: r.t }));
    const counts = {};
    for (const r of window.__h.reqs) counts[r.p] = (counts[r.p] || 0) + 1;
    const dupPaths = Object.entries(counts)
      .filter(([p, n]) => n > 1 && !unreadRx.test(p))
      .map(([p, n]) => `${p} ×${n}`);
    return {
      unreadReqs,
      dupPaths,
      title: document.title,
      uncaughtShown: window.__h.uncaughtShown,
    };
  }, UNREAD_RX.source);

  out.unreadReqs = m.unreadReqs;
  out.dupPaths = m.dupPaths;
  out.title = m.title;

  out.cases.push({
    key: "A1 (первый цикл: ровно один unread-count)",
    count: m.unreadReqs.length,
    times: m.unreadReqs.map((r) => r.t),
    pass: m.unreadReqs.length === 1,
  });
  out.cases.push({
    key: "B1 (страж: title соответствует count из API)",
    title: m.title,
    pass: expectedTitle !== null && m.title === expectedTitle,
  });
  out.cases.push({
    key: "B2 (страж: нет других дублей путей в первом цикле)",
    dupPaths: m.dupPaths,
    pass: m.dupPaths.length === 0,
  });
  out.cases.push({
    key: "B3 (страж: нет unhandled rejection)",
    uncaughtShown: m.uncaughtShown,
    pass: m.uncaughtShown === 0,
  });

  // B4: опрос жив — ждём ВТОРОЙ запрос (тикет интервала 60 с; вкладка фоновая,
  // поэтому таймаут с запасом и polling вместо rAF).
  try {
    await page.waitForFunction(
      (rxSource) =>
        window.__h.reqs.filter((r) => new RegExp(rxSource).test(r.p)).length >= 2,
      UNREAD_RX.source,
      { timeout: 130_000, polling: 2000 },
    );
    out.cases.push({ key: "B4 (страж: polling через 60 с жив)", pass: true });
  } catch {
    out.cases.push({ key: "B4 (страж: polling через 60 с жив)", pass: false, timeout: true });
  }

  out.diag = await diag();
  return out;
});
