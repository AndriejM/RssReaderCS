/**
 * DEF-8 (P3) — селектор пользователя в шапке не показывает id профиля (кейс S1-4).
 *
 * В user-selector.tsx пункт рендерится как {u.userName}, поэтому при одинаковых
 * именах профилей различить их в шапке невозможно. Ожидание кейса S1-4: пункты
 * вида `1 · DEFAULT` (id + имя), у выбранного — отметка (data-state="checked" +
 * иконка; отметка уже есть — это страж B1).
 *
 * Замеры (read-only, профиль не мутирует: опции только читаются, селектор
 * закрывается Escape, клик по опции — смена профиля — не делается):
 *   A1 — каждый пользователь из GET /user/find имеет опцию с текстом
 *        `<id> · <userName>`, и число опций равно числу пользователей;
 *        до правки FAIL (текст = только имя), после — PASS;
 *   A2 — триггер (SelectValue) показывает выбранного пользователя в том же
 *        формате `<id> · <userName>` и совпадает с текстом отмеченной опции;
 *        до правки FAIL (триггер = только имя), после — PASS;
 *   B1 — страж: ровно одна опция data-state="checked" с иконкой-индикатором
 *        (отметка выбранного была и до правки — зелёный и до, и после);
 *   B2 — страж: нет необработанных реджекций (uncaughtShown === 0).
 *
 * До правки: A1/A2 FAIL, B1/B2 зелёные. После правки: все PASS.
 *
 * Запуск: node .e2e-fixtures/def8-user-selector.js  (стенд: бэкенд :8080,
 * Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, APP, api } = require("./harness");

run("def8-user-selector", async ({ page }) => {
  const out = { cases: [] };

  // Базовые данные (read-only): список пользователей и текущий defaultUserId.
  const usersRes = await api("GET", "/user/find");
  const users = Array.isArray(usersRes.body) ? usersRes.body : [];
  const appRes = await api("GET", "/app-config/get");
  const defaultUserId =
    appRes.body && appRes.body.appConfigPayload
      ? appRes.body.appConfigPayload.defaultUserId
      : null;
  out.users = users;
  out.defaultUserId = defaultUserId;

  await page.addInitScript(installPatch);
  await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[role='listbox'][aria-label='Заголовки'] [role='option']", {
    timeout: 20000,
  });
  await page.waitForTimeout(800);

  // Открыть селектор: в шапке единственный комбобокс — UserSelector (как в def11).
  await page.click('header [role="combobox"]');
  await page.waitForSelector('[data-slot="select-content"]', { timeout: 5000 });
  await page.waitForTimeout(300);

  const state = await page.evaluate(() => {
    const opts = [...document.querySelectorAll('[data-slot="select-content"] [role="option"]')].map(
      (o) => ({
        text: (o.textContent || "").replace(/\s+/g, " ").trim(),
        checked: o.getAttribute("data-state") === "checked",
        hasIndicator: !!o.querySelector("svg"),
      })
    );
    const trigger = document.querySelector('header [role="combobox"] [data-slot="select-value"]');
    return {
      opts,
      triggerText: trigger ? (trigger.textContent || "").replace(/\s+/g, " ").trim() : null,
    };
  });

  // Закрыть селектор, НЕ кликая опции (клик = смена профиля = мутация).
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  out.options = state.opts;
  out.triggerText = state.triggerText;

  const expectedText = (u) => `${u.id} · ${u.userName}`;
  const formatRx = /^\d+ · .+$/;
  const checked = state.opts.filter((o) => o.checked);
  const checkedText = checked.length === 1 ? checked[0].text : null;

  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    dom: document.getElementsByTagName("*").length,
    uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
  }));

  out.cases = [
    {
      id: "A1",
      what: "каждая опция — `<id> · <userName>`, опций ровно столько, сколько пользователей",
      expected: users.map(expectedText),
      actual: state.opts.map((o) => o.text),
      ok:
        users.length > 0 &&
        state.opts.length === users.length &&
        users.every((u) => state.opts.some((o) => o.text === expectedText(u))),
    },
    {
      id: "A2",
      what: "триггер показывает выбранного пользователя в формате `<id> · <userName>`",
      expected: { format: "`<id> · <userName>`", equalsCheckedOption: true },
      actual: { triggerText: state.triggerText, checkedOptionText: checkedText },
      ok:
        !!state.triggerText &&
        formatRx.test(state.triggerText) &&
        checkedText !== null &&
        state.triggerText === checkedText,
    },
    {
      id: "B1",
      what: "ровно одна отмеченная опция с иконкой-индикатором (страж)",
      expected: "1 опция data-state=checked с svg",
      actual: { checkedCount: checked.length, withIndicator: checked.filter((o) => o.hasIndicator).length },
      ok: checked.length === 1 && checked[0].hasIndicator,
    },
    {
      id: "B2",
      what: "нет необработанных реджекций (страж)",
      expected: "uncaughtShown === 0",
      actual: out.diag.uncaughtShown,
      ok: out.diag.uncaughtShown === 0,
    },
  ];

  return out;
});
