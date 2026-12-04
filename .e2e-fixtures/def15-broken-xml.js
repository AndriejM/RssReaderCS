/**
 * DEF-15 (P2) — битый XML считается успешной загрузкой: фид выглядит здоровым (кейсы S5-3, S9-1).
 *
 * rss-reader 3.12.0 не отдаёт ошибку разбора наружу: RssItemIterator.next() перехватывает
 * XMLStreamException, пишет её в свой лог и бросает NoSuchElementException. Обрезанный XML
 * приходил в RssLoaderService как пустой список, и загрузка считалась успехом:
 * ok:true, error:null, seen:0, lastOkAt обновлён, fetchFailureCount=0, бейдж «ОК».
 *
 * Сценарии харнеса (три временных фида с ручной загрузкой, фикстура-сервер на :8082):
 *   A1 — обрезанный XML: ok=false и error непустой (до правки — ok:true, error:null);
 *   A2 — в диагностике фида код PARSE_ERROR, а сообщение называет причину разбора;
 *   A3 — исправный, но пустой фид: код EMPTY_FEED (тоже не успех, но другой диагноз);
 *   A4 — контроль ложных срабатываний: исправный фид грузится как раньше
 *        (ok=true, added=1, lastErrorCode=null);
 *   A5 — бейдж фида в /settings стал «Ошибка» (до правки — «ОК»);
 *   A6 — контроль: у исправного фида счётчик неудачных загрузок не вырос.
 *
 * Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 → в finally
 * POST /user-config/save целиком; записи харнеса помечаются прочитанными;
 * фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def15-broken-xml.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, api, APP, installPatch } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-15";
const FIXTURE_PORT = 8082;
const ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;

const runId = Date.now().toString(36);

const FEEDS = [
  { key: "broken", path: "/def15-broken.xml" },
  { key: "empty", path: "/def15-empty.xml" },
  { key: "good", path: "/def15-good.xml" },
];
const uuid = (key) => `hdef15-${runId}-${key}`;
const name = (key) => `${MARK} ${key}`;

const CHANNEL_HEAD =
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK}</title>` +
  `<link>${ORIGIN}/</link><description>def15 fixture</description>`;

const FIXTURES = {
  // Обрезан ровно на середине <item>: prolog и <channel> открыты, закрытий нет.
  "/def15-broken.xml":
    `${CHANNEL_HEAD}<item><title>DEF15 BROKEN ${runId}</title>` +
    `<link>${ORIGIN}/b/${runId}</link><guid isPermaLink="false">def15-${runId}-broken</guid`,
  // Корректный RSS без единого <item>.
  "/def15-empty.xml": `${CHANNEL_HEAD}</channel></rss>`,
  "/def15-good.xml":
    `${CHANNEL_HEAD}<item><title>DEF15 GOOD ${runId}</title>` +
    `<link>${ORIGIN}/g/${runId}</link>` +
    `<guid isPermaLink="false">def15-${runId}-good</guid>` +
    `<description>harness def15</description></item></channel></rss>`,
};

async function harnessFeeds() {
  const feeds = await api("GET", `/feeds/${USER_ID}`);
  return Array.isArray(feeds.body) ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)) : [];
}

async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").includes(runId));
}

run("def15-broken-xml", async ({ page, keep }) => {
  const out = { runId, origin: ORIGIN, feeds: {}, refresh: {}, cases: [] };
  keep(out);

  const server = http.createServer((req, res) => {
    const path = (req.url || "").split("?")[0];
    const body = FIXTURES[path];
    if (!body) {
      res.writeHead(404).end("no fixture");
      return;
    }
    // Last-Modified/ETag не отдаём намеренно: каждый refresh обязан вернуть 200 и новое тело.
    res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" }).end(body);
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

    // ── подготовка: три фида, все «только вручную» — грузим сами, планировщик не мешает ──
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push(
      ...FEEDS.map((f) => ({
        uuid: uuid(f.key),
        name: name(f.key),
        url: `${ORIGIN}${f.path}`,
        refreshCronExpression: "",
        refreshMinutes: null,
        cleanMinutes: null,
        icon: null,
      }))
    );
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;

    for (const f of FEEDS) {
      const r = await api("POST", `/rss/refresh/${USER_ID}/${uuid(f.key)}`);
      out.refresh[f.key] = {
        status: r.status,
        ok: r.body && r.body.ok,
        error: r.body ? r.body.error : null,
        seen: r.body && r.body.seen,
        added: r.body && r.body.added,
      };
    }

    const dto = {};
    for (const f of await harnessFeeds()) dto[f.name.split(" ").pop()] = f;
    for (const key of Object.keys(dto)) {
      out.feeds[key] = {
        lastErrorCode: dto[key].lastErrorCode,
        lastErrorMessage: dto[key].lastErrorMessage,
        lastErrorAt: dto[key].lastErrorAt,
        lastOkAt: dto[key].lastOkAt,
        fetchFailureCount: dto[key].fetchFailureCount,
      };
    }
    out.items = (await harnessItems()).map((i) => i.title);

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

    const broken = out.refresh.broken;
    const empty = out.refresh.empty;
    const good = out.refresh.good;
    const badgeOf = (key) => (out.ui.find((r) => r.name.includes(name(key))) || {}).badge || "<нет строки>";

    out.cases = [
      {
        id: "A1",
        what: "обрезанный XML: загрузка не считается успешной, error непустой",
        expected: "ok=false, error != null",
        actual: broken ? { ok: broken.ok, error: broken.error } : null,
        ok: !!broken && broken.ok === false && !!broken.error,
      },
      {
        id: "A2",
        what: "в диагностике фида код PARSE_ERROR, сообщение называет причину",
        expected: "PARSE_ERROR + текст",
        actual: out.feeds.broken ? { code: out.feeds.broken.lastErrorCode, message: out.feeds.broken.lastErrorMessage } : null,
        ok: !!out.feeds.broken
          && out.feeds.broken.lastErrorCode === "PARSE_ERROR"
          && !!(out.feeds.broken.lastErrorMessage || "").trim(),
      },
      {
        id: "A3",
        what: "исправный, но пустой фид — код EMPTY_FEED (тоже не успех)",
        expected: "ok=false, EMPTY_FEED",
        actual: empty ? { ok: empty.ok, code: out.feeds.empty && out.feeds.empty.lastErrorCode } : null,
        ok: !!empty && empty.ok === false
          && !!out.feeds.empty && out.feeds.empty.lastErrorCode === "EMPTY_FEED",
      },
      {
        id: "A4",
        what: "контроль: исправный фид грузится как раньше и ошибкой не помечен",
        expected: "ok=true, added=1, lastErrorCode == null",
        actual: good ? { ok: good.ok, added: good.added, code: out.feeds.good && out.feeds.good.lastErrorCode } : null,
        ok: !!good && good.ok === true && good.added === 1
          && !!out.feeds.good && !out.feeds.good.lastErrorCode,
      },
      {
        id: "A5",
        what: "бейдж битого фида в /settings — «Ошибка»",
        expected: "Ошибка",
        actual: badgeOf("broken"),
        ok: badgeOf("broken") === "Ошибка",
      },
      {
        id: "A6",
        what: "контроль: у исправного фида счётчик неудачных загрузок не вырос",
        expected: "null или 0",
        actual: out.feeds.good ? out.feeds.good.fetchFailureCount : null,
        ok: !!out.feeds.good && (out.feeds.good.fetchFailureCount === null || out.feeds.good.fetchFailureCount === 0),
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
