/**
 * Кандидат БЕЗ ID (очередь handoff-05-12 §5; детали — журнал §35.6):
 * смена defaultUserId через карточку «Конфигурация приложения» на /settings,
 * не выходя с страницы.
 *
 * В jsdom тот же переход (updateUserId ДРУГИМ значением при живых компонентах)
 * зацикливает связку zustand+leo-query до OOM воркера (§35.6: «переподписка не
 * находит устойчивого состояния и копит аллокации»; цикл не в рендерах и не в
 * API-обращениях). В браузере сценарий ни разу не замерялся: чтобы утверждать,
 * что шторм повторяется в Chrome, нужен прогон со snapshot/restore app-config
 * и счётчиком запросов; если шторма нет — кандидат закрывается как «только в jsdom».
 *
 * Сценарий (страница /settings, карточка «Конфигурация приложения» + её диалог):
 *   A1 — baseline: /settings жив, карточка видна, запросы улеглись;
 *   A2 — диалог открыт, в Select выбран временный пользователь, submit активен;
 *   A3 — окно наблюдения ~15 с после submit: таймлайн запросов (детектор шторма),
 *        heap (page.metrics + performance.memory), dom, uncaughtShown,
 *        детекция перезагрузки (framenavigated + context-destroyed);
 *        зеркала beforeunload (starts/completions) показывают, что успело уйти
 *        из живого приложения до unload;
 *   A4 — после перезагрузки: приложение живо (карточка видна), URL /settings,
 *        «Текущий пользователь» в карточке = временный, запросы улеглись;
 *   A5 — стражи: uncaughtShown === 0; app-config идентичен после отката;
 *        временный пользователь удалён;
 *   B  — аварийный путь: GET set-current-user подменяется на 500 (мок через
 *        sessionStorage.__mock), reload НЕ происходит — единственный способ
 *        получить изменение зависимостей (updateUserId другим значением) в
 *        живом приложении: сохранение прошло (инвалидация отработала, новый
 *        app-config в сторе), а переключение упало → тост, страница живёт.
 *        Если бы цикл zustand+leo-query из §35.6 был багом браузера (а не
 *        jsdom), он проявился бы здесь. Наблюдение 10 с: шторм/heap/запросы/
 *        здоровье страницы/тост об ошибке.
 *
 * Вердикт:
 *   - шторм (взрыв запросов / рост heap / отклик пропал) → дефект подтверждён,
 *     заводить ID (следующий свободный — DEF-78);
 *   - иначе → «не воспроизводится в Chrome (только в jsdom)».
 *
 * Мутации и откат (§14.7 п.7):
 *   - POST /user/create — временный пользователь; в finally DELETE
 *     /user-config/delete/{id} (текущий пользователь к этому моменту уже
 *     переключён на DEFAULT, иначе 409 — DEF-27);
 *   - снимок GET /app-config/get → в finally POST /app-config/save целиком;
 *   - в finally GET /app-config/set-current-user/{исходный} — текущий пользователь
 *     и планировщик возвращаются;
 *   - localStorage (rss-language, rss-reader:settings, vite-ui-theme) снимается
 *     до прогона и восстанавливается в finally — вкладка делит хранилище
 *     с вкладками пользователя;
 *   - харнес открывает СВОЮ вкладку и закрывает её в finally (run()).
 *
 * Запуск: node .e2e-fixtures/cand-profile-switch.js
 *   (стенд: бэкенд :8080, Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, api, APP } = require("./harness");

const TEMP_NAME = "CAND-SWITCH";
const OBSERVE_MS = 15000;
const POLL_MS = 300;
// Пороги «шторма»: в штатном сценарии до перезагрузки уходит ~5 запросов
// (POST save, GET app-config/get по инвалидации, GET user-config/find,
// GET user-config/{id}/settings, GET set-current-user), после — ещё ~5.
const STORM_REQS = 25;
const STORM_HEAP_MB = 250;

run("cand-profile-switch", async ({ page, diag }) => {
  const out = { cases: [] };

  // ── Снимки (Node) ────────────────────────────────────────────────────────────
  const snapCfg = await api("GET", "/app-config/get");
  if (snapCfg.status !== 200) {
    return { fatal: "app-config snapshot failed", snapCfg };
  }
  const original = snapCfg.body;
  const currentUserId = original?.appConfigPayload?.defaultUserId;

  const created = await api("POST", "/user/create", { userName: TEMP_NAME });
  const tempUser = created.body && created.body.id ? created.body : null;
  if (!tempUser) {
    return { fatal: "temp user create failed", created };
  }
  out.tempUser = tempUser;

  const restore = async () => {
    const steps = {};
    // 1. Текущий пользователь → исходный (валидирует и перезапускает планировщик).
    steps.setCurrent = await api("GET", `/app-config/set-current-user/${currentUserId}`);
    // 2. app-config — целиком (атомарных полей нет, сравнение строгое).
    steps.saveCfg = await api("POST", "/app-config/save", original);
    // 3. Временный пользователь — только после переключения текущего.
    steps.deleteTemp = await api("DELETE", `/user-config/delete/${tempUser.id}`);
    const after = await api("GET", "/app-config/get");
    const usersAfter = await api("GET", "/user/find");
    steps.cfgIdentical = JSON.stringify(after.body) === JSON.stringify(original);
    steps.tempGone = Array.isArray(usersAfter.body)
      ? !usersAfter.body.some((u) => u.id === tempUser.id)
      : null;
    return steps;
  };

  try {
    await page.addInitScript(installPatch);
    // Зеркало лога запросов до перезагрузки: window.__h гибнет вместе с документом,
    // а sessionStorage переживает reload. Позволяет проверить, успело ли изменение
    // зависимостей (updateUserId другим значением) произойти в живом приложении
    // до reload — без этого замер не отличает «шторма нет» от «сценарий не случился».
    await page.addInitScript(() => {
      addEventListener("beforeunload", () => {
        try {
          sessionStorage.setItem(
            "__preReqs",
            JSON.stringify(window.__h ? window.__h.reqs : []),
          );
        } catch (e) {}
      });
    });
    // Журнал ЗАВОДИМОСТИ запросов (XHR open): completions пишутся на loadend, и
    // запрос, всё ещё в полёте в момент unload, в журнал completions не попадает.
    // Без этого нельзя отличить «запрос не уходил» от «ушёл, но не завершился».
    await page.addInitScript(() => {
      window.__hStarts = [];
      const RealOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        try {
          window.__hStarts.push({
            m: String(method).toUpperCase(),
            p: String(url)
              .split("?")[0]
              .replace(/^https?:\/\/[^/]+/, ""),
            t: Math.round(performance.now()),
          });
        } catch (e) {}
        return RealOpen.call(this, method, url, ...rest);
      };
      addEventListener("beforeunload", () => {
        try {
          sessionStorage.setItem(
            "__preStarts",
            JSON.stringify(window.__hStarts || []),
          );
          sessionStorage.setItem(
            "__preUnloadAt",
            String(Math.round(performance.now())),
          );
        } catch (e) {}
      });
    });
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });

    // Снимок localStorage: вкладка делит хранилище с вкладками пользователя.
    out.lsBefore = await page.evaluate(() => ({
      lang: localStorage.getItem("rss-language"),
      settings: localStorage.getItem("rss-reader:settings"),
      theme: localStorage.getItem("vite-ui-theme"),
    }));

    // ── A1: baseline ───────────────────────────────────────────────────────────
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("[data-slot='card-title']")].some((el) =>
          (el.textContent || "").includes("Конфигурация приложения"),
        ),
      { timeout: 20000 },
    );
    await page.waitForTimeout(1500); // пауза: запросы должны улечься
    out.baseline = await diag();
    out.baselineReqs = await page.evaluate(() =>
      (window.__h ? window.__h.reqs : []).map((r) => r.m + " " + r.p),
    );

    // ── A2: диалог + выбор временного пользователя ─────────────────────────────
    await page
      .getByRole("button", { name: "Изменить конфигурацию приложения" })
      .click();
    await page.waitForSelector("[role='dialog']", { timeout: 10000 });
    await page.waitForTimeout(400);

    const combo = page.locator("[role='dialog'] button[role='combobox']").first();
    out.dialog = { comboFound: (await combo.count()) > 0 };
    if (!out.dialog.comboFound) {
      return { ...out, fatal: "user Select not found in dialog" };
    }
    out.dialog.triggerTextBefore = (await combo.innerText()).trim();
    await combo.click();
    await page.waitForTimeout(400);
    const opt = page.locator("[role='option']").filter({ hasText: TEMP_NAME }).first();
    out.dialog.optionFound = (await opt.count()) > 0;
    if (!out.dialog.optionFound) {
      await page.keyboard.press("Escape");
      return { ...out, fatal: "temp user option not found in dialog Select" };
    }
    await opt.click();
    await page.waitForTimeout(400);
    out.dialog.triggerTextAfter = (await combo.innerText()).trim();

    const submit = page.locator("[role='dialog'] button[type='submit']").first();
    out.dialog.submitDisabled =
      (await submit.count()) > 0 ? await submit.isDisabled() : null;
    if (out.dialog.submitDisabled !== false) {
      await page.keyboard.press("Escape");
      return { ...out, fatal: "submit disabled after selecting temp user" };
    }

    // ── A3: submit + окно наблюдения ───────────────────────────────────────────
    const navs = [];
    page.on("framenavigated", (f) => {
      if (f === page.mainFrame()) navs.push({ t: Date.now(), url: f.url() });
    });

    const t0 = Date.now();
    await submit.click();
    const preSamples = [];
    const postSamples = [];
    let navSeen = false;
    let lastPre = null; // последний снимок до перезагрузки (несёт разбивку запросов)
    let preReqsMax = 0;
    let ctxDestroyed = 0;

    while (Date.now() - t0 < OBSERVE_MS) {
      const t = Date.now() - t0;
      let heapMB = null;
      let nodes = null;
      try {
        const m = await page.metrics();
        heapMB = +(m.JSHeapUsedSize / 1048576).toFixed(1);
        nodes = m.Nodes;
      } catch {}
      let d = null;
      try {
        d = await page.evaluate(() => {
          const mem = performance.memory ? performance.memory.usedJSHeapSize : 0;
          return {
            url: location.pathname,
            dom: document.getElementsByTagName("*").length,
            heapMB: +(mem / 1048576).toFixed(1),
            reqs: window.__h ? window.__h.reqs.length : -1,
            uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
            reqsAll: window.__h
              ? window.__h.reqs.map((r) => r.m + " " + r.p)
              : [],
          };
        });
      } catch {
        d = null;
      }
      if (navs.length > 0) navSeen = true;
      const sample = {
        t,
        heapMB: heapMB !== null ? heapMB : d ? d.heapMB : null,
        dom: nodes !== null ? nodes : d ? d.dom : null,
        reqs: d ? d.reqs : null,
        uncaughtShown: d ? d.uncaughtShown : null,
        url: d ? d.url : null,
        err: d ? undefined : "context-destroyed",
      };
      if (!navSeen) {
        preSamples.push(sample);
        if (!d) ctxDestroyed++;
        else {
          if (d.reqs > preReqsMax) preReqsMax = d.reqs;
          lastPre = { t, reqs: d.reqs, reqsAll: d.reqsAll, uncaughtShown: d.uncaughtShown };
        }
      } else {
        postSamples.push(sample);
      }
      await page.waitForTimeout(POLL_MS);
    }

    out.observe = {
      preSamples,
      postSamples,
      navs: navs.map((n) => ({ at: n.t - t0, url: n.url })),
      preReqsMax,
      ctxDestroyed,
      lastPre,
    };

    // ── A4: здоровье после перезагрузки ────────────────────────────────────────
    out.reloaded = navs.length > 0;
    if (out.reloaded) {
      // Лог запросов до перезагрузки (зеркало beforeunload): видно, успели ли
      // запросы под нового пользователя уйти из живого приложения до reload.
      // Starts — заведомость (open), Reqs — завершения (loadend).
      out.preReload = await page
        .evaluate(() => {
          const get = (k) => {
            try {
              return JSON.parse(sessionStorage.getItem(k) || "null");
            } catch {
              return null;
            }
          };
          let unloadAt = null;
          try {
            unloadAt = sessionStorage.getItem("__preUnloadAt");
          } catch {}
          return {
            starts: get("__preStarts"),
            completions: get("__preReqs"),
            unloadAt: unloadAt === null ? null : Number(unloadAt),
          };
        })
        .catch((e) => ({ error: String((e && e.message) || e).slice(0, 200) }));
      out.preReloadReqs = Array.isArray(out.preReload?.completions)
        ? out.preReload.completions
        : null;
      try {
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-slot='card-title']")].some((el) =>
              (el.textContent || "").includes("Конфигурация приложения"),
            ),
          { timeout: 20000 },
        );
        out.cardAfterReload = true;
      } catch {
        out.cardAfterReload = false;
      }
      await page.waitForTimeout(5000); // стабилизация
      out.afterReload = await page
        .evaluate(() => {
          const mem = performance.memory ? performance.memory.usedJSHeapSize : 0;
          const card = [...document.querySelectorAll("[data-slot='card']")].find((c) =>
            (c.textContent || "").includes("Конфигурация приложения"),
          );
          let userRow = null;
          if (card) {
            const rows = [
              ...card.querySelectorAll("[data-slot='table-body'] [data-slot='table-row']"),
            ];
            for (const r of rows) {
              const cells = [...r.querySelectorAll("[data-slot='table-cell']")];
              const name = (cells[0]?.textContent || "").trim();
              if (name.includes("Текущий пользователь")) {
                userRow = (cells[1]?.textContent || "").trim();
              }
            }
          }
          return {
            url: location.pathname,
            dom: document.getElementsByTagName("*").length,
            heapMB: +(mem / 1048576).toFixed(1),
            reqs: window.__h ? window.__h.reqs.length : -1,
            reqsAll: window.__h
              ? window.__h.reqs.map((r) => r.m + " " + r.p)
              : [],
            uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
            userRow,
          };
        })
        .catch((e) => ({ error: String((e && e.message) || e).slice(0, 200) }));
      // Покой: через 3 с запросы не должны расти (непрерывный опрос = шторм).
      if (out.afterReload && typeof out.afterReload.reqs === "number") {
        const r1 = out.afterReload.reqs;
        await page.waitForTimeout(3000);
        const r2 = await page
          .evaluate(() => (window.__h ? window.__h.reqs.length : -1))
          .catch(() => -2);
        out.afterReload.reqsDelta3s = r2 - r1;
        out.afterReload.reqsFinal = r2;
      }
    }
    out.diagFinal = await diag().catch(() => null);

    // ── B: аварийный путь — set-current-user подменяется на 500 ────────────────
    // В штатном пути (A) reload всегда опережает изменение зависимостей: новый
    // app-config приходит за ~1 мс до unload, и updateUserId(другим значением)
    // не успевает запустить повторные запросы. Единственный способ получить
    // изменение зависимостей в живом приложении — когда reload НЕ происходит:
    // сохранение прошло (инвалидация отработала, новый app-config в сторе),
    // а set-current-user упал → catch → тост, страница живёт. Если бы цикл
    // zustand+leo-query из §35.6 был настоящим багом браузера (а не jsdom),
    // он проявился бы именно здесь.
    out.b = {};
    try {
      // Сброс бэкенда на исходного пользователя: A переключила его на временного.
      out.b.reset = (await api("GET", `/app-config/set-current-user/${currentUserId}`)).status;
      // Свежий документ на /settings (после reload A приложение было на временном).
      await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
      await page.evaluate(() => {
        try {
          sessionStorage.removeItem("__preReqs");
          sessionStorage.removeItem("__preStarts");
          sessionStorage.removeItem("__preUnloadAt");
        } catch (e) {}
      });
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll("[data-slot='card-title']")].some((el) =>
            (el.textContent || "").includes("Конфигурация приложения"),
          ),
        { timeout: 20000 },
      );
      await page.waitForTimeout(1000);
      out.b.baseline = await diag();
      out.b.baselineReqs = await page.evaluate(() =>
        (window.__h ? window.__h.reqs : []).map((r) => r.m + " " + r.p),
      );

      // Мок: set-current-user → 500. Патч читает sessionStorage.__mock на КАЖДЫЙ
      // запрос, поэтому достаточно записать его через evaluate (addInitScript не нужен).
      await page.evaluate(() => {
        try {
          sessionStorage.setItem(
            "__mock",
            JSON.stringify({ statuses: { "GET ^/app-config/set-current-user/\\d+$": 500 } }),
          );
        } catch (e) {}
      });

      await page
        .getByRole("button", { name: "Изменить конфигурацию приложения" })
        .click();
      await page.waitForSelector("[role='dialog']", { timeout: 10000 });
      await page.waitForTimeout(400);
      const comboB = page.locator("[role='dialog'] button[role='combobox']").first();
      out.b.comboFound = (await comboB.count()) > 0;
      await comboB.click();
      await page.waitForTimeout(400);
      const optB = page.locator("[role='option']").filter({ hasText: TEMP_NAME }).first();
      out.b.optionFound = (await optB.count()) > 0;
      if (!out.b.optionFound) {
        await page.keyboard.press("Escape");
        out.b.fatal = "temp user option not found";
      } else {
        await optB.click();
        await page.waitForTimeout(400);
        const submitB = page.locator("[role='dialog'] button[type='submit']").first();
        out.b.submitDisabled =
          (await submitB.count()) > 0 ? await submitB.isDisabled() : null;
        if (out.b.submitDisabled === false) {
          const tB = Date.now();
          await submitB.click();
          const samplesB = [];
          while (Date.now() - tB < 10000) {
            let d = null;
            try {
              d = await page.evaluate(() => {
                const mem = performance.memory
                  ? performance.memory.usedJSHeapSize
                  : 0;
                return {
                  url: location.pathname,
                  dom: document.getElementsByTagName("*").length,
                  heapMB: +(mem / 1048576).toFixed(1),
                  reqs: window.__h ? window.__h.reqs.length : -1,
                  uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
                };
              });
            } catch {
              d = null;
            }
            samplesB.push(
              d
                ? { t: Date.now() - tB, ...d }
                : { t: Date.now() - tB, err: "context-destroyed" },
            );
            await page.waitForTimeout(300);
          }
          out.b.samples = samplesB;
          out.b.final = await page
            .evaluate(() => {
              const mem = performance.memory
                ? performance.memory.usedJSHeapSize
                : 0;
              return {
                url: location.pathname,
                dom: document.getElementsByTagName("*").length,
                heapMB: +(mem / 1048576).toFixed(1),
                reqs: window.__h ? window.__h.reqs.length : -1,
                reqsAll: window.__h
                  ? window.__h.reqs.map((r) => r.m + " " + r.p)
                  : [],
                uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
              };
            })
            .catch((e) => ({ error: String((e && e.message) || e).slice(0, 200) }));
          // Покой: через 3 с запросы не должны расти.
          if (out.b.final && typeof out.b.final.reqs === "number") {
            const r1 = out.b.final.reqs;
            await page.waitForTimeout(3000);
            const r2 = await page
              .evaluate(() => (window.__h ? window.__h.reqs.length : -1))
              .catch(() => -2);
            out.b.reqsDelta3s = r2 - r1;
            out.b.reqsFinal = r2;
          }
          // Тост об ошибке (catch в modifyApp) и здоровье страницы.
          out.b.toasts = await page
            .evaluate(() =>
              [...document.querySelectorAll("[data-sonner-toast]")]
                .map((x) => (x.textContent || "").trim())
                .filter(Boolean),
            )
            .catch(() => null);
          out.b.cardAlive = await page
            .evaluate(
              () =>
                [...document.querySelectorAll("[data-slot='card-title']")].some((el) =>
                  (el.textContent || "").includes("Конфигурация приложения"),
                ),
            )
            .catch(() => null);
          // Изменение зависимостей в живом приложении: ушли ли запросы под
          // временного пользователя (повторные проходы getUserConfig/getUserSettings).
          const reqsAllB = out.b.final && Array.isArray(out.b.final.reqsAll) ? out.b.final.reqsAll : [];
          out.b.depChangeReqs = reqsAllB.filter(
            (r) =>
              r.includes(`/user-config/find/${tempUser.id}`) ||
              r.includes(`/user-config/${tempUser.id}/settings`),
          );
          const heapsB = samplesB.map((s) => s.heapMB).filter((x) => typeof x === "number");
          out.b.heapPeak = heapsB.length ? Math.max(...heapsB) : null;
          out.b.reqsMax = Math.max(0, ...samplesB.map((s) => (typeof s.reqs === "number" ? s.reqs : 0)));
          out.b.stormSuspect =
            out.b.reqsMax > STORM_REQS ||
            (out.b.heapPeak !== null && out.b.heapPeak > STORM_HEAP_MB) ||
            samplesB.some((s) => s.err);
        }
      }
    } catch (e) {
      out.b.error = String((e && e.message) || e).slice(0, 300);
    }
  } finally {
    // localStorage — обратно (только если снимок успели снять).
    if (out.lsBefore) {
      try {
        await page.evaluate((ls) => {
          try {
            const put = (k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v));
            put("rss-language", ls.lang);
            put("rss-reader:settings", ls.settings);
            put("vite-ui-theme", ls.theme);
          } catch (e) {}
        }, out.lsBefore);
      } catch (e) {
        out.lsRestoreError = String((e && e.message) || e).slice(0, 200);
      }
    }
    out.cleanup = await restore();
  }

  // ── Вердикт ──────────────────────────────────────────────────────────────────
  const obs = out.observe || {};
  const heaps = [...(obs.preSamples || []), ...(obs.postSamples || [])]
    .map((s) => s.heapMB)
    .filter((x) => typeof x === "number");
  const heapPeak = heaps.length ? Math.max(...heaps) : null;
  const stormSuspect =
    (obs.preReqsMax || 0) > STORM_REQS ||
    (out.afterReload && out.afterReload.reqs > STORM_REQS) ||
    (heapPeak !== null && heapPeak > STORM_HEAP_MB) ||
    (out.reloaded === true && out.cardAfterReload === false);
  // Успели ли запросы под НОВОГО пользователя уйти из живого приложения до reload
  // (зеркало beforeunload: starts — заведомость, completions — завершения).
  // null — зеркала нет (reload не случился или не снялось).
  const tempIdStr = String(tempUser.id);
  const allPre = [
    ...(Array.isArray(out.preReload?.starts) ? out.preReload.starts : []),
    ...(Array.isArray(out.preReload?.completions) ? out.preReload.completions : []),
  ];
  const depChangeVisible = allPre.length
    ? allPre.some(
        (r) =>
          r &&
          (r.p === `/user-config/find/${tempIdStr}` ||
            r.p === `/user-config/${tempIdStr}/settings`),
      )
    : null;
  const setCurrentUserStarted = allPre.length
    ? allPre.some((r) => r && r.p === `/app-config/set-current-user/${tempIdStr}`)
    : null;

  out.verdict = {
    stormSuspect,
    preReqsMax: obs.preReqsMax,
    postReqs: out.afterReload ? out.afterReload.reqs : null,
    heapPeak,
    reloaded: out.reloaded,
    cardAfterReload: out.cardAfterReload,
    uncaughtShown: out.afterReload ? out.afterReload.uncaughtShown : null,
    depChangeVisible,
    setCurrentUserStarted,
    preReload: out.preReload,
  };

  out.cases = [
    {
      key: "A1 (baseline: /settings жив, карточка видна)",
      pass: !!out.baseline && out.baseline.dom > 0,
      baseline: out.baseline,
      baselineReqs: out.baselineReqs,
    },
    {
      key: "A2 (диалог: временный пользователь выбран, submit активен)",
      pass:
        !!out.dialog &&
        out.dialog.optionFound === true &&
        !!out.dialog.triggerTextAfter &&
        out.dialog.triggerTextAfter.includes(TEMP_NAME) &&
        out.dialog.submitDisabled === false,
      dialog: out.dialog,
    },
    {
      key: `A3 (окно наблюдения: шторма нет — запросов <= ${STORM_REQS}, heap <= ${STORM_HEAP_MB} МБ)`,
      pass: !stormSuspect,
      verdict: out.verdict,
    },
    {
      key: "A4 (после перезагрузки: приложение живо, пользователь сменился, запросы улеглись)",
      pass:
        out.reloaded === true &&
        out.cardAfterReload === true &&
        !!out.afterReload &&
        out.afterReload.url === "/settings" &&
        !!out.afterReload.userRow &&
        out.afterReload.userRow.includes(String(tempUser.id)) &&
        out.afterReload.userRow.includes(TEMP_NAME) &&
        typeof out.afterReload.reqsDelta3s === "number" &&
        out.afterReload.reqsDelta3s <= 5,
      reloaded: out.reloaded,
      cardAfterReload: out.cardAfterReload,
      afterReload: out.afterReload,
    },
    {
      key: "A5 (стражи: uncaughtShown === 0; app-config идентичен; временный пользователь удалён)",
      pass:
        !!out.cleanup &&
        out.cleanup.cfgIdentical === true &&
        out.cleanup.tempGone === true &&
        (out.afterReload ? out.afterReload.uncaughtShown === 0 : true) &&
        (out.diagFinal ? out.diagFinal.uncaughtShown === 0 : true),
      cleanup: out.cleanup,
      diagFinal: out.diagFinal,
    },
    {
      key: "B (аварийный путь: set-current-user 500 — изменение зависимостей в живом приложении без шторма)",
      pass:
        !!out.b &&
        out.b.optionFound === true &&
        out.b.submitDisabled === false &&
        out.b.stormSuspect === false &&
        out.b.cardAlive === true &&
        !!out.b.final &&
        out.b.final.url === "/settings" &&
        out.b.final.uncaughtShown === 0 &&
        typeof out.b.reqsDelta3s === "number" &&
        out.b.reqsDelta3s <= 5,
      reset: out.b ? out.b.reset : null,
      baselineReqs: out.b ? out.b.baselineReqs : null,
      toasts: out.b ? out.b.toasts : null,
      cardAlive: out.b ? out.b.cardAlive : null,
      depChangeReqs: out.b ? out.b.depChangeReqs : null,
      heapPeak: out.b ? out.b.heapPeak : null,
      reqsMax: out.b ? out.b.reqsMax : null,
      reqsDelta3s: out.b ? out.b.reqsDelta3s : null,
      finalReqsAll: out.b && out.b.final ? out.b.final.reqsAll : null,
      error: out.b ? out.b.error || out.b.fatal : null,
    },
  ];

  return out;
});