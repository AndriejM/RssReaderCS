/**
 * DEF-18 (P3) — ссылки внутри HTML-описания записи не получают rel/target.
 *
 * Кейсы S17-2/S3-11: ссылка источника рендерится с target=_blank и
 * rel="noopener noreferrer" (RssLink), а ссылка из HTML описания — DOMPurify
 * их не добавляет — остаётся без rel и target: открывается в той же вкладке,
 * и целевая страница получает window.opener.
 *
 * Кейсы:
 *   A1 — каждая ссылка описания (href из <a> в description) имеет
 *        rel, содержащий noopener и noreferrer (дефектный);
 *   A2 — каждая ссылка описания имеет target="_blank" (дефектный);
 *   B1 — страж: ссылка источника цела (href === item.link, target=_blank,
 *        rel noopener noreferrer);
 *   B2 — страж: профиль не изменился (GET /user-config/find до и после
 *        идентичен — харнес READ-ONLY, выбор записи не мутация);
 *   B3 — страж: uncaughtShown === 0.
 * До правки A1/A2 красные (rel/target у ссылок описания null), B1…B3 зелёные.
 *
 * Харнес READ-ONLY: запись выбирается через localStorage['rss-reader:selection:1']
 * + reload (клик по записи = мутация: isSetClickedRssToRead=true пометил бы её
 * прочитанной). Прошлый выбор запоминается и возвращается в finally.
 * Дефект виден на живых телах (ссылки в описаниях есть), фикстура-сервер не нужен.
 *
 * Запуск: node .e2e-fixtures/def18-desc-links.js   (стенд: бэкенд :8080, Vite :5173)
 */
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;

// Сущности в описании фида доходят до DOM раскодированными — href из сырого
// description декодируем тем же способом, иначе стражи дадут ложный FAIL на «&amp;».
const decode = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

run("def18-desc-links", async ({ page, diag }) => {
  const out = { cases: [] };

  // Снимок профиля для стража B2.
  const profileBefore = await api("GET", "/user-config/find");

  // Запись с <a href> в описании: описание приходит только из GET /rss/rss/{id}
  // (в GET /rss/list description=null), поэтому перебираем начало списка. Лента
  // отсортирована от новых к старым, а самые свежие записи принадлежат тестовым
  // харнес-фидам (текстовые описания) — диапазон 200 доходит до живых фидов.
  const list = await api("GET", `/rss/list/${USER_ID}`);
  const items = Array.isArray(list.body) ? list.body : [];
  let item = null;
  for (const it of items.slice(0, 200)) {
    const full = await api("GET", `/rss/rss/${it.id}`);
    if (full.status !== 200 || !full.body) continue;
    const desc = String(
      (full.body.itemPayload && full.body.itemPayload.description) || full.body.description || "",
    );
    const hrefs = [...desc.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["']/gi)]
      .map((m) => decode(m[1]))
      .filter(Boolean);
    if (hrefs.length > 0) {
      item = { id: it.id, title: full.body.title, link: full.body.link, hrefs: [...new Set(hrefs)] };
      break;
    }
  }
  if (!item) {
    return { fatal: "no item with <a href> in description in the first 200", listStatus: list.status };
  }
  out.item = { id: item.id, title: item.title, link: item.link, hrefs: item.hrefs };

  await page.addInitScript(installPatch);
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", { timeout: 20000 });

  const selKey = `rss-reader:selection:${USER_ID}`;
  const prevSel = await page.evaluate((k) => localStorage.getItem(k), selKey);

  try {
    // Выбор записи: localStorage + reload (клик = мутация, см. шапку).
    await page.evaluate(
      ([k, id]) => localStorage.setItem(k, JSON.stringify({ feed: "__all__", rssId: id })),
      [selKey, item.id],
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    // Ждём полный ответ GET /rss/rss/{id}: описание панели приходит только с ним.
    await page.waitForFunction(
      (id) => window.__h && window.__h.reqs.some((r) => r.p === `/rss/rss/${id}` && r.s === 200),
      item.id,
      { timeout: 20000 },
    );
    await page.waitForTimeout(400); // React рисует панель после ответа.

    const m = await page.evaluate((hrefs) => {
      const pane = document.getElementById("reader-content-pane");
      if (!pane) return { paneFound: false };
      const anchors = [...pane.querySelectorAll("a")].map((a) => ({
        href: a.getAttribute("href"),
        rel: a.getAttribute("rel"),
        target: a.getAttribute("target"),
      }));
      return {
        paneFound: true,
        anchors,
        descAnchors: anchors.filter((a) => a.href !== null && hrefs.includes(a.href)),
      };
    }, item.hrefs);

    const hasRel = (a) => /noopener/.test(a.rel || "") && /noreferrer/.test(a.rel || "");

    out.cases.push({
      key: "A1 (ссылки описания имеют rel noopener noreferrer)",
      descAnchors: m.paneFound ? m.descAnchors.map((a) => ({ href: a.href, rel: a.rel })) : [],
      pass: !!m.paneFound && m.descAnchors.length > 0 && m.descAnchors.every(hasRel),
    });
    out.cases.push({
      key: "A2 (ссылки описания имеют target=_blank)",
      descAnchors: m.paneFound ? m.descAnchors.map((a) => ({ href: a.href, target: a.target })) : [],
      pass: !!m.paneFound && m.descAnchors.length > 0 && m.descAnchors.every((a) => a.target === "_blank"),
    });
    out.cases.push({
      key: "B1 (страж: ссылка источника цела)",
      source: m.paneFound ? m.anchors.find((a) => a.href === item.link) || null : null,
      pass:
        !!m.paneFound &&
        m.anchors.some((a) => a.href === item.link && a.target === "_blank" && hasRel(a)),
    });

    const profileAfter = await api("GET", "/user-config/find");
    out.cases.push({
      key: "B2 (страж: профиль не изменился)",
      identical: JSON.stringify(profileBefore.body) === JSON.stringify(profileAfter.body),
      pass: profileBefore.status === 200 && profileAfter.status === 200 &&
        JSON.stringify(profileBefore.body) === JSON.stringify(profileAfter.body),
    });

    const d = await diag();
    out.cases.push({
      key: "B3 (страж: uncaughtShown === 0)",
      uncaughtShown: d.uncaughtShown,
      pass: d.uncaughtShown === 0,
    });

    out.diag = d;
  } finally {
    // Выбор возвращаем прежним — харнес не должен менять состояние читалки.
    await page.evaluate(
      ([k, v]) => {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      },
      [selKey, prevSel],
    );
  }

  return out;
});
