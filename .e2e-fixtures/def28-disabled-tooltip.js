/**
 * DEF-28 (P3) — подсказка «нельзя удалить текущий профиль» не показывается на
 * disabled-кнопке (кейс S8-5).
 *
 * В profiles-settings.tsx кнопка удаления текущего профиля рендерится с
 * disabled={isCurrent} и обёрнута в TooltipTrigger asChild. Disabled-кнопка
 * несёт disabled:pointer-events-none (кит Button) — hit-тест проходит мимо
 * неё, pointer-события не доходят до триггера, и тултип не открывается:
 * причина блокировки недоступна ни визуально, ни скринридеру. Ожидание кейса
 * S8-5: тултип с текстом profile.cannotDeleteCurrent.
 *
 * Замеры (read-only: только наведение курсора, ничего не кликается):
 *   A1 — наведение на disabled-кнопку удаления текущего профиля открывает
 *        ровно один тултип с текстом «Нельзя удалить текущий профиль.»
 *        (role=tooltip), и тултип закрывается, когда курсор уходит;
 *        до правки FAIL (0 тултипов — кнопка прозрачна для указателя),
 *        после — PASS;
 *   B1 — страж: тултип кнопки «Переименовать профиль» (не disabled) открывается
 *        с текстом «Переименовать профиль» (зелёный и до, и после — механизм
 *        тултипов рабочий);
 *   B2 — страж: кнопка удаления текущего профиля остаётся disabled (правка не
 *        делает удаление возможным);
 *   B3 — страж: нет необработанных реджекций (uncaughtShown === 0).
 *
 * До правки: A1 FAIL, B1…B3 зелёные. После правки: все PASS.
 *
 * ВАЖНО: page.hover не годится — hit-target-проверка Playwright требует, чтобы
 * элемент получал pointer-события, а disabled-кнопка (pointer-events:none) не
 * получает никогда, и до, и после правки. Наведение — сырым mouse.move в центр
 * boundingBox кнопки.
 *
 * Запуск: node .e2e-fixtures/def28-disabled-tooltip.js  (стенд: бэкенд :8080,
 * Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, APP, api } = require("./harness");

run("def28-disabled-tooltip", async ({ page }) => {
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
  await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="profiles-settings"]', { timeout: 20000 });
  await page.waitForTimeout(800);

  const DEL = '[data-testid="profiles-settings"] button[aria-label="Удалить профиль"]';
  const EDIT = '[data-testid="profiles-settings"] button[aria-label="Переименовать профиль"]';
  // Тултип «открыт»: узел в DOM и не в состоянии exit-анимации. В фоновой
  // вкладке Chrome не анимирует — узел может остаться в DOM с data-state=closed.
  const TIP_OPEN = '[data-slot="tooltip-content"]:not([data-state="closed"])';

  const hoverCenter = async (sel) => {
    await page.locator(sel).scrollIntoViewIfNeeded();
    const box = await page.locator(sel).boundingBox();
    if (!box) throw new Error("boundingBox is null for " + sel);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };

  const readTips = () =>
    page.evaluate((sel) => {
      return [...document.querySelectorAll(sel)].map((t) => ({
        text: (t.textContent || "").replace(/\s+/g, " ").trim(),
        role: t.getAttribute("role"),
        state: t.getAttribute("data-state"),
      }));
    }, TIP_OPEN);

  // A1 (дефект): наведение на disabled-кнопку удаления текущего профиля.
  const disabledCountBefore = await page.locator(DEL + "[disabled]").count();
  await hoverCenter(DEL + "[disabled]");
  let tipsA1 = [];
  try {
    await page.waitForSelector(TIP_OPEN, { timeout: 3000, state: "attached" });
    await page.waitForTimeout(250);
    tipsA1 = await readTips();
  } catch {
    // Тултип не появился — сам дефект.
  }
  // Курсор уходит — тултип должен закрыться.
  await page.mouse.move(2, 2);
  await page.waitForTimeout(700);
  const tipsAfterLeave = await readTips();

  // B1 (страж): тултип кнопки «Переименовать профиль» (не disabled).
  await hoverCenter(EDIT);
  let tipsB1 = [];
  try {
    await page.waitForSelector(TIP_OPEN, { timeout: 3000, state: "attached" });
    await page.waitForTimeout(250);
    tipsB1 = await readTips();
  } catch {
    // Тултип не появился.
  }
  await page.mouse.move(2, 2);
  await page.waitForTimeout(700);

  // B2 (страж): кнопка удаления текущего профиля всё ещё disabled.
  const disabledCountAfter = await page.locator(DEL + "[disabled]").count();

  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    dom: document.getElementsByTagName("*").length,
    uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
  }));

  const EXPECT_A1 = "Нельзя удалить текущий профиль.";
  const EXPECT_B1 = "Переименовать профиль";

  out.cases = [
    {
      id: "A1",
      what: "наведение на disabled-кнопку удаления текущего профиля → тултип с текстом cannotDeleteCurrent, закрывается при уходе курсора",
      expected: { count: 1, text: EXPECT_A1, role: "tooltip", closedAfterLeave: true },
      actual: { tipsOnHover: tipsA1, tipsAfterLeave },
      ok:
        tipsA1.length === 1 &&
        tipsA1[0].text === EXPECT_A1 &&
        tipsA1[0].role === "tooltip" &&
        tipsAfterLeave.length === 0,
    },
    {
      id: "B1",
      what: "тултип кнопки «Переименовать профиль» открывается (страж: механизм тултипов рабочий)",
      expected: { count: 1, text: EXPECT_B1 },
      actual: { tipsOnHover: tipsB1 },
      ok: tipsB1.length === 1 && tipsB1[0].text === EXPECT_B1,
    },
    {
      id: "B2",
      what: "кнопка удаления текущего профиля остаётся disabled (страж)",
      expected: "1 кнопка[disabled] до и после наведения",
      actual: { disabledBefore: disabledCountBefore, disabledAfter: disabledCountAfter },
      ok: disabledCountBefore === 1 && disabledCountAfter === 1,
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