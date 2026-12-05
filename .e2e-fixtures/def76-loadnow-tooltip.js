/**
 * DEF-76 (P3) — тултип кнопки «Загрузить фид» не открывается, пока кнопка
 * отключена на время обновления (очередь замечаний без ID, handoff-05-12 §5;
 * наблюдение зафиксировано в §61.4 журнала).
 *
 * В group-view.tsx кнопка «Загрузить сейчас» (group.loadNow) рендерится с
 * disabled={refreshingUuid === uuid} и обёрнута в TooltipTrigger asChild.
 * Disabled-кнопка несёт disabled:pointer-events-none (кит Button) — hit-тест
 * проходит мимо неё, pointer-события не доходят до триггера, и тултип во время
 * обновления не открывается. Механика та же, что у DEF-28 (§61): триггер обязан
 * быть на обёртке span вокруг disabled-кнопки (паттерн Radix для
 * disabled-триггеров). Текст тултипа здесь — просто подпись действия (без
 * объяснения блокировки), но дефект тот же.
 *
 * Замеры (refresh-запрос мокатся hang'ом — кнопка остаётся disabled на всё
 * время замера, реального запроса к фиду нет, мутация стенда отсутствует):
 *   A1 — наведение на disabled-кнопку «Загрузить сейчас» открывает ровно один
 *        тултип с текстом «Загрузить сейчас» (role=tooltip), и тултип
 *        закрывается, когда курсор уходит; до правки FAIL (0 тултипов — кнопка
 *        прозрачна для указателя), после — PASS;
 *   B1 — страж: тултип кнопки «Добавить rss-ленту» (шапка таблицы, не disabled)
 *        открывается (механизм тултипов рабочий);
 *   B2 — страж: кнопка «Загрузить сейчас» disabled во время обновления (правка
 *        не делает кнопку включённой);
 *   B3 — страж: нет необработанных реджекций (uncaughtShown === 0).
 *
 * До правки: A1 FAIL, B1…B3 зелёные. После правки: все PASS.
 *
 * ВАЖНО: page.hover не годится — hit-target-проверка Playwright требует, чтобы
 * элемент получал pointer-события, а disabled-кнопка (pointer-events:none) не
 * получает их никогда, и до, и после правки. Наведение — сырым mouse.move в
 * центр boundingBox кнопки.
 *
 * Язык стенда — ru (серверные настройки пользователя; settings-bootstrap
 * вызывает setLanguage(settings.language)), поэтому aria-label/тексты — русские.
 *
 * Запуск: node .e2e-fixtures/def76-loadnow-tooltip.js  (стенд: бэкенд :8080,
 * Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, APP } = require("./harness");

run("def76-loadnow-tooltip", async ({ page, mock }) => {
  const out = { cases: [] };

  // Refresh-запрос никогда не отвечает (hang) — кнопка «Загрузить сейчас»
  // остаётся disabled на весь прогон, и ни один запрос не уходит к реальному
  // фиду (RealSend не вызывается).
  await page.addInitScript(installPatch);
  await mock({ hang: "^/rss/refresh/" });
  await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table", { timeout: 20000 });
  await page.waitForTimeout(800);

  const LOAD_NOW = 'button[aria-label="Загрузить сейчас"]';
  const ADD_RSS = 'button[aria-label="Добавить rss-ленту"]';
  // Тултип «открыт»: узел в DOM и не в состоянии exit-анимации. В фоновой
  // вкладке Chrome не анимирует — узел может остаться в DOM с data-state=closed.
  const TIP_OPEN = '[data-slot="tooltip-content"]:not([data-state="closed"])';

  const hoverCenter = async (sel) => {
    await page.locator(sel).first().scrollIntoViewIfNeeded();
    const box = await page.locator(sel).first().boundingBox();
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

  // Клик «Загрузить сейчас» — кнопка становится disabled (refresh висит).
  await page.waitForSelector(LOAD_NOW, { timeout: 10000 });
  await page.locator(LOAD_NOW).first().click();
  await page.waitForSelector(LOAD_NOW + "[disabled]", { timeout: 5000 });

  // B2 (страж): кнопка disabled во время обновления.
  const disabledCount = await page.locator(LOAD_NOW + "[disabled]").count();

  // Грабля замера: после click() курсор уже в центре кнопки. Когда кнопка
  // становится disabled, hit-target меняется (button→span-обёртка), но
  // pointer-событие не генерируется (курсор не двигался), поэтому триггер не
  // получает pointerenter и тултип не открывается — и до, и после правки замер
  // дал бы 0 тултипов (ложная красная картина «после»). Уводим курсор, чтобы
  // наведение сработало как настоящий pointerenter. (В DEF-28 клика не было —
  // курсор приходил «со стороны», поэтому там грабли не возникло.)
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);

  // A1 (дефект): наведение на disabled-кнопку «Загрузить сейчас».
  await hoverCenter(LOAD_NOW);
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

  // B1 (страж): тултип кнопки «Добавить rss-ленту» (не disabled).
  await hoverCenter(ADD_RSS);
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

  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    dom: document.getElementsByTagName("*").length,
    uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
  }));

  const EXPECT_A1 = "Загрузить сейчас";
  const EXPECT_B1 = "Добавить rss-ленту";

  out.cases = [
    {
      id: "A1",
      what: "наведение на disabled-кнопку «Загрузить сейчас» → тултип с подписью действия, закрывается при уходе курсора",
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
      what: "тултип кнопки «Добавить rss-ленту» открывается (страж: механизм тултипов рабочий)",
      expected: { count: 1, text: EXPECT_B1 },
      actual: { tipsOnHover: tipsB1 },
      ok: tipsB1.length === 1 && tipsB1[0].text === EXPECT_B1,
    },
    {
      id: "B2",
      what: "кнопка «Загрузить сейчас» disabled во время обновления (страж)",
      expected: "1 кнопка[disabled]",
      actual: { disabledCount },
      ok: disabledCount === 1,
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