/**
 * DEF-31 (P3) — длинные имя/URL фида: обрезка без tooltip и горизонтальный скролл таблицы (кейс S9-23).
 *
 * Настройки: ячейки whitespace-nowrap без ширины — имя 95 символов и URL ~150 символов
 * растягивают таблицу до 2230 px в контейнере 1398 px (скролл внутри таблицы), `title`
 * ни на ячейке, ни на дочернем элементе; читалка: имя фида обрезано (`truncate`),
 * `title` нет — полного имени узнать нельзя.
 *
 * Кейсы (временный фид в профиле; колонка фидов и таблица настроек строятся из
 * user-config, поэтому записи и фикстура-сервер не нужны):
 *   A1 — читалка: у спана имени опции фида title = полное имя;
 *   A2 — настройки: у ячейки имени title = полное имя;
 *   A3 — настройки: у ячейки URL title = полный URL;
 *   A4 — настройки: таблица не переполняет контейнер (нет горизонтального скролла);
 *   B1 — страж: профиль идентичен после отката (волатильные поля планировщика —
 *        nextRunAt/lastOkAt/… — исключаются: планировщик меняет их в фоне каждый цикл);
 *   B2 — страж: uncaughtShown === 0.
 * До правки A1…A4 красные (title нет, таблица шире контейнера), B1…B2 зелёные.
 *
 * Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 → в finally
 * POST /user-config/save целиком. Вкладка читалки перезаписывает выбор в localStorage
 * (эффект rss-list.page) — прежний выбор снимается до goto и возвращается в finally.
 *
 * Запуск: node .e2e-fixtures/def31-long-feed-name.js
 *   (стенд: бэкенд :8080, Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-31";
const NAME = MARK + " " + "D".repeat(80); // 95 символов
const runId = Date.now().toString(36);
const URL =
  `http://127.0.0.1:8081/def31.xml?run=${runId}` +
  "&utm_source=harness&utm_medium=e2e&campaign=def31&payload=" + "U".repeat(50);

const uuid = () =>
  "hdef31-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

// Планировщик обновляет эти поля у живых фидов в фоне (nextRunAt меняется каждый
// цикл) — страж B1 обязан сравнивать профили без них, иначе он красный из-за
// фонового планировщика, а не из-за мутации харнеса.
const VOLATILE = new Set([
  "lastCheckedAt", "lastOkAt", "lastErrorAt", "lastErrorCode", "lastErrorParams",
  "lastErrorMessage", "fetchFailureCount", "nextRunAt", "nextRetryAt", "etag",
  "lastModified", "lastFetchedAt",
]);
const stripVolatile = (cfg) => {
  const copy = JSON.parse(JSON.stringify(cfg));
  for (const g of copy?.userConfigPayload?.groups ?? []) {
    for (const f of g.rssConfigs ?? []) {
      for (const k of Object.keys(f)) {
        if (VOLATILE.has(k)) delete f[k];
      }
    }
  }
  return copy;
};

run("def31-long-feed-name", async ({ page, diag }) => {
  const out = { nameLen: NAME.length, urlLen: URL.length, cases: [] };
  const feedUuid = uuid();

  const before = await api("GET", `/user-config/find/${USER_ID}`);
  if (before.status !== 200) {
    return { fatal: "config snapshot failed", before };
  }
  const original = before.body;

  const seeded = JSON.parse(JSON.stringify(original));
  seeded.userConfigPayload.groups[0].rssConfigs.push({
    uuid: feedUuid,
    name: NAME,
    url: URL,
    refreshCronExpression: "",
    refreshMinutes: null,
    cleanMinutes: null,
    icon: null,
  });
  out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;

  // Выбор в localStorage снимается ДО goto: эффект читалки перезаписывает его
  // после прихода данных (вкладка делит localStorage с вкладками пользователя).
  const selKey = `rss-reader:selection:${USER_ID}`;
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  const prevSel = await page.evaluate((k) => localStorage.getItem(k), selKey);

  try {
    await page.addInitScript(installPatch);

    // ── A1: читалка — title у спана имени фида ──────────────────────────────────
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      (mark) =>
        [...document.querySelectorAll("[role='listbox'][aria-label='Фиды'] [role='option']")]
          .some((o) => (o.textContent || "").includes(mark)),
      MARK,
      { timeout: 20000 },
    );
    await page.waitForTimeout(500);
    out.reader = await page.evaluate((mark) => {
      const rows = [...document.querySelectorAll("[role='listbox'][aria-label='Фиды'] [role='option']")]
        .filter((o) => (o.textContent || "").includes(mark));
      const row = rows[0];
      if (!row) return { found: false };
      // Самый глубокий спан, текст которого начинается с метки: FeedIcon при icon:null
      // рендерит span с первой буквой, поэтому внешний спан начинается с «HHARNESS…».
      const spans = [...row.querySelectorAll("span")].filter((s) => (s.textContent || "").startsWith(mark));
      const span = spans[spans.length - 1];
      return {
        found: true,
        title: span ? span.getAttribute("title") : null,
        truncated: span ? span.scrollWidth > span.clientWidth : null,
      };
    }, MARK);

    // ── A2/A3/A4: настройки — title у ячеек и переполнение таблицы ──────────────
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      (mark) =>
        [...document.querySelectorAll("[data-slot='table-row']")]
          .some((r) => (r.textContent || "").includes(mark)),
      MARK,
      { timeout: 20000 },
    );
    await page.waitForTimeout(500);
    out.settings = await page.evaluate((mark) => {
      const rows = [...document.querySelectorAll("[data-slot='table-row']")]
        .filter((r) => (r.textContent || "").includes(mark));
      const row = rows[0];
      if (!row) return { found: false };
      const cells = [...row.querySelectorAll("[data-slot='table-cell']")];
      const container = row.closest("[data-slot='table-container']");
      const table = container && container.querySelector("[data-slot='table']");
      return {
        found: true,
        nameTitle: cells[0] ? cells[0].getAttribute("title") : null,
        urlTitle: cells[1] ? cells[1].getAttribute("title") : null,
        containerPx: container ? container.clientWidth : null,
        tablePx: table ? table.scrollWidth : null,
      };
    }, MARK);

    out.diag = await diag();
  } finally {
    await api("POST", "/user-config/save", original);
    const after = await api("GET", `/user-config/find/${USER_ID}`);
    out.cleanup = {
      identical:
        JSON.stringify(stripVolatile(after.body)) === JSON.stringify(stripVolatile(original)),
    };
    await page.evaluate(
      ([k, v]) => {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      },
      [selKey, prevSel],
    );
  }

  out.cases = [
    {
      key: "A1 (читалка: у спана имени фида title = полное имя)",
      title: out.reader.title,
      expected: NAME,
      truncated: out.reader.truncated,
      pass: out.reader.found && out.reader.title === NAME,
    },
    {
      key: "A2 (настройки: у ячейки имени title = полное имя)",
      title: out.settings.nameTitle,
      expected: NAME,
      pass: out.settings.found && out.settings.nameTitle === NAME,
    },
    {
      key: "A3 (настройки: у ячейки URL title = полный URL)",
      title: out.settings.urlTitle,
      expected: URL,
      pass: out.settings.found && out.settings.urlTitle === URL,
    },
    {
      key: "A4 (настройки: таблица не переполняет контейнер)",
      containerPx: out.settings.containerPx,
      tablePx: out.settings.tablePx,
      pass:
        out.settings.found &&
        out.settings.tablePx !== null &&
        out.settings.tablePx <= out.settings.containerPx + 2,
    },
    {
      key: "B1 (страж: профиль идентичен после отката, без волатильных полей планировщика)",
      identical: out.cleanup.identical,
      pass: out.cleanup.identical,
    },
    {
      key: "B2 (страж: uncaughtShown === 0)",
      uncaughtShown: out.diag ? out.diag.uncaughtShown : -1,
      pass: !!out.diag && out.diag.uncaughtShown === 0,
    },
  ];

  return out;
});
