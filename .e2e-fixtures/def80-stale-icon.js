/**
 * DEF-80: фид, проглоченный до правки DEF-44, хранит иконку без порта
 * (scheme://host/favicon.ico), а RssLoaderService перепрашивает только пустую иконку —
 * битый адрес сам не лечится (замечание §49.6, очередь handoff-05-12 §5).
 *
 * Замер: временный фид с url=http://127.0.0.1:8082/a.xml и пред-установленной иконкой
 * http://127.0.0.1/favicon.ico (старый битый формат — без порта фикстуры). После refresh:
 *   «до»  (HEAD): icon не изменился (http://127.0.0.1/favicon.ico) — дефект;
 *   «после» (правка): icon=http://127.0.0.1:8082/favicon.ico — самолечение сработало.
 * Фикстура-сервер (:8082) отдаёт фид без <link rel=icon> (загрузка уходит в fallbackIcon)
 * и /favicon.ico (1×1 PNG). Замер — только API, без браузера (прецедент def79).
 *
 * Правило 7 §14.7: снимок профиля GET /user-config/find/1 → в finally POST /user-config/save
 * целиком; записи харнеса помечаются прочитанными; фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def80-stale-icon.js  (стенд: бэкенд :8080)
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { api } = require("./harness");

const OUT = path.join(__dirname, "out");
const USER_ID = 1;
const MARK = "HARNESS DEF-80";
const FIXTURE_PORT = 8082;
const ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;
const BROKEN_ICON = "http://127.0.0.1/favicon.ico"; // старый битый формат (без порта)
const FIXED_ICON = `${ORIGIN}/favicon.ico`; // корректный формат (с портом)

const runId = Date.now().toString(36);
const FEED_UUID = "hdef80-" + runId;
const guid = `def80-${runId}-1`;

// 1×1 PNG — на случай, если когда-нибудь добавим UI-проверку загрузки картинки.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function feedXml() {
  const pub = new Date(Date.now() - 60000).toUTCString();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK}</title>` +
    `<link>${ORIGIN}/</link><description>def80 fixture</description>` +
    `<item><title>DEF80 item 1</title><link>${ORIGIN}/t/${runId}/1</link>` +
    `<guid isPermaLink="false">${guid}</guid><pubDate>${pub}</pubDate>` +
    `<description>harness def80</description></item></channel></rss>`;
}

async function main() {
  const result = { runId, brokenIcon: BROKEN_ICON, fixedIcon: FIXED_ICON, steps: [] };
  const note = (step, data) => result.steps.push({ step, ...data });

  // Фикстура-сервер: фид (без <link rel=icon>) + /favicon.ico.
  const server = http.createServer((req, res) => {
    const p = (req.url || "").split("?")[0];
    if (p === "/favicon.ico") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }).end(PNG);
      return;
    }
    if (p === "/a.xml") {
      res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8" }).end(feedXml());
      return;
    }
    res.writeHead(404).end("no fixture");
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(FIXTURE_PORT, "127.0.0.1", resolve));

  // 1. Снимок профиля.
  const before = await api("GET", `/user-config/find/${USER_ID}`);
  if (before.status !== 200 || !before.body) {
    server.close();
    result.error = "config snapshot failed";
    return finish(result);
  }
  const original = before.body;

  try {
    // 2. Мутация: временный фид с устаревшей битой иконкой (как у проглоченных до DEF-44).
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push({
      uuid: FEED_UUID,
      name: MARK,
      url: `${ORIGIN}/a.xml`,
      refreshCronExpression: "",
      refreshMinutes: null,
      cleanMinutes: null,
      icon: BROKEN_ICON,
    });
    note("seed", { status: (await api("POST", "/user-config/save", seeded)).status });

    // 3. Refresh — загрузчик обязан перепрашивать устаревшую иконку.
    const refresh = await api("POST", `/rss/refresh/${USER_ID}/${FEED_UUID}`);
    note("refresh", {
      status: refresh.status,
      ok: refresh.body && refresh.body.ok,
      added: refresh.body && refresh.body.added,
      error: refresh.body ? refresh.body.error : null,
    });

    // 4. Наблюдение: что стало с иконкой (правило 6 §14.7 — по данным API).
    const feeds = await api("GET", `/feeds/${USER_ID}`);
    const feed = Array.isArray(feeds.body) ? feeds.body.find((f) => f.name === MARK) : null;
    result.iconAfterRefresh = feed ? feed.icon : "<нет фида>";
    result.repaired = result.iconAfterRefresh === FIXED_ICON;
    result.stillBroken = result.iconAfterRefresh === BROKEN_ICON;
  } finally {
    // 5. Уборка: записи прочитаны, профиль возвращён, фикстура закрыта.
    const list = await api("GET", `/rss/list/${USER_ID}`);
    const items = Array.isArray(list.body) ? list.body.filter((i) => (i.title || "").startsWith("DEF80")) : [];
    const marks = await Promise.all(items.map((i) => api("POST", `/rss/rss/${i.id}/mark-read`)));
    await api("POST", "/user-config/save", original);
    const feedsAfter = await api("GET", `/feeds/${USER_ID}`);
    const listAfter = await api("GET", `/rss/list/${USER_ID}`);
    result.cleanup = {
      itemsMarkedRead: marks.filter((m) => m.status === 200).length,
      itemsLeft: (Array.isArray(listAfter.body) ? listAfter.body : []).filter((i) => (i.title || "").startsWith("DEF80")).length,
      feedsLeft: (Array.isArray(feedsAfter.body) ? feedsAfter.body : []).filter((f) => (f.name || "").startsWith(MARK)).length,
      groupsLeft: ((await api("GET", `/user-config/find/${USER_ID}`)).body.userConfigPayload.groups || []).length,
    };
    server.close();
  }

  return finish(result);
}

function finish(result) {
  result.finishedAt = new Date().toISOString();
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "def80-stale-icon.json"), JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result, null, 1));
  return result;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});