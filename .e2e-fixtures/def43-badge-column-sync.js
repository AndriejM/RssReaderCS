/**
 * DEF-43 (P3) — бейдж непрочитанного и колонка фидов расходятся (кейс S12-1).
 *
 * Заголовок вкладки обновляет опрос useUnreadBadge'а — GET /rss/unread-count/{id}
 * раз в 60 с, а счётчики колонки фидов считаются из GET /rss/list/{id}, у которого
 * своего опроса нет: запрос перезапускается только действием пользователя
 * (invalidate). Когда число на сервере меняется без действия в UI (планировщик,
 * API), заголовок обновляется, а колонка продолжает показывать старое число до
 * следующего действия пользователя.
 *
 * Правка: опрос хука сравнивает число с предыдущим и при изменении зовёт
 * onCountChange → читалка перезагружает список (reloadList).
 *
 * Сценарии харнеса:
 *   B1 — базовая линия: сумма «Все фиды» == длина списка на сервере (±8); заголовок
 *        и серверное число пишутся в отчёт, но НЕ сравниваются — бейдж ограничен
 *        (99+), а на стенде 400+ непрочитанных, значение заголовка неинформативно;
 *   B2 — внешняя мутация: MARK_COUNT=20 самых старых записей помечаются прочитанными
 *        через API (число падает на 20);
 *   B3 — ожидание следующего опроса (новый unread-count-запрос в сетевом логе; до
 *        двух попыток — запрос, уже летевший в момент мутации, мог ответить старым
 *        числом), +2 с читалке на перезагрузку списка:
 *        B3a опрос случился (появился новый unread-count-запрос);
 *        B3b колонка догнала: сумма меньше базовой минимум на 5 (на HEAD колонка не
 *            перезагружается вовсе и остаётся равной базовой — FAIL);
 *        B3c колонка ≈ список на сервере: |сумма - serverListLen| <= 6
 *            (на HEAD расхождение >= 15 — FAIL);
 *   B4 — откат: mark-unread ×20, записи вернулись в список (страж: все 20), выбор
 *        возвращён прежним (ловушка DEF-31: читалка пишет выбор при монтировании
 *        без клика).
 *
 * Допуски подобраны под всплесковый дрейф планировщика стенда (NNM-Club/Rutor
 * приносят записи пачками: замечено +3 за 2-секундное окно, в остальных окнах — 0).
 * Мутация 20 записей отделена от дрейфа с запасом: на HEAD расхождение B3c >= 15,
 * после правки — <= 5 (дрейф окна досадки).
 *
 * Мутация обратима: POST /rss/rss/{id}/mark-unread возвращает запись в NEW и снимает
 * read-маркер (прецедент DEF-23). Профиль и конфигурация фидов не трогаются.
 *
 * Замер «до»/«после» — один и тот же харнес на разном коде (§6 хендоффа 05.12):
 * прогон на HEAD → out/def43-badge-column-sync-before.json (копируется после прогона),
 * правка → прогон → out/def43-badge-column-sync.json.
 *
 * Запуск: node .e2e-fixtures/def43-badge-column-sync.js
 * (стенд: бэкенд :8080, Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, api, APP } = require("./harness");

const MARK_COUNT = 20;
const DRIFT = 3; // всплеск планировщика стенда: замечено +3 записи за 2-секундное окно
// Колонка должна уменьшиться минимум на CATCHUP_MARGIN (мутация 20, допуск на дрейф
// окна — до 15). На HEAD колонка не перезагружается вовсе и остаётся равной базовой.
const CATCHUP_MARGIN = 5;

const runId = Date.now().toString(36);

run("def43-badge-column-sync", async ({ page, snap, keep }) => {
  const out = { runId, cases: [] };
  keep(out);
  await page.addInitScript(installPatch);

  const cfg = await api("GET", "/app-config/get");
  const userId = cfg.body && cfg.body.appConfigPayload ? cfg.body.appConfigPayload.defaultUserId : null;
  out.userId = userId;
  if (!userId) {
    return { fatal: "no defaultUserId in app-config", out };
  }

  const serverUnread = async () => {
    const r = await api("GET", `/rss/unread-count/${userId}`);
    return r.body && r.body.unread !== undefined ? r.body.unread : null;
  };
  const serverList = async () => (await api("GET", `/rss/list/${userId}`)).body;

  /** Колонка фидов: сумма «Все фиды», строки фидов, строка счётчика, заголовок. */
  const readColumn = () =>
    page.evaluate(() => {
      const num = (option) => {
        const spans = option ? option.querySelectorAll("span") : [];
        if (!spans.length) return NaN;
        return Number((spans[spans.length - 1].textContent || "").trim());
      };
      const perFeed = [...document.querySelectorAll("[data-feed-option-index]")]
        .filter((o) => o.getAttribute("data-feed-option-index") !== "0")
        .map((o) => {
          const nameEl = o.querySelector("span[title]");
          return { name: nameEl ? nameEl.textContent.trim() : "", unread: num(o) };
        });
      const line = (document.body.innerText.split("\n").find((l) => l.includes("показано")) || "")
        .replace(/\s+/g, " ")
        .trim();
      return {
        title: document.title,
        allFeeds: num(document.querySelector('[data-feed-option-index="0"]')),
        perFeed,
        counterLine: line || null,
        headlines: document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length,
      };
    });

  const selKey = `rss-reader:selection:${userId}`;
  let savedSelection = null;

  try {
    // ── B1: базовая линия ────────────────────────────────────────────────────────────
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    // Снимок выбора до того, как читалка его перепишет (DEF-31: эффект пишет
    // rss-reader:selection:<userId> при монтировании, без клика).
    savedSelection = await page.evaluate((k) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    }, selKey);
    out.savedSelection = savedSelection;

    await page.waitForSelector('[role="listbox"][aria-label="Заголовки"] [role="option"]', { timeout: 20000 });
    await page.waitForSelector('[data-feed-option-index="0"]', { timeout: 20000 });
    await page.waitForTimeout(1500); // дать списку и user-config осесть

    const base = await readColumn();
    const baseList = await serverList();
    const baseUnread = await serverUnread();
    const baseListLen = Array.isArray(baseList) ? baseList.length : -1;
    out.baseline = { ...base, serverListLen: baseListLen, serverUnread: baseUnread };

    out.cases.push({
      id: "B1",
      what: "базовая линия: сумма колонки фидов == длина списка на сервере",
      expected: "|allFeeds - serverListLen| <= 8 (дрейф планировщика за окно замера)",
      actual: { allFeeds: base.allFeeds, serverListLen: baseListLen, title: base.title, serverUnread: baseUnread },
      pass: Math.abs(base.allFeeds - baseListLen) <= 8,
    });

    // ── B2: внешняя мутация — прочитанные через API, без действия в UI ───────────────
    let selectedId = null;
    try {
      selectedId = savedSelection ? JSON.parse(savedSelection).rssId ?? null : null;
    } catch {
      selectedId = null;
    }
    const byFreshness = (a, b) =>
      Date.parse(a.pubDate || a.fetchedAt || "") - Date.parse(b.pubDate || b.fetchedAt || "");
    const targets = (Array.isArray(baseList) ? baseList : [])
      .filter((i) => i.id !== null && i.id !== selectedId)
      .sort(byFreshness)
      .slice(0, MARK_COUNT);
    out.targets = targets.map((i) => ({ id: i.id, title: (i.title || "").slice(0, 60) }));
    if (targets.length < MARK_COUNT) {
      return { fatal: `недостаточно записей в списке для мутации (${targets.length})`, out };
    }

    out.markReadStatuses = [];
    for (const t of targets) {
      out.markReadStatuses.push((await api("POST", `/rss/rss/${t.id}/mark-read`)).status);
    }
    const mutUnread = await serverUnread();
    const mutList = await serverList();
    out.afterMutation = {
      serverUnread: mutUnread,
      serverListLen: Array.isArray(mutList) ? mutList.length : -1,
    };
    out.cases.push({
      id: "B2",
      what: `внешняя мутация: ${MARK_COUNT} записей помечены прочитанными через API`,
      expected: { statuses: `200 ×${MARK_COUNT}`, countDrop: `~${MARK_COUNT} (±${DRIFT})` },
      actual: {
        statuses: out.markReadStatuses,
        countDrop: baseUnread !== null && mutUnread !== null ? baseUnread - mutUnread : null,
      },
      pass:
        out.markReadStatuses.every((s) => s === 200) &&
        baseUnread !== null &&
        mutUnread !== null &&
        Math.abs(baseUnread - mutUnread - MARK_COUNT) <= DRIFT,
    });

    // ── B3: дождаться следующего опроса и померить колонку ───────────────────────────
    let polls = 0;
    let after = null;
    let afterListLen = -1;
    for (let attempt = 0; attempt < 2; attempt++) {
      const reqsBefore = await page.evaluate(() =>
        window.__h ? window.__h.reqs.filter((r) => /unread-count/.test(r.p)).length : 0,
      );
      // Ожидание по сетевому логу, polling: 500 — rAF в фоновой вкладке не крутится
      // (ловушка DEF-5). Вкладка харнеса может быть в фоне: опрос хука — setInterval,
      // Chrome его в фоне не душит (интервал уже 60 с).
      await page.waitForFunction(
        (n) => (window.__h ? window.__h.reqs.filter((r) => /unread-count/.test(r.p)).length : 0) > n,
        reqsBefore,
        { timeout: 90000, polling: 500 },
      );
      polls++;
      // Правка перезагружает список сразу после заголовка (~100 мс) — дать 2 с с запасом.
      // Окно короче — меньше всплеск планировщика успевает исказить сверку B3c.
      await page.waitForTimeout(2000);
      after = await readColumn();
      const listNow = await serverList();
      afterListLen = Array.isArray(listNow) ? listNow.length : -1;
      if (after.allFeeds < base.allFeeds - CATCHUP_MARGIN) {
        break; // колонка заметно уменьшилась — догнала, вторая попытка не нужна
      }
    }
    out.afterPoll = { ...after, polls, serverListLen: afterListLen };
    out.network = await page.evaluate(() => ({
      listReqs: window.__h.reqs.filter((r) => /\/rss\/list\//.test(r.p)).map((r) => r.s + "@" + r.t),
      unreadReqs: window.__h.reqs.filter((r) => /unread-count/.test(r.p)).map((r) => r.s + "@" + r.t),
    }));

    out.cases.push({
      id: "B3a",
      what: "опрос случился: новый unread-count-запрос появился в сетевом логе",
      expected: "polls >= 1",
      actual: { polls },
      pass: polls >= 1,
    });
    out.cases.push({
      id: "B3b",
      what: "колонка фидов догнала внешнее изменение числа (без действия пользователя)",
      expected: `allFeeds < baseline - ${CATCHUP_MARGIN} (на HEAD остаётся равной базовой)`,
      actual: { baseline: base.allFeeds, after: after.allFeeds, polls },
      pass: after.allFeeds < base.allFeeds - CATCHUP_MARGIN,
    });
    out.cases.push({
      id: "B3c",
      what: "колонка фидов ≈ список на сервере (источник правды для счётчиков)",
      expected: "|allFeeds - serverListLen| <= 6 (дрейф окна досадки)",
      actual: { allFeeds: after.allFeeds, serverListLen: afterListLen },
      pass: Math.abs(after.allFeeds - afterListLen) <= 6,
    });
  } finally {
    // ── B4: откат — записи обратно в NEW, выбор прежним ──────────────────────────────
    out.restore = { markUnreadStatuses: [], backInList: 0, serverUnread: null, errors: [] };
    try {
      for (const t of out.targets || []) {
        out.restore.markUnreadStatuses.push((await api("POST", `/rss/rss/${t.id}/mark-unread`)).status);
      }
      const listAfter = await serverList();
      const ids = new Set((Array.isArray(listAfter) ? listAfter : []).map((i) => i.id));
      out.restore.backInList = (out.targets || []).filter((t) => ids.has(t.id)).length;
      out.restore.serverUnread = await serverUnread();
    } catch (e) {
      out.restore.errors.push(String(e).slice(0, 200));
    }
    try {
      await page.evaluate(
        ([k, v]) => {
          try {
            if (v === null) localStorage.removeItem(k);
            else localStorage.setItem(k, v);
          } catch {
            // выбор — best effort
          }
        },
        [selKey, savedSelection],
      );
    } catch (e) {
      out.restore.errors.push("selection: " + String(e).slice(0, 120));
    }
    out.cases.push({
      id: "B4",
      what: "откат: записи вернулись в список (NEW), выбор возвращён",
      expected: { backInList: MARK_COUNT, statuses: `200 ×${MARK_COUNT}` },
      actual: out.restore,
      pass:
        out.restore.backInList === MARK_COUNT &&
        (out.restore.markUnreadStatuses || []).every((s) => s === 200),
    });
    out.diag = { end: await snap("end") };
  }

  return out;
});