/**
 * DEF-2 (P3) — предупреждения роутера на "/" и HydrateFallback (кейс S0-5).
 *
 * Наблюдение S0-5: при входе через "/" консоль даёт 2× "Matched leaf route at
 * location "/" does not have an element or Component" + 1× "No HydrateFallback
 * element provided to render during initial hydration". Причина в router.tsx:
 * HOME-маршрут (`path: "/"`) — listок с одним loader-редиректом, без
 * element/Component/lazy (отсюда leaf-предупреждение) и без HydrateFallback
 * (отсюда предупреждение о фолбэке при первой гидрации, пока loader ещё не
 * отработал). Редирект "/" → "/rss-list" при этом работает.
 *
 * Замер (read-only, профиль не мутирует): открываем "/" и ловим console
 * warn/error через CDP, ждём редирект на /rss-list и считаем оба текста.
 *   A1 — нет предупреждений "Matched leaf route ... does not have an element";
 *        до правки FAIL (2+), после — PASS (0);
 *   A2 — нет предупреждений "No HydrateFallback element provided";
 *        до правки FAIL (1), после — PASS (0);
 *   B1 — страж: редирект "/" → "/rss-list" сработал (final url === /rss-list);
 *   B2 — страж: нет необработанных реджекций (uncaughtShown === 0).
 *
 * До правки: A1/A2 FAIL, B1/B2 зелёные. После правки: все PASS.
 *
 * Запуск: node .e2e-fixtures/def2-router-warnings.js  (стенд: бэкенд :8080,
 * Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, APP } = require("./harness");

run("def2-router-warnings", async ({ page, consoleLines }) => {
  const out = { cases: [] };

  await page.addInitScript(installPatch);
  await page.goto(APP + "/", { waitUntil: "domcontentloaded" });

  // HOME-редирект клиентский (loader → redirect), URL доезжает до /rss-list.
  await page.waitForURL(/\/rss-list/, { timeout: 20000 });
  // Даём консоли дослаться (события CDP асинхронны) и странице осесть.
  await page.waitForTimeout(1500);

  const leaf = consoleLines.filter((l) => l.includes("Matched leaf route"));
  const hydrate = consoleLines.filter((l) => l.includes("HydrateFallback"));

  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    dom: document.getElementsByTagName("*").length,
    uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
  }));
  out.leafWarnings = leaf;
  out.hydrateWarnings = hydrate;
  out.consoleTail = consoleLines.slice(-12);

  out.cases = [
    {
      id: "A1",
      what: "нет предупреждений «Matched leaf route ... does not have an element» на /",
      expected: "0 предупреждений",
      actual: leaf.length,
      ok: leaf.length === 0,
    },
    {
      id: "A2",
      what: "нет предупреждений «No HydrateFallback element provided» на /",
      expected: "0 предупреждений",
      actual: hydrate.length,
      ok: hydrate.length === 0,
    },
    {
      id: "B1",
      what: "редирект / → /rss-list сработал (страж)",
      expected: "final url === /rss-list",
      actual: out.diag.url,
      ok: out.diag.url === "/rss-list",
    },
    {
      id: "B2",
      what: "нет необработанных реджекций (страж)",
      expected: "uncaughtShown === 0",
      actual: out.diag.uncaughtShown,
      ok: out.diag.uncaughtShown === 0,
    },
  ];

  return out;
});
