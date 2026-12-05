/**
 * DEF-1 (P3) — GET /favicon.ico → 404 при каждой загрузке страницы (кейс S0-5).
 *
 * В index.html нет <link rel="icon">, в public/ фавикона нет, поэтому браузер на каждой
 * навигации сам запрашивает /favicon.ico, сервер отвечает 404, и консоль (которая по
 * ожиданию кейса должна быть чистой) получает шум о недоступном ресурсе.
 *
 * Замеры (read-only, профиль не мутирует):
 *   B1 — на странице объявлен link[rel~=icon], и его href реально грузится (200, image);
 *   B2 — статус файла /favicon.ico через fetch(cache:'no-store'): это и есть «фактически»
 *        карточки дефекта (404). До правки FAIL (404), после — PASS (200);
 *   B3 — браузер не делает собственный запрос /favicon.ico при загрузке страницы
 *        (страж: счётчик request/response-событий. До правки тоже 0 — Chrome не тянет
 *        иконку фоновой вкладки, поэтому кейс не красный, а только не регрессионный);
 *   B4 — в консоли загрузки нет строк про favicon (страж; сетевые ошибки браузера в
 *        page.on('console') не попадают, поэтому кейс зелёный и до, и после).
 *
 * До правки: B1 FAIL (ссылок 0), B2 FAIL (404), B3/B4 — страховки, зелёные.
 * После правки: все PASS.
 *
 * Запуск: node .e2e-fixtures/def1-favicon.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const { run, installPatch, APP } = require("./harness");

run("def1-favicon", async ({ page, consoleLines }) => {
  const out = { cases: [] };

  const faviconEvents = [];
  page.on("request", (r) => {
    if (/favicon\.ico(\?|$)/.test(r.url())) faviconEvents.push({ phase: "request", url: r.url() });
  });
  page.on("response", (r) => {
    if (/favicon\.ico(\?|$)/.test(r.url())) faviconEvents.push({ phase: "response", status: r.status(), url: r.url() });
  });

  await page.addInitScript(installPatch);
  await page.goto(APP + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[role='listbox'][aria-label='Фиды'] [role='option']", { timeout: 20000 });
  await page.waitForTimeout(1500); // браузер просит фавикон после DOM; даём время

  // B1 — объявленные иконки и загрузка каждой.
  const icons = await page.evaluate(() =>
    [...document.querySelectorAll('link[rel~="icon"]')].map((l) => ({
      rel: l.getAttribute("rel"),
      href: l.getAttribute("href"),
      type: l.getAttribute("type"),
    }))
  );
  const iconLoads = [];
  for (const ic of icons) {
    if (!ic.href) continue;
    iconLoads.push(
      await page.evaluate(async (href) => {
        const res = await fetch(href, { cache: "no-store" });
        return { href, status: res.status, ct: res.headers.get("content-type") || "" };
      }, ic.href)
    );
  }

  // B2 — статус и тип самого файла (собственный «фактически» карточки DEF-1).
  const faviconProbe = await page.evaluate(async () => {
    const res = await fetch("/favicon.ico", { cache: "no-store" });
    return { status: res.status, ct: res.headers.get("content-type") || "" };
  });

  const faviconConsoleNoise = consoleLines.filter((l) => /favicon/i.test(l));

  out.icons = icons;
  out.iconLoads = iconLoads;
  out.faviconEvents = faviconEvents;
  out.faviconProbe = faviconProbe;
  out.faviconConsoleNoise = faviconConsoleNoise;
  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    dom: document.getElementsByTagName("*").length,
  }));

  out.cases = [
    {
      id: "B1",
      what: "страница объявляет иконку, и она грузится (200, image)",
      expected: "≥1 link[rel~=icon], все href отвечают 200 c image/*",
      actual: { declared: icons.length, loads: iconLoads },
      ok:
        icons.length > 0 &&
        iconLoads.length === icons.length &&
        iconLoads.every((x) => x.status === 200 && /image|svg/i.test(x.ct)),
    },
    {
      id: "B2",
      what: "файл /favicon.ico отвечает 200 (собственный «фактически» карточки DEF-1)",
      expected: "200 c image/*",
      actual: faviconProbe,
      ok: faviconProbe.status === 200 && /image|x-icon/i.test(faviconProbe.ct),
    },
    {
      id: "B3",
      what: "браузер не делает собственный запрос /favicon.ico (страж)",
      expected: "0 событий request/response на /favicon.ico",
      actual: faviconEvents.length,
      ok: faviconEvents.length === 0,
    },
    {
      id: "B4",
      what: "консоль загрузки без шума про favicon (страж)",
      expected: "0 строк с favicon",
      actual: faviconConsoleNoise,
      ok: faviconConsoleNoise.length === 0,
    },
  ];

  return out;
});
