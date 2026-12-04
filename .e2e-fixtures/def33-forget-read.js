/**
 * DEF-33 (P2) — «Забыть прочитанное» не сбрасывает статус записей (кейс S9-18).
 *
 * `DELETE /read-markers/{userId}` удалял только read-маркеры (ReadMarkerService.forget →
 * readMarkerRepository.deleteByUserId). Маркеры — память о прочитанном для дедупликации
 * (DEF-19), а лента (`GET /rss/list/…`) отдаёт лишь `status=NEW`, поэтому прочитанные
 * записи оставались скрытыми: тост «Отметки о прочитанном удалены.» есть, перечитка
 * списка есть, а в ленте ничего не меняется.
 *
 * Сценарии харнеса (временный фид в профиле, фикстура-сервер на :8082):
 *   A1 — статус прочитанных записей после «Забыть прочитанное» (GET /rss/rss/{id}): READ → NEW;
 *   A2 — записи вернулись в GET /rss/list/{userId};
 *   A3 — счётчик непрочитанных вырос ровно на число сброшенных записей;
 *   A4 — читалка: заголовки, которых до правки в колонке не было, появились;
 *   A5 — повторный «Забыть прочитанное» идемпотентен (200, статусы не испорчены);
 *   A6 — страховка от дублей: refresh фида после сброса не добавляет записи заново
 *        (дедупликация по sourceId жива, `added: 0`).
 *
 * Замер «до»/«после» — один и тот же харнес на разном коде бэкенда (§6 хендоффа 04.12):
 * `git stash push` правки → `mvn -q compile` → прогон → `out/def33-forget-read-before.json`.
 *
 * guid/link несут метку прогона <runId> — иначе read-маркеры прошлого прогона съедают
 * записи (§14.7). Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 →
 * в finally POST /user-config/save целиком; записи харнеса помечаются прочитанными;
 * фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def33-forget-read.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-33";
const FIXTURE_PORT = 8082;
const ITEMS = 4;
const READ_COUNT = 2;

const runId = Date.now().toString(36);
const guid = (n) => `def33-${runId}-A-${n}`;
const title = (n) => `DEF33-A item ${n}`;

function feedXml() {
  const items = [];
  for (let n = 1; n <= ITEMS; n++) {
    // pubDate — «только что», иначе записи уезжают за хвост колонки заголовков.
    const pub = new Date(Date.now() - n * 60000).toUTCString();
    items.push(
      `<item><title>${title(n)}</title>` +
      `<link>http://127.0.0.1:${FIXTURE_PORT}/t/${runId}/${n}</link>` +
      `<guid isPermaLink="false">${guid(n)}</guid>` +
      `<pubDate>${pub}</pubDate><description>harness def33 ${n}</description></item>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK} A</title>` +
    `<link>http://127.0.0.1:${FIXTURE_PORT}/</link><description>def33 fixture</description>` +
    items.join("\n") + `</channel></rss>`;
}

const FEEDS = { "/a.xml": feedXml() };

const uuid = () => "hdef33-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

/** Записи харнеса из GET /rss/list/{id} (rss_uuid — CHAR(36), правые пробелы → trim). */
async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").startsWith("DEF33-"));
}

const unread = async () => {
  const r = await api("GET", `/rss/unread-count/${USER_ID}`);
  return r.body && r.body.unread !== undefined ? r.body.unread : null;
};

run("def33-forget-read", async ({ page, mock, snap, keep }) => {
  const out = { runId, cases: [] };
  const feedUuid = uuid();
  keep(out);
  // Лог запросов (§14.7 п.1: мок — патч внутри страницы, никакого CDP Fetch).
  await page.addInitScript(installPatch);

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

  /** Читалка: сколько заголовков харнеса видно в колонке (видны только status=NEW). */
  const uiHeadlines = async (label) => {
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });
    await page.waitForTimeout(600);
    const shown = await page.evaluate(() => {
      const headlines = [...document.querySelectorAll("[role='listbox'][aria-label='Заголовки'] [role='option']")]
        .map((o) => o.textContent || "");
      const seen = {};
      for (let n = 1; n <= 4; n++) {
        seen[n] = headlines.filter((t) => t.includes(`DEF33-A item ${n}`)).length;
      }
      return seen;
    });
    return { label, shown, total: Object.values(shown).reduce((a, b) => a + b, 0) };
  };

  /** Пользовательский путь: /settings → «Забыть прочитанное» → «Забыть» в диалоге. */
  const forgetViaUi = async () => {
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    const trigger = page.getByRole("button", { name: /Забыть прочитанное|Forget read|Zapomnij przeczytane/ });
    await trigger.waitFor({ timeout: 15000 });
    await trigger.click();
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor({ timeout: 10000 });
    const texts = await dialog.evaluate((d) => ({
      title: (d.querySelector("[role='heading']") || {}).textContent || "",
      buttons: [...d.querySelectorAll("button")].map((b) => (b.textContent || "").trim()),
    }));
    const action = dialog.getByRole("button", { name: /^(Забыть|Forget|Забути|Zapomnij)$/ });
    await action.click();
    await dialog.waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    const reqs = await page.evaluate(() => (window.__h ? window.__h.reqs : []));
    return {
      dialog: texts,
      deleteReqs: reqs.filter((r) => r.m === "DELETE" && /read-markers/.test(r.p)).map((r) => ({ m: r.m, p: r.p, s: r.s })),
    };
  };

  try {
    // ── подготовка: фид A с записями, две из них помечены прочитанными ────────────────
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push({
      uuid: feedUuid,
      name: `${MARK} A`,
      url: `http://127.0.0.1:${FIXTURE_PORT}/a.xml`,
      refreshCronExpression: "",
      refreshMinutes: null,
      cleanMinutes: null,
      icon: null,
    });
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;
    const refreshed = await api("POST", `/rss/refresh/${USER_ID}/${feedUuid}`);
    out.refresh = { status: refreshed.status, ok: refreshed.body && refreshed.body.ok, seen: refreshed.body && refreshed.body.seen, added: refreshed.body && refreshed.body.added };

    const seededItems = await harnessItems();
    out.seeded = { items: seededItems.length, unread: await unread() };
    if (seededItems.length < ITEMS) {
      return { fatal: "fixture feed did not load", out };
    }

    const readIds = seededItems.slice(0, READ_COUNT).map((i) => i.id).sort((a, b) => a - b);
    out.readIds = readIds;
    out.markReadStatuses = [];
    for (const id of readIds) {
      out.markReadStatuses.push((await api("POST", `/rss/rss/${id}/mark-read`)).status);
    }

    const statusOf = async (id) => {
      const r = await api("GET", `/rss/rss/${id}`);
      return r.status === 200 ? r.body.status : `http ${r.status}`;
    };
    const inList = async () => (await harnessItems()).filter((i) => readIds.includes(i.id)).length;

    out.before = {
      statuses: await Promise.all(readIds.map(statusOf)),
      inList: await inList(),
      listTotal: (await harnessItems()).length,
      unread: await unread(),
    };
    out.beforeUi = await uiHeadlines("читалка до «Забыть прочитанное»");

    // ── действие: «Забыть прочитанное» через настройки ────────────────────────────────
    await mock({ logOnly: true });
    out.forgetUi = await forgetViaUi();

    out.after = {
      statuses: await Promise.all(readIds.map(statusOf)),
      inList: await inList(),
      listTotal: (await harnessItems()).length,
      unread: await unread(),
    };
    out.afterUi = await uiHeadlines("читалка после «Забыть прочитанное»");
    out.globalUnreadDelta = out.after.unread - out.before.unread;

    // ── A5: повторный «Забыть прочитанное» ────────────────────────────────────────────
    out.forgetAgain = await forgetViaUi();
    out.afterSecond = {
      statuses: await Promise.all(readIds.map(statusOf)),
      inList: await inList(),
      unread: await unread(),
    };

    // ── A6: refresh после сброса — дублей быть не должно ──────────────────────────────
    const again = await api("POST", `/rss/refresh/${USER_ID}/${feedUuid}`);
    out.reRefresh = {
      status: again.status,
      ok: again.body && again.body.ok,
      seen: again.body && again.body.seen,
      added: again.body && again.body.added,
      skipped: again.body && again.body.skipped,
      listTotal: (await harnessItems()).length,
    };

    out.cases = [
      {
        id: "A1",
        what: "статус прочитанных записей после «Забыть прочитанное» (READ → NEW)",
        expected: { before: "READ", after: "NEW" },
        actual: { before: out.before.statuses, after: out.after.statuses },
      },
      {
        id: "A2",
        what: "прочитанные записи вернулись в GET /rss/list",
        expected: { before: 0, after: READ_COUNT },
        actual: { before: out.before.inList, after: out.after.inList },
      },
      {
        // Сбрасываются ВСЕ прочитанные записи профиля, а не только записи харнеса,
        // поэтому глобальный дельт всегда больше READ_COUNT — проверяем нижнюю границу.
        id: "A3",
        what: "счётчик непрочитанных вырос не менее чем на число сброшенных записей",
        expected: `>= ${READ_COUNT}`,
        actual: out.globalUnreadDelta,
      },
      {
        id: "A4",
        what: "колонка заголовков: прочитанные записи появились (остальные и так видны)",
        expected: { before: ITEMS - READ_COUNT, after: ITEMS },
        actual: {
          before: out.beforeUi.total,
          after: out.afterUi.total,
          beforeShown: out.beforeUi.shown,
          afterShown: out.afterUi.shown,
        },
      },
      {
        id: "A5",
        what: "повторный «Забыть прочитанное» идемпотентен",
        expected: { statuses: ["NEW", "NEW"], inList: READ_COUNT },
        actual: { statuses: out.afterSecond.statuses, inList: out.afterSecond.inList },
      },
      {
        id: "A6",
        what: "refresh фида после сброса не добавляет дубли",
        expected: { added: 0, listTotal: out.after.listTotal },
        actual: { added: out.reRefresh.added, listTotal: out.reRefresh.listTotal },
      },
    ];
    out.diag = { settings: await snap("settings") };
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
