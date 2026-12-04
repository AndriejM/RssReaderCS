/**
 * DEF-62 (P2) — `pubDate` из ленты сохраняется без пересчёта таймзоны (кейс S5-11).
 *
 * RssLoaderService.getPubDate() берёт item.getPubDateZonedDateTime() и вызывает
 * .toLocalDateTime(), то есть отбрасывает смещение ленты, не погасив его. В БД
 * попадает wall-clock часовой пояс ленты, а сравнивается он с LocalDateTime.now()
 * в зоне сервера: запись, опубликованная «только что» (pubDate в GMT), хранится
 * часовой давности. Отсюда — срезанная `cleanMinutes=60` трёхминутная запись,
 * съехавшие пороги daysForSetRead/daysForCleanRssItems и время публикации в UI
 * на час раньше фактического.
 *
 * Сценарии харнеса (временный фид в профиле, фикстура-сервер на :8082):
 *   A1 — запись с pubDate в GMT («только что»): возраст в БД < 5 мин;
 *   A2 — та же самая секунда, записанная со смещением +0500: возраст < 5 мин
 *        (доказывает настоящее пересечение смещения, а не «считаем GMT как местное»);
 *   A3 — pubDate обеих записей совпадает (одна и та же секунда не может лежать
 *        в БД на 5 часов друг от друга);
 *   A4 — читалка показывает время публикации = местное время этого же момента
 *        (сверка с new Date(ms).toLocaleString() в том же контексте страницы);
 *   A5 — запись возрастом 2 часа: возраст ≈ 120 мин (правка не должна превращать
 *        pubDate в «now»);
 *   A6 — следствие из S5-11: у фида с cleanMinutes=60 возраст «только что»
 *        опубликованной записи обязан быть меньше порога, иначе джоба чистки
 *        срезает её (именно так DEF-62 был обнаружен).
 *
 * guid/link несут метку прогона <runId> — иначе read-маркеры прошлого прогона
 * съедают записи (§14.7). Мутации и откат (§14.7 п.7): снимок профиля
 * GET /user-config/find/1 → в finally POST /user-config/save целиком; записи
 * харнеса помечаются прочитанными; фикстура-сервер закрывается.
 *
 * Запуск: node .e2e-fixtures/def62-pubdate-tz.js  (стенд: бэкенд :8080, Vite :5173,
 * Chrome с CDP :9222)
 */
const http = require("http");
const { run, api, APP, installPatch } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-62";
const FIXTURE_PORT = 8082;
const ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;
const FRESH_MAX_MIN = 5;

const runId = Date.now().toString(36);
const guid = (tag) => `def62-${runId}-${tag}`;
const NAME = `${MARK} tz`;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");

/** RFC 1123 для момента `ms` в смещении `offsetMin` (0 = GMT, 300 = +0500). */
function rfc1123(ms, offsetMin) {
  const d = new Date(ms + offsetMin * 60000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  return (
    `${DAYS[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ` +
    `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`
  );
}

// Одна и та же секунда в двух поясах + заведомо старая запись для контроля.
// Секунды округляются вниз: pubDate в ленте не имеет долей секунды, и иначе
// эталон для A4 разошёлся бы с показанным на секунду.
const NOW_MS = Date.now();
const NOW_S_MS = Math.floor(NOW_MS / 1000) * 1000;
const ITEMS = [
  { tag: "gmt", title: "DEF62-TZ-GMT", pub: rfc1123(NOW_S_MS, 0), ms: NOW_S_MS },
  { tag: "off", title: "DEF62-TZ-OFF", pub: rfc1123(NOW_S_MS, 300), ms: NOW_S_MS },
  { tag: "past", title: "DEF62-TZ-PAST", pub: rfc1123(NOW_S_MS - 2 * 3600_000, 0), ms: NOW_S_MS - 2 * 3600_000 },
];

const FEED =
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK}</title>` +
  `<link>${ORIGIN}/</link><description>def62 fixture</description>` +
  ITEMS.map(
    (i) =>
      `<item><title>${i.title} ${runId}</title>` +
      `<link>${ORIGIN}/t/${runId}/${i.tag}</link>` +
      `<guid isPermaLink="false">${guid(i.tag)}</guid>` +
      `<pubDate>${i.pub}</pubDate><description>harness def62 ${i.tag}</description></item>`
  ).join("\n") +
  `</channel></rss>`;

const FEED_UUID = "hdef62-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

/** LocalDateTime из ответа бэкенда ("2026-12-04T17:20:29") в мс локальной шкалы. */
const naiveMs = (value) => (typeof value === "string" ? Date.parse(value) : NaN);
const ageMin = (item) => {
  const pub = naiveMs(item.pubDate);
  const fetched = naiveMs(item.fetchedAt);
  return Number.isNaN(pub) || Number.isNaN(fetched) ? null : +((fetched - pub) / 60000).toFixed(1);
};

async function harnessItems() {
  const list = await api("GET", `/rss/list/${USER_ID}`);
  if (!Array.isArray(list.body)) return [];
  return list.body.filter((i) => (i.title || "").includes(runId));
}

async function harnessFeeds() {
  const feeds = await api("GET", `/feeds/${USER_ID}`);
  return Array.isArray(feeds.body) ? feeds.body.filter((f) => (f.name || "").startsWith(MARK)) : [];
}

run("def62-pubdate-tz", async ({ page }) => {
  const out = { runId, origin: ORIGIN, nowIso: new Date(NOW_MS).toISOString(), fixture: {}, cases: [] };
  for (const i of ITEMS) out.fixture[i.tag] = { pubDate: i.pub, ageExpectedMin: Math.round((NOW_MS - i.ms) / 60000) };

  const server = http.createServer((req, res) => {
    const path = (req.url || "").split("?")[0];
    if (path !== "/tz.xml") {
      res.writeHead(404).end("no fixture");
      return;
    }
    // Last-Modified/ETag не отдаём намеренно: каждый refresh обязан вернуть 200.
    res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" }).end(FEED);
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

    // ── подготовка: один фид с cleanMinutes=60 (как в S5-11) ──────────────────────
    const seeded = JSON.parse(JSON.stringify(original));
    seeded.userConfigPayload.groups[0].rssConfigs.push({
      uuid: FEED_UUID,
      name: NAME,
      url: `${ORIGIN}/tz.xml`,
      refreshCronExpression: "",
      refreshMinutes: null,
      cleanMinutes: 60,
      icon: null,
    });
    out.seedStatus = (await api("POST", "/user-config/save", seeded)).status;
    out.refresh = await api("POST", `/rss/refresh/${USER_ID}/${FEED_UUID}`);

    const items = await harnessItems();
    out.items = items.map((i) => ({
      title: i.title,
      pubDate: i.pubDate,
      fetchedAt: i.fetchedAt,
      ageMin: ageMin(i),
    }));
    out.feed = (await harnessFeeds()).map((f) => ({ name: f.name, cleanMinutes: f.cleanMinutes, lastCheckedAt: f.lastCheckedAt }));

    const byTag = (tag) => items.find((i) => (i.title || "").includes(`DEF62-TZ-${tag.toUpperCase()}`));
    const gmt = byTag("gmt");
    const off = byTag("off");
    const past = byTag("past");
    out.found = { gmt: !!gmt, off: !!off, past: !!past };

    const ageGmt = gmt ? ageMin(gmt) : null;
    const ageOff = off ? ageMin(off) : null;
    const agePast = past ? ageMin(past) : null;
    const spreadMin = gmt && off ? Math.abs((naiveMs(gmt.pubDate) - naiveMs(off.pubDate)) / 60000) : null;

    // ── A4: читалка показывает местное время того же момента ──────────────────────
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });
    await page.waitForTimeout(1200);
    // Эталон считается В ТОЙ ЖЕ странице: та же локаль, та же зона, тот же
    // toLocaleString(), что у formatDate() в rss-list.page.tsx.
    out.ui = await page.evaluate(([id, ms]) => {
      const expected = new Date(ms).toLocaleString();
      const rows = [...document.querySelectorAll("[role='listbox'][aria-label='Заголовки'] [role='option']")]
        .filter((o) => (o.textContent || "").includes(id));
      return rows.map((o) => {
        const spans = o.querySelectorAll("span span");
        const meta = spans.length ? spans[spans.length - 1].textContent || "" : "";
        return {
          title: (o.querySelector("span > span") || {}).textContent || "",
          shown: meta.split("·").pop().trim(),
          expected,
        };
      });
    }, [runId, NOW_S_MS]);
    out.uiExpected = (out.ui[0] || {}).expected || "<нет строки>";
    out.uiShownGmt = (out.ui.find((r) => /GMT/.test(r.title)) || {}).shown || "<нет строки>";
    out.uiShownOff = (out.ui.find((r) => /OFF/.test(r.title)) || {}).shown || "<нет строки>";

    const fresh = (v) => v !== null && v >= 0 && v < FRESH_MAX_MIN;

    out.cases = [
      {
        id: "A1",
        what: `pubDate в GMT: возраст «только что» опубликованной записи < ${FRESH_MAX_MIN} мин`,
        expected: `< ${FRESH_MAX_MIN} мин`,
        actual: ageGmt,
        ok: fresh(ageGmt),
      },
      {
        id: "A2",
        what: "тот же момент в смещении +0500: возраст тоже < 5 мин (смещение гасится)",
        expected: `< ${FRESH_MAX_MIN} мин`,
        actual: ageOff,
        ok: fresh(ageOff),
      },
      {
        id: "A3",
        what: "одна секунда в двух поясах лежит в БД на одном wall-clock (разброс pubDate)",
        expected: "< 5 мин",
        actual: spreadMin,
        ok: spreadMin !== null && spreadMin < FRESH_MAX_MIN,
      },
      {
        id: "A4",
        what: "читалка показывает время публикации = местное время этого момента",
        expected: out.uiExpected,
        actual: out.uiShownGmt,
        ok: out.uiShownGmt === out.uiExpected,
      },
      {
        id: "A5",
        what: "запись возрастом 2 часа: возраст ≈ 120 мин (правка не приравнивает pubDate к now)",
        expected: "115…125 мин",
        actual: agePast,
        ok: agePast !== null && agePast >= 115 && agePast <= 125,
      },
      {
        id: "A6",
        what: "следствие S5-11: у фида с cleanMinutes=60 возраст свежей записи меньше порога",
        expected: "< 60 мин",
        actual: ageGmt,
        ok: ageGmt !== null && ageGmt < 60,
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
