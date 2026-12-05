/**
 * DEF-22 (P3) — в панели контента не показывается заголовок выбранной записи.
 *
 * Сценарии S3-4/S4-1: панель рендерит только ссылку на источник (RssLink) и HTML
 * описания; заголовок виден лишь в колонке заголовков и в sr-only aria-live строке
 * («Открыта запись: {title}»). При длинном описании пользователь не видит, какую
 * запись читает. Эталон (RssReader.chrome, titleHeading): заголовок — отдельный
 * heading в панели.
 *
 * Кейсы:
 *   A1 — в панели есть heading (h1..h6), текст которого содержит title записи;
 *   A2 — этот heading видим (rect > 0) и НЕ лежит в .sr-only (замер по видимому
 *        тексту, а не по aria-live дублю);
 *   B1 — страж: ссылка источника цела (href === item.link, target=_blank,
 *        rel noopener noreferrer);
 *   B2 — страж: тулбар (3 кнопки с aria-label) и блок описания целы (текст
 *        описания или плейсхолдер reader.noDescription).
 * До правки A1/A2 красные (heading'ов в панели нет вовсе), B1/B2 зелёные.
 *
 * Харнес READ-ONLY: запись выбирается через localStorage['rss-reader:selection:1']
 * + reload (клик по записи = мутация: isSetClickedRssToRead=true пометил бы её
 * прочитанной). Прошлый выбор запоминается и возвращается в finally.
 *
 * Запуск: node .e2e-fixtures/def22-content-title.js   (стенд: бэкенд :8080, Vite :5173)
 */
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const NO_DESC = "Описание недоступно"; // reader.noDescription, ru

// Сущности в описании фида доходят до DOM раскодированными — сравниваем по
// тому же виду, иначе страж B2 даст ложный FAIL на «&amp;».
const decode = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

run("def22-content-title", async ({ page, diag }) => {
  const out = { cases: [] };

  // Запись с непустым описанием — чтобы страж B2 мерил живой блок описания.
  const list = await api("GET", `/rss/list/${USER_ID}`);
  const items = Array.isArray(list.body) ? list.body : [];
  let item = null;
  for (const it of items.slice(0, 8)) {
    const full = await api("GET", `/rss/rss/${it.id}`);
    if (full.status !== 200 || !full.body) continue;
    const desc = String(
      (full.body.itemPayload && full.body.itemPayload.description) || full.body.description || "",
    );
    const descText = decode(desc.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    if (descText.length > 0) {
      item = { id: it.id, title: full.body.title, link: full.body.link, descSlice: descText.slice(0, 25) };
      break;
    }
  }
  if (!item) {
    return { fatal: "no item with a non-empty description in the first 8", listStatus: list.status };
  }
  out.item = { id: item.id, title: item.title, link: item.link, descSlice: item.descSlice };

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
    // Ждём полный ответ GET /rss/rss/{id}: описание и title панели приходят только
    // с ним (в GET /rss/list description=null).
    await page.waitForFunction(
      (id) => window.__h && window.__h.reqs.some((r) => r.p === `/rss/rss/${id}` && r.s === 200),
      item.id,
      { timeout: 20000 },
    );
    await page.waitForTimeout(400); // React рисует панель после ответа.

    const m = await page.evaluate(() => {
      const pane = document.getElementById("reader-content-pane");
      if (!pane) return { paneFound: false };
      const headings = [...pane.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => {
        const r = h.getBoundingClientRect();
        return {
          tag: h.tagName,
          text: (h.textContent || "").replace(/\s+/g, " ").trim(),
          visible: r.height > 0 && r.width > 0,
          inSrOnly: !!h.closest(".sr-only"),
        };
      });
      const link = pane.querySelector('a[target="_blank"]');
      return {
        paneFound: true,
        headings,
        link: link ? { href: link.getAttribute("href"), rel: link.getAttribute("rel") } : null,
        buttons: [...pane.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")),
        text: (pane.textContent || "").replace(/\s+/g, " ").trim().slice(0, 400),
      };
    });

    const titleHeading = m.paneFound ? m.headings.find((h) => h.text.includes(item.title)) : undefined;

    out.cases.push({
      key: "A1 (заголовок записи виден heading'ом в панели)",
      headings: m.paneFound ? m.headings.map((h) => `${h.tag}: ${h.text.slice(0, 60)}`) : [],
      pass: !!titleHeading,
    });
    out.cases.push({
      key: "A2 (heading видим и не sr-only — не aria-live дубль)",
      heading: titleHeading || null,
      pass: !!titleHeading && titleHeading.visible && !titleHeading.inSrOnly,
    });
    out.cases.push({
      key: "B1 (страж: ссылка источника цела)",
      link: m.paneFound ? m.link : null,
      pass:
        !!m.link &&
        m.link.href === item.link &&
        /noopener/.test(m.link.rel || "") &&
        /noreferrer/.test(m.link.rel || ""),
    });
    out.cases.push({
      key: "B2 (страж: тулбар и блок описания целы)",
      buttons: m.paneFound ? m.buttons : [],
      pass:
        m.paneFound &&
        m.buttons.length === 3 &&
        m.buttons.every(Boolean) &&
        (m.text.includes(item.descSlice) || m.text.includes(NO_DESC)),
    });

    out.diag = await diag();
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