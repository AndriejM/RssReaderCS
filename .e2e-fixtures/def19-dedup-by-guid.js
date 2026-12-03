/**
 * DEF-19 (P2) — дедупликация записей идёт по `link`, а не по `guid`.
 *
 * Сценарии OBS-1 / S5-2: фид из 40 item'ов с РАЗНЫМИ <guid>, но ОДИНАКОВЫМ <link>
 * (форумный тред, рассылка) сохраняет 1 запись: {seen:40, skipped:40, added:0/1}.
 * Ожидалось: guid уникальны → это разные записи, все 40 должны попасть в ленту.
 *
 * Харнес поднимает СВОЙ фикстура-сервер на :8082 (в процессе Node, в finally
 * закрывается) и заводит два временных фида в первой группе профиля:
 *   A — 40 item, guid def19-<run>-1..40, у всех один и тот же link;
 *   C — контроль: те же 40 guid, но уникальные link (после правки обязан дать
 *       added=40 и до правки — тоже, то есть фид парсится и лимиты не при чём).
 * Замеры:
 *   A1 — первый refresh фида A: added/skipped/seen + сколько записей фида в GET /rss/list;
 *   A2 — повторный refresh фида A: дедуп по guid обязан остаться (added=0, skipped=40);
 *   C1 — refresh фида C: added=40 (контроль, не должен сломаться от правки);
 *   UI — сколько записей «DEF19-A item» видно в колонке заголовков читалки.
 * Уборка: записи харнеса помечаются прочитанными (POST /rss/rss/{id}/mark-read —
 * путь С ДВОЙНЫМ /rss), профиль возвращается целиком, непрочитанное восстанавливается.
 * guid и link содержат <run> — метку прогона, чтобы read-маркеры прошлого прогона
 * не съедали записи (isRead/remove не ограничены rssUuid).
 *
 * Запуск: node .e2e-fixtures/def19-dedup-by-guid.js   (стенд: бэкенд :8080, Vite :5173)
 */
const http = require("http");
const { run, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-19";
const FIXTURE_PORT = 8082;
const ITEMS = 40;

const runId = Date.now().toString(36);
const guid = (feed, n) => `def19-${runId}-${feed}-${n}`;
const linkOf = (feed, n, sameLink) =>
  sameLink ? `http://127.0.0.1:${FIXTURE_PORT}/t/${runId}/${feed}/thread`
           : `http://127.0.0.1:${FIXTURE_PORT}/t/${runId}/${feed}/item-${n}`;

function feedXml(feed, sameLink) {
  const items = [];
  for (let n = 1; n <= ITEMS; n++) {
    // pubDate — «только что», иначе записи уезжают за хвост списка читалки
    // (колонка заголовков на стенде показывает ~200 последних).
    const pub = new Date(Date.now() - n * 60000).toUTCString();
    items.push(
      `<item><title>DEF19-${feed} item ${n}</title>` +
      `<link>${linkOf(feed, n, sameLink)}</link>` +
      `<guid isPermaLink="false">${guid(feed, n)}</guid>` +
      `<pubDate>${pub}</pubDate><description>harness def19 ${feed} ${n}</description></item>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK} ${feed}</title>` +
    `<link>http://127.0.0.1:${FIXTURE_PORT}/</link><description>def19 fixture</description>` +
    items.join("\n") + `</channel></rss>`;
}

const FEEDS = {
  "/same-link.xml": feedXml("A", true),
  "/unique-links.xml": feedXml("C", false),
};

const uuid = () => "hdef19-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  return Array.isArray(list.body) ? list.body.filter((i) => (i.title || "").startsWith("DEF19-")) : [];
}

run("def19-dedup-by-guid", async ({ page }) => {
  const out = { runId, cases: [] };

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
  const mutated = JSON.parse(JSON.stringify(original));
  const group = mutated.userConfigPayload.groups[0];
  const unreadBefore = await api("GET", `/rss/unread-count/${USER_ID}`);

  const ids = { A: uuid(), C: uuid() };
  try {
    for (const [key, url] of [["A", `http://127.0.0.1:${FIXTURE_PORT}/same-link.xml`],
                              ["C", `http://127.0.0.1:${FIXTURE_PORT}/unique-links.xml`]]) {
      group.rssConfigs.push({
        uuid: ids[key],
        name: `${MARK} ${key}`,
        url,
        refreshCronExpression: "",
        refreshMinutes: null,
        cleanMinutes: null,
        icon: null,
      });
    }
    out.saveStatus = (await api("POST", "/user-config/save", mutated)).status;

    const refresh = async (key) => {
      const r = await api("POST", `/rss/refresh/${USER_ID}/${ids[key]}`);
      const stored = await api("GET", `/rss/list/${USER_ID}`);
      // rss_uuid в БД — CHAR(36): короткие id возвращаются с правыми пробелами.
      const mine = Array.isArray(stored.body)
        ? stored.body.filter((i) => (i.rssUuid || "").trim() === ids[key])
        : [];
      return {
        status: r.status,
        ok: r.body && r.body.ok,
        busy: r.body && r.body.busy,
        error: r.body ? r.body.error : null,
        seen: r.body && r.body.seen,
        added: r.body && r.body.added,
        skipped: r.body && r.body.skipped,
        stored: mine.length,
        storedSourceIds: mine.length === 1 ? [mine[0].sourceId] : undefined,
        storedSourceIdType: mine.length === 1 ? mine[0].sourceIdType : undefined,
      };
    };

    out.cases.push({ key: "A1 (40 item, разные guid, один link)", ...(await refresh("A")) });
    out.cases.push({ key: "A2 (тот же фид повторно — дедуп по guid обязан работать)", ...(await refresh("A")) });
    out.cases.push({ key: "C1 (контроль: те же guid, уникальные link)", ...(await refresh("C")) });

    // UI: сколько записей харнеса видно в колонке заголовков читалки.
    // Читалка восстанавливает выбранный фид из localStorage — без этого замеры
    // считали бы только один фид (в прошлый прогон там было 198 из 267 записей).
    await page.addInitScript(() => {
      try {
        localStorage.setItem("rss-reader:selection:1", JSON.stringify({ feed: "__all__", rssId: null }));
      } catch { /* ignore */ }
    });
    await page.goto(APP, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });
    out.ui = await page.evaluate(() => {
      const opts = [...document.querySelectorAll("[role='listbox'][aria-label='Заголовки'] [role='option']")];
      const text = opts.map((o) => o.textContent || "");
      return {
        optionsTotal: opts.length,
        def19A: text.filter((s) => s.includes("DEF19-A item")).length,
        def19C: text.filter((s) => s.includes("DEF19-C item")).length,
      };
    });
    out.diag = await page.evaluate(() => ({
      url: location.pathname,
      dom: document.getElementsByTagName("*").length,
    }));
  } finally {
    // --- уборка: записи харнеса → прочитанные, профиль → целиком обратно
    const ids = (await harnessItems()).map((i) => i.id);
    const marks = await Promise.all(ids.map((id) => api("POST", `/rss/rss/${id}/mark-read`)));
    await api("POST", "/user-config/save", original);
    const feeds = await api("GET", `/feeds/${USER_ID}`);
    const unreadAfter = await api("GET", `/rss/unread-count/${USER_ID}`);
    out.cleanup = {
      itemsMarkedRead: marks.filter((m) => m.status === 200).length,
      itemsLeft: (await harnessItems()).length,
      leftovers: Array.isArray(feeds.body)
        ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)).length
        : -1,
      unreadBefore: unreadBefore.body && unreadBefore.body.unread,
      unreadAfter: unreadAfter.body && unreadAfter.body.unread,
    };
    server.close();
  }

  return out;
});
