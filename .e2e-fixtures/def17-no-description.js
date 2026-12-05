/**
 * DEF-17 (P3) — для записи без описания панель остаётся пустой (текста нет).
 *
 * Сценарий S4-2: запись с пустым description (в фиде нет элемента <description>) —
 * в панели только ссылка на источник и кнопки тулбара, текста reader.noDescription
 * нет. Корень: rss-content.tsx рендерит noDescription лишь когда display === null
 * (запись вообще не выбрана), а не когда описание пустое.
 *
 * Харнес поднимает СВОЙ фикстура-сервер на :8082 (в процессе Node, в finally
 * закрывается) и заводит временный фид в первой группе профиля с тремя записями:
 *   A1 — запись без элемента <description> вовсе;
 *   A2 — запись, описание которой после санитизации пусто (<script> только) —
 *        проверка, что плейсхолдер смотрит на очищенную строку;
 *   B1 — запись с описанием (страж: описание рендерится, плейсхолдера нет);
 *   B2 — кнопки тулбара у записи без описания (страж).
 * Ожидание после правки: A1/A2 — в панели текст reader.noDescription («Описание
 * недоступно»); B1 — текст описания; B2 — три кнопки. До правки A1/A2 красные.
 *
 * Выбор записи — через localStorage['rss-reader:selection:1'] + reload: клик по
 * записи помечает её прочитанной (isSetClickedRssToRead=true) и запись исчезает
 * из ленты, панель при этом перепрыгивает на следующую.
 *
 * Уборка: записи харнеса помечаются прочитанными (POST /rss/rss/{id}/mark-read —
 * путь С ДВОЙНЫМ /rss), профиль возвращается целиком. guid/link содержат <runId> —
 * метку прогона, чтобы read-маркеры прошлого прогона не съедали записи.
 *
 * Запуск: node .e2e-fixtures/def17-no-description.js   (стенд: бэкенд :8080, Vite :5173)
 */
const http = require("http");
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-17";
const FIXTURE_PORT = 8082;
const NO_DESC = "Описание недоступно"; // reader.noDescription, ru
const BODY = "DEF17 body text with description";

const runId = Date.now().toString(36);
const feedUuid = "hdef17-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

function feedXml() {
  const item = (title, slug, description) =>
    `<item><title>${title}</title>` +
    `<link>http://127.0.0.1:${FIXTURE_PORT}/t/${runId}/${slug}</link>` +
    `<guid isPermaLink="false">def17-${runId}-${slug}</guid>` +
    `<pubDate>${new Date().toUTCString()}</pubDate>` +
    (description === null ? "" : `<description>${description}</description>`) +
    `</item>`;
  const items = [
    item("DEF17 with description", "with", BODY),
    item("DEF17 no description", "without", null),
    // Описание, которое DOMPurify вырезает в пустую строку: плейсхолдер обязателен.
    item("DEF17 script only", "script", "&lt;script&gt;alert(1)&lt;/script&gt;"),
  ].join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${MARK}</title>` +
    `<link>http://127.0.0.1:${FIXTURE_PORT}/</link><description>def17 fixture</description>` +
    items + `</channel></rss>`;
}

const FEEDS = { "/feed.xml": feedXml() };

run("def17-no-description", async ({ page, diag }) => {
  const out = { runId, feedUuid, cases: [] };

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

  await page.addInitScript(installPatch);

  try {
    group.rssConfigs.push({
      uuid: feedUuid,
      name: MARK,
      url: `http://127.0.0.1:${FIXTURE_PORT}/feed.xml`,
      refreshCronExpression: "",
      refreshMinutes: null,
      cleanMinutes: null,
      icon: null,
    });
    out.saveStatus = (await api("POST", "/user-config/save", mutated)).status;

    const refresh = await api("POST", `/rss/refresh/${USER_ID}/${feedUuid}`);
    out.refresh = {
      status: refresh.status,
      ok: refresh.body && refresh.body.ok,
      added: refresh.body && refresh.body.added,
      skipped: refresh.body && refresh.body.skipped,
      error: refresh.body ? refresh.body.error : null,
    };

    // rss_uuid в БД — CHAR(36): короткие id возвращаются с правыми пробелами.
    const list = await api("GET", `/rss/list/${USER_ID}`);
    const mine = Array.isArray(list.body)
      ? list.body.filter((i) => (i.rssUuid || "").trim() === feedUuid)
      : [];
    const idOf = (title) => {
      const found = mine.find((i) => i.title === title);
      return found ? found.id : null;
    };
    const ids = {
      with: idOf("DEF17 with description"),
      without: idOf("DEF17 no description"),
      script: idOf("DEF17 script only"),
    };
    out.items = ids;

    await page.goto(APP, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });

    // Выбор записи: localStorage + reload (клик по записи = мутация, см. шапку).
    const selectAndRead = async (itemId) => {
      await page.evaluate((id) => {
        localStorage.setItem("rss-reader:selection:1", JSON.stringify({ feed: "__all__", rssId: id }));
      }, itemId);
      await page.reload({ waitUntil: "domcontentloaded" });
      // Ждём полный ответ GET /rss/rss/{id}: описание приходит только с ним
      // (в GET /rss/list description=null).
      await page.waitForFunction(
        (id) => window.__h && window.__h.reqs.some((r) => r.p === `/rss/rss/${id}` && r.s === 200),
        itemId,
        { timeout: 20000 },
      );
      await page.waitForTimeout(400); // React рисует панель после ответа.
      return page.evaluate(() => {
        const pane = document.querySelector("#reader-content-pane");
        const text = pane ? (pane.textContent || "").replace(/\s+/g, " ").trim() : "";
        return {
          paneFound: !!pane,
          htmlLang: document.documentElement.lang,
          text: text.slice(0, 300),
          hasNoDescription: text.includes("Описание недоступно"),
          hasBody: text.includes("DEF17 body text with description"),
          buttons: pane ? [...pane.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")) : [],
        };
      });
    };

    const a1 = await selectAndRead(ids.without);
    out.cases.push({ key: "A1 (запись без описания → reader.noDescription)", ...a1, pass: a1.paneFound && a1.hasNoDescription });

    const a2 = await selectAndRead(ids.script);
    out.cases.push({ key: "A2 (описание, пустеющее после санитизации → reader.noDescription)", ...a2, pass: a2.paneFound && a2.hasNoDescription });

    const b1 = await selectAndRead(ids.with);
    out.cases.push({ key: "B1 (запись с описанием → описание рендерится, плейсхолдера нет)", ...b1, pass: b1.paneFound && b1.hasBody && !b1.hasNoDescription });

    const b2 = await selectAndRead(ids.without);
    out.cases.push({
      key: "B2 (кнопки тулбара доступны у записи без описания)",
      buttons: b2.buttons,
      pass: b2.buttons.length === 3 && b2.buttons.every(Boolean),
    });

    out.diag = await diag();
  } finally {
    // --- уборка: записи харнеса → прочитанные, профиль → целиком обратно
    const list = await api("GET", `/rss/list/${USER_ID}`);
    const mine = Array.isArray(list.body)
      ? list.body.filter((i) => (i.rssUuid || "").trim() === feedUuid)
      : [];
    const marks = await Promise.all(mine.map((i) => api("POST", `/rss/rss/${i.id}/mark-read`)));
    await api("POST", "/user-config/save", original);
    const feeds = await api("GET", `/feeds/${USER_ID}`);
    const listAfter = await api("GET", `/rss/list/${USER_ID}`);
    const unreadAfter = await api("GET", `/rss/unread-count/${USER_ID}`);
    out.cleanup = {
      itemsMarkedRead: marks.filter((m) => m.status === 200).length,
      itemsLeft: Array.isArray(listAfter.body)
        ? listAfter.body.filter((i) => (i.rssUuid || "").trim() === feedUuid).length
        : -1,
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