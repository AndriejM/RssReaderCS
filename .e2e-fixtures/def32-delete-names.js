/**
 * DEF-32 (P3) — диалоги подтверждения удаления фида/группы не содержат имя объекта
 * (кейсы S9-10, S9-21).
 *
 * rss-delete.tsx и group-delete.tsx открывают подтверждение с общим описанием
 * (group.deleteRssDesc / group.deleteDesc) — имя удаляемого фида/группы в текст не
 * входит, по диалогу непонятно, какой именно объект удаляется. У удаления профиля
 * имя есть (profile.deleteDesc с {name}) — эталон формулировки.
 *
 * Замеры (READ-ONLY: диалог открывается и закрывается «Отмена»; кнопка действия
 * «Удалить» не нажимается ни разу):
 *   A1 — диалог «Удалить RSS-ленту»: описание содержит имя фида из строки таблицы
 *        (до правки FAIL — текст общий, после — PASS);
 *   A2 — диалог «Удалить группу»: описание содержит имя группы
 *        (до правки FAIL, после — PASS);
 *   B1 — страж: за прогон не было POST/PUT /user-config/save (отмена — не подтверждение);
 *   B2 — страж: профиль не изменился (GET /user-config/find до и после — идентичен);
 *   B3 — страж: нет необработанных реджекций (uncaughtShown === 0).
 *
 * До правки: A1, A2 FAIL; B1…B3 зелёные. После правки: все PASS.
 *
 * Примечание: на стенде одна группа, но guard «последняя группа» (user-config-settings.tsx)
 * стоит в onAction — то есть блокирует только удаление ПОСЛЕ подтверждения, а сам диалог
 * открывается и при одной группе. Поэтому харнес не мутирует профиль вовсе.
 *
 * Запуск: node .e2e-fixtures/def32-delete-names.js  (стенд: бэкенд :8080,
 * Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

run("def32-delete-names", async ({ page }) => {
  const out = { cases: [] };

  // Базовые данные (read-only): текущий пользователь, группа и её первый фид.
  const appRes = await api("GET", "/app-config/get");
  const defaultUserId =
    appRes.body && appRes.body.appConfigPayload
      ? appRes.body.appConfigPayload.defaultUserId
      : null;
  const cfgRes = await api("GET", "/user-config/find");
  const configs = Array.isArray(cfgRes.body) ? cfgRes.body : [];
  const me = configs.find((c) => c.id === defaultUserId) ?? configs[0] ?? null;
  const groups = (me && me.userConfigPayload && me.userConfigPayload.groups) || [];
  const groupName = groups.length ? groups[0].name : null;
  const feedName =
    groups.length && groups[0].rssConfigs && groups[0].rssConfigs.length
      ? groups[0].rssConfigs[0].name
      : null;
  out.baseline = {
    defaultUserId,
    userName: me ? me.userName : null,
    groupName,
    feedName,
    groupsCount: groups.length,
    feedsCount: groups.length && groups[0].rssConfigs ? groups[0].rssConfigs.length : 0,
  };

  await page.addInitScript(initEnv, "ru");
  await page.addInitScript(installPatch);
  await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });

  // Группы лежат в Accordion; с DEF-73 первая группа развёрнута по умолчанию.
  // На случай свёрнутого состояния — разворачиваем (как def48-dialogs.js).
  await page.waitForSelector('[data-slot="accordion-trigger"]', { timeout: 20000 });
  const acc = page.locator('[data-slot="accordion-trigger"]').first();
  if (await acc.evaluate((el) => el.getAttribute("aria-expanded") !== "true")) {
    await acc.click();
    await page.waitForTimeout(500);
  }

  const DEL_RSS_SEL = 'button[aria-label="Удалить RSS-ленту"]';
  const DEL_GROUP_SEL = 'button[aria-label="Удалить группу"]';
  const OPEN_DIALOG = '[role="alertdialog"][data-state="open"]';

  const readDialog = () =>
    page.evaluate((sel) => {
      const d = document.querySelector(sel);
      if (!d) return null;
      const q = (slot) => {
        const el = d.querySelector(`[data-slot="${slot}"]`);
        return el ? (el.textContent || "").replace(/\s+/g, " ").trim() : null;
      };
      return {
        title: q("alert-dialog-title"),
        description: q("alert-dialog-description"),
        cancelLabel: q("alert-dialog-cancel"),
        actionLabel: q("alert-dialog-action"),
      };
    }, OPEN_DIALOG);

  const openAndRead = async (buttonSel) => {
    const btn = page.locator(buttonSel).first();
    await btn.waitFor({ timeout: 10000 });
    await btn.click();
    await page.waitForSelector(OPEN_DIALOG, { timeout: 8000 });
    await page.waitForTimeout(300);
    const dlg = await readDialog();
    // Закрытие — только «Отмена»; кнопка действия не нажимается.
    await page.click('[data-slot="alert-dialog-cancel"]');
    await page
      .waitForFunction(
        (s) => !document.querySelector(s),
        OPEN_DIALOG,
        { timeout: 4000 },
      )
      .catch(() => {});
    await page.waitForTimeout(300);
    return dlg;
  };

  // A1 (дефект): удаление фида.
  const dlgA1 = await openAndRead(DEL_RSS_SEL);
  // A2 (дефект): удаление группы.
  const dlgA2 = await openAndRead(DEL_GROUP_SEL);

  // B1 (страж): подтверждение не отправлялось.
  const saves = await page.evaluate(() =>
    (window.__h ? window.__h.reqs : []).filter(
      (r) => /user-config\/save/.test(r.p) && (r.m === "POST" || r.m === "PUT"),
    ),
  );

  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    dom: document.getElementsByTagName("*").length,
    uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
  }));

  // B2 (страж): профиль идентичен снимку.
  const cfgAfter = await api("GET", "/user-config/find");
  const meAfter =
    (Array.isArray(cfgAfter.body) ? cfgAfter.body : []).find((c) => c.id === defaultUserId) ?? null;
  const profileUnchanged = JSON.stringify(me) === JSON.stringify(meAfter);

  out.cases = [
    {
      id: "A1",
      what: "диалог «Удалить RSS-ленту» содержит имя фида в описании",
      expected: { descriptionContains: feedName },
      actual: dlgA1,
      ok: !!dlgA1 && !!feedName && dlgA1.description != null && dlgA1.description.includes(feedName),
    },
    {
      id: "A2",
      what: "диалог «Удалить группу» содержит имя группы в описании",
      expected: { descriptionContains: groupName },
      actual: dlgA2,
      ok: !!dlgA2 && !!groupName && dlgA2.description != null && dlgA2.description.includes(groupName),
    },
    {
      id: "B1",
      what: "за прогон не было POST/PUT /user-config/save (страж: отмена не подтверждение)",
      expected: "0 запросов",
      actual: saves,
      ok: saves.length === 0,
    },
    {
      id: "B2",
      what: "профиль не изменился (страж)",
      expected: "GET /user-config/find идентичен до и после",
      actual: { profileUnchanged },
      ok: profileUnchanged,
    },
    {
      id: "B3",
      what: "нет необработанных реджекций (страж)",
      expected: "uncaughtShown === 0",
      actual: out.diag.uncaughtShown,
      ok: out.diag.uncaughtShown === 0,
    },
  ];

  return out;
});