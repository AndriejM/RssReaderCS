/**
 * DEF-29 (P2) — удаление фида не удаляет его записи: осиротевшие rss_item остаются
 * в выдаче (кейс S9-10).
 *
 * Фид удаляется через «Удалить RSS-ленту» → POST /user-config/save (конфиг без этого
 * фида). Каскада в БД нет, поэтому записи фида переживают его: они попадают в общий
 * счётчик «Все фиды» и в колонку заголовков читалки, но недостижимы из UI — фильтра по
 * удалённому фиду уже нет. Отметки о прочтении (read_marker) тоже остаются.
 *
 * Сценарии харнеса (временные фиды в профиле, фикстура-сервер на :8082):
 *   A1 — фид DEL (3 записи) удалён: сколько его записей осталось в GET /rss/list/1;
 *   A2 — контроль: фид KEEP (2 записи) НЕ удалялся — его записи обязаны остаться;
 *   A3 — счётчик непрочитанного: осиротевшие записи накручивают «Все фиды»;
 *   A4 — колонка заголовков читалки: записи удалённого фида видны в списке «Все фиды»;
 *   M  — отметки о прочтении: у записи DEL проставлен read-маркер, фид удалён, затем
 *       заведён НОВЫЙ фид с тем же <guid> — если маркер выжил, запись будет пропущена
 *       (saveIfNew → isRead → added=0), если вычищена — добавлена (added=1);
 *   G  — удаление ГРУППЫ вместе с фидом (примечание к дефекту: «аналогично проверить
 *       удаление группы»).
 *
 * guid/link несут метку прогона <runId> — иначе read-маркеры прошлого прогона съедают
 * записи (isRead/saveIfNew не ограничены rssUuid).
 *
 * Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 → в finally
 * POST /user-config/save целиком; записи харнеса помечаются прочитанными; фикстура-
 * сервер закрывается. Читалка восстанавливает выбранный фид из localStorage — ставим
 * {feed:'__all__'}, иначе колонка считает только один фид.
 *
 * Запуск: node .e2e-fixtures/def29-orphan-items.js  (стенд: бэкенд :8080, Vite :5173)
 */
const http = require("http");
const { run, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-29";
const FIXTURE_PORT = 8082;

const runId = Date.now().toString(36);
const guid = (feed, n) => `def29-${runId}-${feed}-${n}`;

function feedXml(feed, count, titlePrefix, guidFeed) {
  const items = [];
  for (let n = 1; n <= count; n++) {
    // pubDate — «только что», иначе записи уезжают за хвост колонки заголовков (~200 последних).
    const pub = new Date(Date.now() - n * 60000).toUTCString();
    items.push(
      `<item><title>${titlePrefix} item ${n}</title>` +
      `<link>http://127.0.0.1:${FIXTURE_PORT}/t/${runId}/${feed}/${n}</link>` +
      `<guid isPermaLink="false">${guid(guidFeed || feed, n)}</guid>` +
      `<pubDate>${pub}</pubDate><description>harness def29 ${feed} ${n}</description></item>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK} ${feed}</title>` +
    `<link>http://127.0.0.1:${FIXTURE_PORT}/</link><description>def29 fixture</description>` +
    items.join("\n") + `</channel></rss>`;
}

const FEEDS = {
  "/del.xml": feedXml("DEL", 3, "DEF29-DEL"),
  "/keep.xml": feedXml("KEEP", 2, "DEF29-KEEP"),
  "/group.xml": feedXml("GRP", 2, "DEF29-GRP"),
  // Проба маркеров: тот же guid, что у первой записи удалённого фида DEL.
  "/again.xml": feedXml("AGAIN", 1, "DEF29-AGAIN", "DEL"),
};

const uuid = () => "hdef29-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

/** Записи харнеса из GET /rss/list/{id} (rss_uuid — CHAR(36), правые пробелы → trim). */
async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").startsWith("DEF29-"));
}

const byFeed = (items, feedUuid) => items.filter((i) => (i.rssUuid || "").trim() === feedUuid);

run("def29-orphan-items", async ({ page }) => {
  const out = { runId, cases: [] };
  const ids = { DEL: uuid(), KEEP: uuid(), GRP: uuid(), AGAIN: uuid() };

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
  const groupUuid = original.userConfigPayload.groups[0].uuid;

  const feed = (key, name, url) => ({
    uuid: ids[key],
    name: `${MARK} ${name}`,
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
      error: r.body ? r.body.error : null,
      seen: r.body && r.body.seen,
      added: r.body && r.body.added,
      skipped: r.body && r.body.skipped,
    };
  };

  const snapshot = async (label) => {
    const items = await harnessItems();
    const unread = await api("GET", `/rss/unread-count/${USER_ID}`);
    return {
      label,
      delItems: byFeed(items, ids.DEL).length,
      keepItems: byFeed(items, ids.KEEP).length,
      grpItems: byFeed(items, ids.GRP).length,
      againItems: byFeed(items, ids.AGAIN).length,
      delUnread: byFeed(items, ids.DEL).filter((i) => i.status !== "READ").length,
      unread: unread.body && unread.body.unread,
    };
  };

  const ui = async (label) => {
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });
    await page.waitForTimeout(600);
    const r = await page.evaluate(() => {
      const text = [...document.querySelectorAll("[role='listbox'][aria-label='Заголовки'] [role='option']")]
        .map((o) => o.textContent || "");
      const feeds = [...document.querySelectorAll("[role='listbox'][aria-label='Фиды'] [role='option']")]
        .map((o) => o.textContent || "");
      return {
        headlinesTotal: text.length,
        delInHeadlines: text.filter((s) => s.includes("DEF29-DEL item")).length,
        keepInHeadlines: text.filter((s) => s.includes("DEF29-KEEP item")).length,
        delFeedInList: feeds.filter((s) => s.includes("DEF29-DEL")).length,
        title: document.title,
      };
    });
    return { label, ...r };
  };

  try {
    // ── подготовка: два фида в первой группе + отдельная группа со своим фидом ─────
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push(
      feed("DEL", "DEF29-DEL", `http://127.0.0.1:${FIXTURE_PORT}/del.xml`),
      feed("KEEP", "DEF29-KEEP", `http://127.0.0.1:${FIXTURE_PORT}/keep.xml`)
    );
    seeded.userConfigPayload.groups.push({
      uuid: uuid(),
      name: `${MARK} group`,
      rssConfigs: [feed("GRP", "DEF29-GRP", `http://127.0.0.1:${FIXTURE_PORT}/group.xml`)],
    });
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;

    out.refresh = {
      DEL: await refresh("DEL"),
      KEEP: await refresh("KEEP"),
      GRP: await refresh("GRP"),
    };
    out.beforeDelete = await snapshot("до удаления фида");

    // Read-маркер на записи DEL: он переживает фид, если каскада нет (проба M).
    // Помечать нужно РОВНО ту запись, чей guid повторит /again.xml, — иначе проба
    // меряет отсутствие маркера, а не его сохранность.
    const probeSourceId = guid("DEL", 1);
    const probeItem = byFeed(await harnessItems(), ids.DEL).find((i) => i.sourceId === probeSourceId);
    out.markerProbeItem = probeSourceId;
    out.markReadStatus = probeItem
      ? (await api("POST", `/rss/rss/${probeItem.id}/mark-read`)).status
      : null;
    out.beforeDeleteUi = await ui("читалка до удаления");

    // ── A: удаление фида DEL — ровно тот же путь, что «Удалить RSS-ленту» в UI ─────
    const withoutDel = JSON.parse(JSON.stringify(seeded));
    withoutDel.userConfigPayload.groups[0].rssConfigs =
      withoutDel.userConfigPayload.groups[0].rssConfigs.filter((r) => r.uuid !== ids.DEL);
    out.deleteStatus = (await api("POST", "/user-config/save", withoutDel)).status;
    out.afterDelete = await snapshot("после удаления фида DEL");
    out.afterDeleteUi = await ui("читалка после удаления");

    // ── M: проба read-маркеров — новый фид с тем же guid, что у записи DEL-1 ────────
    const withAgain = JSON.parse(JSON.stringify(withoutDel));
    withAgain.userConfigPayload.groups[0].rssConfigs.push(
      feed("AGAIN", "DEF29-AGAIN", `http://127.0.0.1:${FIXTURE_PORT}/again.xml`)
    );
    out.againSaveStatus = (await api("POST", "/user-config/save", withAgain)).status;
    out.markerProbe = { guid: guid("DEL", 1), ...(await refresh("AGAIN")) };
    out.afterProbe = await snapshot("после пробы маркеров");

    // ── G: удаление группы вместе с её фидом ──────────────────────────────────────
    const withoutGroup = JSON.parse(JSON.stringify(withAgain));
    withoutGroup.userConfigPayload.groups =
      withoutGroup.userConfigPayload.groups.filter((g) => !g.rssConfigs.some((r) => r.uuid === ids.GRP));
    out.groupDeleteStatus = (await api("POST", "/user-config/save", withoutGroup)).status;
    out.afterGroupDelete = await snapshot("после удаления группы");

    out.feedsLeft = await api("GET", `/feeds/${USER_ID}`);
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
      groupsLeft: Array.isArray(original.userConfigPayload.groups)
        ? (await api("GET", `/user-config/find/${USER_ID}`)).body.userConfigPayload.groups.length
        : -1,
    };
    server.close();
  }

  return out;
});
