/**
 * DEF-63 (P2) — фид с невалидным cron и без `refreshMinutes` не планируется молча (кейс S5-8).
 *
 * DynamicScheduler.update: если cron валиден — CronTrigger; иначе при
 * refreshMinutes > 0 — scheduleWithFixedDelay; финальной else-ветки не было.
 * Комбинация «битый cron + refreshMinutes=null» не планировала ничего:
 * nextRunAt=null, задача не поставлена, ответ импорта ok:true, в UI бейдж «ОК» —
 * фид не обновляется никогда и ничем об этом не сообщает.
 *
 * Сценарии харнеса (три временных фида в профиле, фикстура-сервер на :8082):
 *   A1 — битый cron (`0 0 32 * *`, 5 полей) без интервала: в диагностике фида
 *        появился код INVALID_SCHEDULE (до правки — null);
 *   A2 — сообщение диагностики называет сам битый cron (пользователю понятно, что чинить);
 *   A3 — бейдж фида в /settings стал «Ошибка» (до правки — «Новый»);
 *   A4 — контроль ложных срабатываний: фид с валидным cron запланирован
 *        (nextRunAt != null) и ошибкой не помечен;
 *   A5 — контроль ложных срабатываний: фид «только вручную» (cron="" + minutes=null)
 *        не помечается ошибкой — это осознанный режим, а не дефект;
 *   A6 — диагностика планировщика не трогает счётчик неудачных загрузок
 *        (fetchFailureCount=0), иначе починенный cron попал бы в backoff.
 *
 * Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 → в finally
 * POST /user-config/save целиком; записи харнеса помечаются прочитанными;
 * фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def63-schedule-error.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, api, APP, installPatch } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-63";
const FIXTURE_PORT = 8082;
const ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;

const runId = Date.now().toString(36);
const guid = (tag) => `def63-${runId}-${tag}`;

const FEEDS = [
  { key: "bad", cron: "0 0 32 * *", minutes: null },
  { key: "good", cron: "0 * * * * *", minutes: null },
  { key: "manual", cron: "", minutes: null },
];
const uuid = (key) => `hdef63-${runId}-${key}`;
const name = (key) => `${MARK} ${key}`;

const FEED_XML =
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK}</title>` +
  `<link>${ORIGIN}/</link><description>def63 fixture</description>` +
  `<item><title>DEF63 ITEM ${runId}</title>` +
  `<link>${ORIGIN}/t/${runId}</link>` +
  `<guid isPermaLink="false">${guid("item")}</guid>` +
  `<description>harness def63</description></item>` +
  `</channel></rss>`;

async function harnessFeeds() {
  const feeds = await api("GET", `/feeds/${USER_ID}`);
  return Array.isArray(feeds.body) ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)) : [];
}

async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").includes(runId));
}

run("def63-schedule-error", async ({ page }) => {
  const out = { runId, origin: ORIGIN, feeds: {}, cases: [] };

  const server = http.createServer((req, res) => {
    const path = (req.url || "").split("?")[0];
    if (path !== "/def63.xml") {
      res.writeHead(404).end("no fixture");
      return;
    }
    // Last-Modified/ETag не отдаём намеренно: каждый refresh обязан вернуть 200.
    res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" }).end(FEED_XML);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(FIXTURE_PORT, "127.0.0.1", resolve));

  const before = await api("GET", `/user-config/find/${USER_ID}`);
  if (before.status !== 200) {
    server.close();
    return { fatal: "config snapshot failed", before };
  }
  const original = before.body;

  try {
    await page.addInitScript(installPatch);

    // ── подготовка: три фида с разной конфигурацией обновления ────────────────────
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push(
      ...FEEDS.map((f) => ({
        uuid: uuid(f.key),
        name: name(f.key),
        url: `${ORIGIN}/def63.xml`,
        refreshCronExpression: f.cron,
        refreshMinutes: f.minutes,
        cleanMinutes: null,
        icon: null,
      }))
    );
    // POST /user-config/save сам вызывает startSchedulersForCurrentUser (UserFacadeService),
    // поэтому перепланирование происходит в этом же запросе — отдельный триггер не нужен.
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;

    const dto = {};
    for (const f of await harnessFeeds()) dto[f.name.split(" ").pop()] = f;
    for (const key of Object.keys(dto)) {
      out.feeds[key] = {
        refreshCronExpression: dto[key].refreshCronExpression,
        refreshMinutes: dto[key].refreshMinutes,
        nextRunAt: dto[key].nextRunAt,
        lastErrorCode: dto[key].lastErrorCode,
        lastErrorMessage: dto[key].lastErrorMessage,
        lastErrorAt: dto[key].lastErrorAt,
        fetchFailureCount: dto[key].fetchFailureCount,
      };
    }

    // ── UI: бейдж здоровья фида в /settings (первая группа развёрнута по умолчанию) ──
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-slot='accordion-trigger']", { timeout: 20000 });
    await page.waitForSelector("table tbody tr", { timeout: 20000 });
    await page.waitForTimeout(800);

    out.ui = await page.evaluate((mark) => {
      const rows = [...document.querySelectorAll("table tbody tr")].filter((tr) =>
        (tr.cells?.[0]?.textContent || "").includes(mark)
      );
      return rows.map((tr) => {
        const badge = tr.querySelector("[data-slot='badge']") || tr.querySelector("td:nth-child(4) span");
        return { name: tr.cells?.[0]?.textContent || "", badge: badge ? badge.textContent.trim() : "<нет бейджа>" };
      });
    }, MARK);

    // Текст диагностики читаем из DTO (A2): Radix-тултип под автоматизацией не
    // открывается по hover (проверено — [role=tooltip] не появляется), поэтому
    // меркой «сообщение дошло до пользователя» служит именно бейдж (A3).

    const bad = out.feeds.bad;
    const good = out.feeds.good;
    const manual = out.feeds.manual;
    const badgeOf = (key) => (out.ui.find((r) => r.name.includes(name(key))) || {}).badge || "<нет строки>";

    out.cases = [
      {
        id: "A1",
        what: "битый cron без интервала: в диагностике фида код INVALID_SCHEDULE",
        expected: "INVALID_SCHEDULE",
        actual: bad ? bad.lastErrorCode : null,
        ok: !!bad && bad.lastErrorCode === "INVALID_SCHEDULE",
      },
      {
        id: "A2",
        what: "сообщение диагностики называет битый cron",
        expected: "содержит '0 0 32 * *'",
        actual: bad ? bad.lastErrorMessage : null,
        ok: !!bad && (bad.lastErrorMessage || "").includes("0 0 32 * *"),
      },
      {
        id: "A3",
        what: "бейдж фида в /settings — «Ошибка»",
        expected: "Ошибка",
        actual: badgeOf("bad"),
        ok: badgeOf("bad") === "Ошибка",
      },
      {
        id: "A4",
        what: "валидный cron запланирован и ошибкой не помечен",
        expected: "nextRunAt != null, lastErrorCode == null",
        actual: good ? { nextRunAt: good.nextRunAt, lastErrorCode: good.lastErrorCode } : null,
        ok: !!good && !!good.nextRunAt && !good.lastErrorCode,
      },
      {
        id: "A5",
        what: "фид «только вручную» (cron=\"\" + minutes=null) ошибкой не помечен",
        expected: "lastErrorCode == null",
        actual: manual ? manual.lastErrorCode : null,
        ok: !!manual && !manual.lastErrorCode,
      },
      {
        id: "A6",
        what: "диагностика планировщика не трогает счётчик неудачных загрузок",
        expected: "null или 0 (не вырос)",
        actual: bad ? bad.fetchFailureCount : null,
        ok: !!bad && (bad.fetchFailureCount === null || bad.fetchFailureCount === 0),
      },
    ];
  } finally {
    const items = await harnessItems();
    const marks = await Promise.all(items.map((i) => api("POST", `/rss/rss/${i.id}/mark-read`)));
    await api("POST", "/user-config/save", original);
    out.cleanup = {
      itemsMarkedRead: marks.filter((m) => m.status === 200).length,
      itemsLeft: (await harnessItems()).length,
      feedsLeft: (await harnessFeeds()).length,
      groupsLeft: (await api("GET", `/user-config/find/${USER_ID}`)).body.userConfigPayload.groups.length,
    };
    server.close();
  }

  return out;
});
