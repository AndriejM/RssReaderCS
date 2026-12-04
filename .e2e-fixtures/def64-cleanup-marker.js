/**
 * DEF-64 (P3) — джоба чистки удаляет строки без read-маркеров, и ближайший refresh
 * возвращает их в ленту непрочитанными (кейс S5-11, repro §23.5).
 *
 * DynamicScheduler.startCleaning (fixedDelay 15 мин, initialDelay 5 мин):
 *   setReadStatusForExpiredItems → deleteForExpiredItems (READ и старше daysForCleanRssItems)
 *   → cleanFeedsByMinutes (по cleanMinutes каждого фида).
 * Обе delete-ветки просто стирали строки. Память о записи держится на read-маркере,
 * маркера нет → saveIfNew на refresh не находит ни строки, ни маркера и ставит запись
 * заново со статусом NEW: unread и список «прыгают» каждые 15 минут.
 *
 * Сценарий харнеса (два временных фида, фикстура-сервер на :8082, refresh только ручной,
 * чтобы загрузку не сделал планировщик раньше времени):
 *   feed `clean` (cleanMinutes=60): AGED90 (90 мин) + FRESH (3 мин);
 *   feed `age`   (cleanMinutes=null): OLD10D (10 сут) — путь daysForSetRead/daysForCleanRssItems.
 *
 *   A1 — джоба удалила 90-минутную запись (cleanMinutes=60) — precondition;
 *   A2 — 3-минутная запись пережила чистку (контроль ложных срабатываний, DEF-62);
 *   A3 — 10-суточная запись удалена веткой daysForCleanRssItems — precondition;
 *   A4 — refresh после чистки НЕ добавляет вычищенное заново (added=0; до правки added=2);
 *   A5 — счётчик непрочитанного после этого refresh не вырос (до правки +2);
 *   A6 — выжившая запись по-прежнему не дублируется (skipped, added=0).
 *
 * Прогон джобы ждём поллингом ленты: отдельного эндпоинта чистки в бэкенде нет, а
 * `mvn -q compile` перезапускает стенд под devtools, поэтому первая волна — через ~5 мин
 * после компиляции (initialDelay), что и используется при замере «до»/«после».
 *
 * Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 → в finally
 * POST /user-config/save целиком; записи харнеса помечаются прочитанными; фикстура гасится.
 *
 * Запуск: node .e2e-fixtures/def64-cleanup-marker.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, api } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-64";
const FIXTURE_PORT = 8082;
const ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;
const POLL_MS = 15_000;
const WAIT_CLEAN_MS = 17 * 60_000;

const runId = Date.now().toString(36);
const uuid = (key) => `hdef64-${runId}-${key}`;
const name = (key) => `${MARK} ${key}`;
const idOf = (key) => `${runId}-${key}`;

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toUTCString();

/** pubDate считается заново на каждый ответ: возраст фикстуры обязан быть свежим на момент чистки. */
const feedXml = (feedKey, items) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK} ${feedKey}</title>` +
  `<link>${ORIGIN}/</link><description>def64 fixture</description>` +
  items
    .map(([tag, minutes]) =>
      `<item><title>DEF64 ${tag} ${runId}</title>` +
      `<link>${ORIGIN}/l/${runId}/${tag}</link>` +
      `<guid isPermaLink="false">${idOf(tag)}</guid>` +
      `<pubDate>${ago(minutes)}</pubDate>` +
      `<description>harness def64</description></item>`)
    .join("") +
  `</channel></rss>`;

const FEEDS = [
  { key: "clean", path: "/def64-clean.xml", cleanMinutes: 60, items: [["AGED90", 90], ["FRESH", 3]] },
  { key: "age", path: "/def64-age.xml", cleanMinutes: null, items: [["OLD10D", 10 * 1440]] },
];

const titleOf = (tag) => `DEF64 ${tag} ${runId}`;

async function harnessFeeds() {
  const feeds = await api("GET", `/feeds/${USER_ID}`);
  return Array.isArray(feeds.body) ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)) : [];
}

async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").includes(runId));
}

const titles = async () => (await harnessItems()).map((i) => i.title);

async function unread() {
  const r = await api("GET", `/rss/unread-count/${USER_ID}`);
  return r.body && typeof r.body.unread === "number" ? r.body.unread : null;
}

run("def64-cleanup-marker", async ({ keep }) => {
  const out = { runId, origin: ORIGIN, cases: [] };
  keep(out);

  const server = http.createServer((req, res) => {
    const path = (req.url || "").split("?")[0];
    const feed = FEEDS.find((f) => f.path === path);
    if (!feed) {
      res.writeHead(404).end("no fixture");
      return;
    }
    // Last-Modified/ETag не отдаём намеренно: каждый refresh обязан вернуть 200,
    // иначе 304 ничего не различит (§14.7 п.5).
    res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" })
      .end(feedXml(feed.key, feed.items));
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(FIXTURE_PORT, "127.0.0.1", resolve));

  const before = await api("GET", `/user-config/find/${USER_ID}`);
  if (before.status !== 200) {
    server.close();
    return { fatal: "config snapshot failed", before };
  }
  const original = before.body;

  try {
    // ── подготовка: два фида с ручной загрузкой, чтобы refresh делал только харнес ──
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push(
      ...FEEDS.map((f) => ({
        uuid: uuid(f.key),
        name: name(f.key),
        url: `${ORIGIN}${f.path}`,
        refreshCronExpression: "",
        refreshMinutes: null,
        cleanMinutes: f.cleanMinutes,
        icon: null,
      }))
    );
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;

    out.refreshSeed = {};
    for (const f of FEEDS) {
      out.refreshSeed[f.key] = (await api("POST", `/rss/refresh/${USER_ID}/${uuid(f.key)}`)).body;
    }
    out.seeded = await titles();

    // ── ждём прогон джобы чистки: вычищенные записи исчезают из ленты ─────────────
    const gone = async (tag) => !(await titles()).includes(titleOf(tag));
    const startedAt = Date.now();
    let waitedMs = null;
    for (;;) {
      if ((await gone("AGED90")) && (await gone("OLD10D"))) {
        waitedMs = Date.now() - startedAt;
        break;
      }
      if (Date.now() - startedAt > WAIT_CLEAN_MS) break;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    out.cleaning = {
      waitedMs,
      after: await titles(),
      aged90Gone: await gone("AGED90"),
      old10dGone: await gone("OLD10D"),
      freshGone: await gone("FRESH"),
    };

    // ── замер: ближайший refresh после чистки ─────────────────────────────────────
    out.unreadBeforeRefresh = await unread();
    out.refreshAfter = {};
    for (const f of FEEDS) {
      out.refreshAfter[f.key] = (await api("POST", `/rss/refresh/${USER_ID}/${uuid(f.key)}`)).body;
    }
    out.unreadAfterRefresh = await unread();
    out.afterRefresh = await titles();

    const added = Object.values(out.refreshAfter).reduce((sum, r) => sum + (r && r.added ? r.added : 0), 0);
    const unreadDelta =
      out.unreadBeforeRefresh != null && out.unreadAfterRefresh != null
        ? out.unreadAfterRefresh - out.unreadBeforeRefresh
        : null;
    const cleaned = out.cleaning;

    out.cases = [
      {
        id: "A1",
        what: "precondition: джоба удалила запись возрастом 90 мин при cleanMinutes=60",
        expected: "нет в ленте",
        actual: { aged90Gone: cleaned.aged90Gone, waitedMs: cleaned.waitedMs },
        ok: cleaned.aged90Gone === true,
      },
      {
        id: "A2",
        what: "3-минутная запись чистку пережила (ложных срабатываний нет)",
        expected: "есть в ленте",
        actual: { freshGone: cleaned.freshGone },
        ok: cleaned.freshGone === false,
      },
      {
        id: "A3",
        what: "precondition: 10-суточная запись удалена веткой daysForCleanRssItems",
        expected: "нет в ленте",
        actual: { old10dGone: cleaned.old10dGone },
        ok: cleaned.old10dGone === true,
      },
      {
        id: "A4",
        what: "refresh после чистки не добавляет вычищенные записи заново",
        expected: "added = 0",
        actual: { added, perFeed: out.refreshAfter, back: out.afterRefresh },
        ok: cleaned.aged90Gone && cleaned.old10dGone && added === 0,
      },
      {
        id: "A5",
        what: "счётчик непрочитанного после refresh не подскочил",
        expected: "дельта = 0",
        actual: {
          before: out.unreadBeforeRefresh,
          after: out.unreadAfterRefresh,
          delta: unreadDelta,
        },
        ok: unreadDelta === 0,
      },
      {
        id: "A6",
        what: "контроль: выжившая запись не задублирована (обычная дедупликация не сломана)",
        expected: "FRESH есть в ленте ровно один раз",
        actual: {
          freshCount: out.afterRefresh.filter((t) => t === titleOf("FRESH")).length,
          cleanSkipped: out.refreshAfter.clean ? out.refreshAfter.clean.skipped : null,
        },
        ok: out.afterRefresh.filter((t) => t === titleOf("FRESH")).length === 1,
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
