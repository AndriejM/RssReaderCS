/**
 * DEF-30 (P3) — переименование фида не обновляет feedName у уже сохранённых записей
 * (кейс S9-9, дубль DEF-46).
 *
 * feedName денормализованно копируется в rss_item при загрузке (RssLoaderService.saveIfNew
 * → rss.getName()) и больше нигде не синхронизируется: uuid фида при переименовании
 * сохраняется, а подпись источника в карточках заголовков остаётся старой. Тот же
 * feedName используется и для иконки (rss-list.page.tsx:871).
 *
 * Сценарии харнеса (временные фиды в профиле, фикстура-сервер на :8082):
 *   A1 — переименование фида A: feedName его записей в GET /rss/list/1 (старое/новое);
 *   A2 — контроль: фид B не переименовывался — его feedName обязан остаться;
 *   A3 — ПРОЧИТАННАЯ запись фида A (её нет в /rss/list) — GET /rss/rss/{id}: правка не
 *        должна быть ограничена статусом NEW;
 *   A4 — читалка: подпись источника в колонке заголовков (старое/новое имя) и список
 *        фидов (он строится из конфига, там всегда новое имя);
 *   A5 — переименование в пустое имя: feedName не должен обнулиться (страховка);
 *   A6 — переименование фида без записей: запрос обязан пройти (200) и ничего не сломать.
 *
 * guid/link несут метку прогона <runId> — иначе read-маркеры прошлого прогона съедают
 * записи (§14.7). Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 →
 * в finally POST /user-config/save целиком; записи харнеса помечаются прочитанными;
 * фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def30-feed-name.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-30";
const FIXTURE_PORT = 8082;

const runId = Date.now().toString(36);
const guid = (feed, n) => `def30-${runId}-${feed}-${n}`;

const NAME = {
  A: `${MARK} A`,
  A_NEW: `${MARK} A renamed`,
  A_BLANK: "",
  B: `${MARK} B`,
  C: `${MARK} C`,
  C_NEW: `${MARK} C renamed`,
};

function feedXml(feed, count) {
  const items = [];
  for (let n = 1; n <= count; n++) {
    // pubDate — «только что», иначе записи уезжают за хвост колонки заголовков.
    const pub = new Date(Date.now() - n * 60000).toUTCString();
    items.push(
      `<item><title>DEF30-${feed} item ${n}</title>` +
      `<link>http://127.0.0.1:${FIXTURE_PORT}/t/${runId}/${feed}/${n}</link>` +
      `<guid isPermaLink="false">${guid(feed, n)}</guid>` +
      `<pubDate>${pub}</pubDate><description>harness def30 ${feed} ${n}</description></item>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK} ${feed}</title>` +
    `<link>http://127.0.0.1:${FIXTURE_PORT}/</link><description>def30 fixture</description>` +
    items.join("\n") + `</channel></rss>`;
}

const FEEDS = {
  "/a.xml": feedXml("A", 3),
  "/b.xml": feedXml("B", 2),
};

const uuid = () => "hdef30-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

/** Записи харнеса из GET /rss/list/{id} (rss_uuid — CHAR(36), правые пробелы → trim). */
async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").startsWith("DEF30-"));
}

const byFeed = (items, feedUuid) => items.filter((i) => (i.rssUuid || "").trim() === feedUuid);

const nameTally = (items) => {
  const tally = {};
  for (const i of items) {
    const key = i.feedName === null || i.feedName === undefined ? "<null>" : i.feedName;
    tally[key] = (tally[key] || 0) + 1;
  }
  return tally;
};

run("def30-feed-name", async ({ page }) => {
  const out = { runId, names: NAME, cases: [] };
  const ids = { A: uuid(), B: uuid(), C: uuid() };

  const server = http.createServer((req, res) => {
    const body = FEEDS[(req.url || "").split("?")[0]];
    if (!body) {
      res.writeHead(404).end("no fixture");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8" }).end(body);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(FIXTURE_PORT, "127.0.0.1", resolve));

  const before = await api("GET", `/user-config/find/${USER_ID}`);
  if (before.status !== 200) {
    server.close();
    return { fatal: "config snapshot failed", before };
  }
  const original = before.body;

  const feed = (key, name, url) => ({
    uuid: ids[key],
    name,
    url,
    refreshCronExpression: "",
    refreshMinutes: null,
    cleanMinutes: null,
    icon: null,
  });

  const refresh = async (key) => {
    const r = await api("POST", `/rss/refresh/${USER_ID}/${ids[key]}`);
    return {
      status: r.status,
      ok: r.body && r.body.ok,
      seen: r.body && r.body.seen,
      added: r.body && r.body.added,
      skipped: r.body && r.body.skipped,
    };
  };

  /** Конфиг-копия с другими именами фидов (uuid те же — это именно переименование). */
  const renamed = (base, patch) => {
    const next = JSON.parse(JSON.stringify(base));
    for (const g of next.userConfigPayload.groups) {
      for (const rss of g.rssConfigs || []) {
        if (patch[rss.uuid] !== undefined) {
          rss.name = patch[rss.uuid];
        }
      }
    }
    return next;
  };

  const snapshot = async (label) => {
    const items = await harnessItems();
    const feeds = await api("GET", `/feeds/${USER_ID}`);
    return {
      label,
      aItems: byFeed(items, ids.A).length,
      bItems: byFeed(items, ids.B).length,
      aFeedNames: nameTally(byFeed(items, ids.A)),
      bFeedNames: nameTally(byFeed(items, ids.B)),
      feedNamesInConfig: Array.isArray(feeds.body)
        ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)).map((f) => f.name).sort()
        : null,
    };
  };

  const ui = async (label) => {
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });
    await page.waitForTimeout(600);
    const r = await page.evaluate((mark) => {
      const headlines = [...document.querySelectorAll("[role='listbox'][aria-label='Заголовки'] [role='option']")]
        .map((o) => o.textContent || "");
      const feeds = [...document.querySelectorAll("[role='listbox'][aria-label='Фиды'] [role='option']")]
        .map((o) => o.textContent || "");
      const of = (s) => headlines.filter((t) => t.includes(s)).length;
      return {
        aOld: of(mark + " A ·"),
        aRenamed: of(mark + " A renamed ·"),
        b: of(mark + " B ·"),
        feedsOld: feeds.filter((t) => t.includes(mark + " A") && !t.includes("renamed")).length,
        feedsRenamed: feeds.filter((t) => t.includes(mark + " A renamed")).length,
      };
    }, MARK);
    return { label, ...r };
  };

  try {
    // ── подготовка: фиды A и B с записями + фид C без записей ──────────────────────
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push(
      feed("A", NAME.A, `http://127.0.0.1:${FIXTURE_PORT}/a.xml`),
      feed("B", NAME.B, `http://127.0.0.1:${FIXTURE_PORT}/b.xml`),
      feed("C", NAME.C, `http://127.0.0.1:${FIXTURE_PORT}/c.xml`)
    );
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;
    out.refresh = { A: await refresh("A"), B: await refresh("B") };
    out.seeded = await snapshot("после загрузки фидов");

    // A3: одна запись A становится прочитанной — её нет в /rss/list, проверяем напрямую.
    const readProbe = byFeed(await harnessItems(), ids.A)[0];
    out.readProbeId = readProbe ? readProbe.id : null;
    out.readProbeStatus = readProbe
      ? (await api("POST", `/rss/rss/${readProbe.id}/mark-read`)).status
      : null;
    out.beforeUi = await ui("читалка до переименования");

    // ── A1/A2/A3/A4: переименование фида A (uuid тот же) ───────────────────────────
    const withRename = renamed(seeded, { [ids.A]: NAME.A_NEW });
    out.renameStatus = (await api("POST", "/user-config/save", withRename)).status;
    out.afterRename = await snapshot("после переименования A");

    const readItem = out.readProbeId
      ? await api("GET", `/rss/rss/${out.readProbeId}`)
      : null;
    out.readItemFeedName = readItem && readItem.status === 200
      ? { status: readItem.status, feedName: readItem.body.feedName }
      : { status: readItem && readItem.status, feedName: "<нет ответа>" };
    out.afterRenameUi = await ui("читалка после переименования");

    // ── A5: переименование в пустое имя — feedName не должен обнулиться ────────────
    const withBlank = renamed(withRename, { [ids.A]: NAME.A_BLANK });
    out.blankStatus = (await api("POST", "/user-config/save", withBlank)).status;
    out.afterBlank = await snapshot("после переименования A в пустое имя");

    // ── A6: переименование фида без записей ────────────────────────────────────────
    const withCRename = renamed(withBlank, { [ids.C]: NAME.C_NEW });
    out.noItemsRenameStatus = (await api("POST", "/user-config/save", withCRename)).status;
    out.afterCRename = await snapshot("после переименования C (без записей)");

    out.cases = [
      {
        id: "A1",
        what: "feedName записей переименованного фида A в GET /rss/list",
        // Одна запись A помечена прочитанной (A3) и в /rss/list не попадает.
        expected: { [NAME.A_NEW]: out.seeded.aItems - 1 },
        actual: out.afterRename.aFeedNames,
      },
      {
        id: "A2",
        what: "feedName записей переименованного фида B (контроль)",
        expected: { [NAME.B]: out.seeded.bItems },
        actual: out.afterRename.bFeedNames,
      },
      {
        id: "A3",
        what: "feedName прочитанной записи фида A (GET /rss/rss/{id})",
        expected: NAME.A_NEW,
        actual: out.readItemFeedName,
      },
      {
        id: "A4",
        what: "колонка заголовков: подпись источника (старое имя должно уйти)",
        expected: { aOld: 0, aRenamed: out.seeded.aItems - 1 },
        actual: { before: out.beforeUi, after: out.afterRenameUi },
      },
      {
        id: "A5",
        what: "переименование в пустое имя не обнуляет feedName",
        expected: { [NAME.A_NEW]: out.seeded.aItems - 1 },
        actual: out.afterBlank.aFeedNames,
      },
      {
        id: "A6",
        what: "переименование фида без записей проходит",
        expected: 200,
        actual: out.noItemsRenameStatus,
      },
    ];
  } finally {
    const items = await harnessItems();
    const marks = await Promise.all(items.map((i) => api("POST", `/rss/rss/${i.id}/mark-read`)));
    await api("POST", "/user-config/save", original);
    const feeds = await api("GET", `/feeds/${USER_ID}`);
    out.cleanup = {
      itemsMarkedRead: marks.filter((m) => m.status === 200).length,
      itemsLeft: (await harnessItems()).length,
      feedsLeft: Array.isArray(feeds.body)
        ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)).length
        : -1,
      groupsLeft: (await api("GET", `/user-config/find/${USER_ID}`)).body.userConfigPayload.groups.length,
    };
    server.close();
  }

  return out;
});
