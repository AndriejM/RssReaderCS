/**
 * DEF-44 (P3) — FaviconService теряет порт при построении URL фавикона (кейс S15-1).
 *
 * fallbackIcon собирает `scheme://host/favicon.ico` из feed URL, порт отбрасывается:
 * у ленты на `http://127.0.0.1:8082/a.xml` поле `icon` = `http://127.0.0.1/favicon.ico`.
 * Фронт рендерит его как <img> (feed-icon.tsx), и на каждой перерисовке колонки фидов
 * в консоль падает net::ERR_CONNECTION_REFUSED.
 *
 * Сценарии харнеса (временные фиды в профиле, фикстура-сервер на :8082 — он отдаёт и
 * фиды, и /favicon.ico, чтобы «после» картинка реально грузилась):
 *   A1 — фид A без icon: `icon` в GET /feeds/1 обязан сохранить порт фикстуры;
 *   A2 — фид B с явным icon в конфиге: правка его не трогает (fetchIcon не вызывается);
 *   A3 — читалка: у <img> фидов A/B src с портом и картинка загрузилась (naturalWidth>0),
 *        ошибок загрузки картинок нет;
 *   A4 — повторный refresh фида A: icon не перезаписывается (он уже непустой).
 *
 * guid/link несут метку прогона <runId> — иначе read-маркеры прошлого прогона съедают
 * записи (§14.7). Мутации и откат (§14.7 п.7): снимок профиля GET /user-config/find/1 →
 * в finally POST /user-config/save целиком; записи харнеса помечаются прочитанными;
 * фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def44-favicon-port.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, api, APP, installPatch } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-44";
const FIXTURE_PORT = 8082;
const ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;

const runId = Date.now().toString(36);
const guid = (feed, n) => `def44-${runId}-${feed}-${n}`;

const NAME = {
  A: `${MARK} A`,
  B: `${MARK} B`,
};

// 1×1 PNG — чтобы «после» правки <img> реально загружался, а не падал в onError.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function feedXml(feed, count) {
  const items = [];
  for (let n = 1; n <= count; n++) {
    const pub = new Date(Date.now() - n * 60000).toUTCString();
    items.push(
      `<item><title>DEF44-${feed} item ${n}</title>` +
      `<link>${ORIGIN}/t/${runId}/${feed}/${n}</link>` +
      `<guid isPermaLink="false">${guid(feed, n)}</guid>` +
      `<pubDate>${pub}</pubDate><description>harness def44 ${feed} ${n}</description></item>`
    );
  }
  // Ни одной <link rel="icon"> — загрузка обязана уйти в fallbackIcon.
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK} ${feed}</title>` +
    `<link>${ORIGIN}/</link><description>def44 fixture</description>` +
    items.join("\n") + `</channel></rss>`;
}

const FEEDS = {
  "/a.xml": feedXml("A", 2),
  "/b.xml": feedXml("B", 1),
};

const uuid = () => "hdef44-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

async function harnessFeeds() {
  const feeds = await api("GET", `/feeds/${USER_ID}`);
  return Array.isArray(feeds.body) ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)) : [];
}

async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").startsWith("DEF44-"));
}

const iconOf = (feeds, name) => {
  const f = feeds.find((x) => x.name === name);
  return f ? f.icon : "<нет фида>";
};

run("def44-favicon-port", async ({ page }) => {
  const out = { runId, origin: ORIGIN, cases: [] };
  const ids = { A: uuid(), B: uuid() };

  const server = http.createServer((req, res) => {
    const path = (req.url || "").split("?")[0];
    if (path === "/favicon.ico") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }).end(PNG);
      return;
    }
    const body = FEEDS[path];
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

  const feed = (key, name, url, icon) => ({
    uuid: ids[key],
    name,
    url,
    refreshCronExpression: "",
    refreshMinutes: null,
    cleanMinutes: null,
    icon,
  });

  const refresh = async (key) => {
    const r = await api("POST", `/rss/refresh/${USER_ID}/${ids[key]}`);
    return {
      status: r.status,
      ok: r.body && r.body.ok,
      error: r.body ? r.body.error : null,
      added: r.body && r.body.added,
    };
  };

  /** Колонка фидов читалки: src у <img> и состояние загрузки картинки. */
  const ui = async (label) => {
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Фиды'] [role='option']", { timeout: 20000 });
    await page.waitForTimeout(1200);
    const r = await page.evaluate((mark) => {
      const rows = [...document.querySelectorAll("[role='listbox'][aria-label='Фиды'] [role='option']")]
        .filter((o) => (o.textContent || "").includes(mark));
      return rows.map((o) => {
        const img = o.querySelector("img");
        return {
          name: (o.textContent || "").slice(0, 40),
          src: img ? img.getAttribute("src") : "<нет img>",
          loaded: img ? img.complete && img.naturalWidth > 0 : false,
        };
      });
    }, MARK);
    return { label, feeds: r };
  };

  try {
    await page.addInitScript(installPatch);

    // ── подготовка: фид A без icon, фид B с явным icon ─────────────────────────────
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push(
      feed("A", NAME.A, `${ORIGIN}/a.xml`, null),
      feed("B", NAME.B, `${ORIGIN}/b.xml`, `${ORIGIN}/favicon.ico`)
    );
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;
    out.refresh = { A: await refresh("A"), B: await refresh("B") };

    const feedsAfter = await harnessFeeds();
    out.iconA = iconOf(feedsAfter, NAME.A);
    out.iconB = iconOf(feedsAfter, NAME.B);
    out.items = (await harnessItems()).length;

    // ── A3: читалка — <img> с портом и без ошибок загрузки ─────────────────────────
    out.ui = await ui("колонка фидов");
    out.imgErrors = (await page.evaluate(() =>
      (window.__h ? window.__h.errs : []).filter((e) => /favicon|img|image/i.test(e)).length));

    // ── A4: повторный refresh фида A — icon не перезаписывается ─────────────────────
    out.refresh2 = { A: await refresh("A") };
    out.iconA2 = iconOf(await harnessFeeds(), NAME.A);

    const hasPort = (icon) => typeof icon === "string" && icon.includes(`:${FIXTURE_PORT}`);

    out.cases = [
      {
        id: "A1",
        what: "icon фида A (без icon в конфиге) сохранил порт ленты",
        expected: `${ORIGIN}/favicon.ico`,
        actual: out.iconA,
        ok: out.iconA === `${ORIGIN}/favicon.ico`,
      },
      {
        id: "A2",
        what: "icon фида B (явный icon) не тронут",
        expected: `${ORIGIN}/favicon.ico`,
        actual: out.iconB,
        ok: out.iconB === `${ORIGIN}/favicon.ico`,
      },
      {
        id: "A3",
        what: "читалка: src у <img> с портом, картинка загружена, ошибок нет",
        expected: { withPort: 2, loaded: 2, imgErrors: 0 },
        actual: {
          withPort: out.ui.feeds.filter((f) => hasPort(f.src)).length,
          loaded: out.ui.feeds.filter((f) => f.loaded).length,
          imgErrors: out.imgErrors,
        },
      },
      {
        id: "A4",
        what: "повторный refresh не перезаписывает уже сохранённый icon",
        expected: out.iconA,
        actual: out.iconA2,
        ok: out.iconA2 === out.iconA,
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
