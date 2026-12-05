/**
 * DEF-34 (P3) — Конфигурация приложения: defaultUserId скрыт, подписи формы — сырые ключи,
 * формулировки границ не совпадают с правилами, кнопка активна при невалидных данных,
 * тоста об успехе нет (кейсы S10-1, S10-3, S10-4).
 *
 * Кейсы (страница /settings, карточка «Конфигурация приложения» + её диалог;
 * app-config глобален, записи и фикстура-сервер не нужны):
 *   B1 — карточка: видны все 4 поля, включая «Текущий пользователь» (defaultUserId);
 *   B2 — карточка: подписи локализованы (нет сырых ключей);
 *   B3 — диалог: лейблы/подсказки/плейсхолдеры локализованы (нет сырых ключей);
 *   B4 — границы: значение 1 → ошибка «не меньше 2»; значение 2 → ошибки нет
 *        (правило инклюзивно: min(2)/max(10), текст обязан совпадать с правилом);
 *   B5 — кросс-поле ошибка содержит значения (9 и 4), а не только имена полей;
 *   B6 — при невалидных данных кнопка «Изменить» disabled;
 *   B7 — успешное сохранение → тост «Конфигурация приложения сохранена.»;
 *   B8 — диалог: селектор defaultUserId показывает текущего пользователя;
 *   B9 — страж: uncaughtShown === 0;
 *   B10 — страж: app-config идентичен после отката.
 * До правки B1…B8 красные (в B4 часть «2 проходит» зелёная и до правки — правило
 * инклюзивно и раньше; красит текст ошибки), B9…B10 зелёные.
 *
 * Мутации и откат (§14.7 п.7): снимок GET /app-config/get → в finally
 * POST /app-config/save целиком. B7 сохраняет через UI (clean=9/setRead=5) —
 * откат возвращает прежние 4/3. Атомарных полей у app-config нет (в отличие от
 * профиля), сравнение строгое.
 *
 * Запуск: node .e2e-fixtures/def34-app-config-card.js
 *   (стенд: бэкенд :8080, Vite :5173, Chrome с CDP :9222)
 */
const { run, installPatch, api, APP } = require("./harness");

const RAW_KEYS = ["daysForCleanRssItems", "daysForSetRead", "isSetClickedRssToRead", "defaultUserId"];

run("def34-app-config-card", async ({ page, diag }) => {
  const out = { cases: [] };

  const snap = await api("GET", "/app-config/get");
  if (snap.status !== 200) {
    return { fatal: "app-config snapshot failed", snap };
  }
  const original = snap.body;
  const currentUserId = original?.appConfigPayload?.defaultUserId;

  try {
    await page.addInitScript(installPatch);
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });

    // Карточка рендерится после прихода app-config (suspense) — ждём её заголовок.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("[data-slot='card-title']")].some((el) =>
          (el.textContent || "").includes("Конфигурация приложения"),
        ),
      { timeout: 20000 },
    );
    await page.waitForTimeout(500);

    // ── B1/B2: карточка ──────────────────────────────────────────────────────────
    out.card = await page.evaluate(() => {
      const card = [...document.querySelectorAll("[data-slot='card']")].find((c) =>
        (c.textContent || "").includes("Конфигурация приложения"),
      );
      if (!card) return { found: false };
      const rows = [...card.querySelectorAll("[data-slot='table-body'] [data-slot='table-row']")].map((r) => {
        const cells = [...r.querySelectorAll("[data-slot='table-cell']")];
        return {
          name: (cells[0]?.textContent || "").trim(),
          value: (cells[1]?.textContent || "").trim(),
        };
      });
      return { found: true, rows };
    });

    // ── Открыть диалог ───────────────────────────────────────────────────────────
    await page.getByRole("button", { name: "Изменить конфигурацию приложения" }).click();
    await page.waitForSelector("[role='dialog']", { timeout: 10000 });
    await page.waitForTimeout(300);

    // ── B3/B8: диалог (снимок до ввода — до всякой валидации) ────────────────────
    out.dialog = await page.evaluate(() => {
      const dlg = document.querySelector("[role='dialog']");
      if (!dlg) return { found: false };
      const trigger = dlg.querySelector("[data-slot='select-trigger']");
      return {
        found: true,
        text: dlg.textContent || "",
        hasUserSelector: !!trigger,
        userSelectorText: trigger ? (trigger.textContent || "").trim() : null,
      };
    });

    const inputs = page.locator("[role='dialog'] input");
    const cleanInput = inputs.nth(0);
    const setReadInput = inputs.nth(1);
    const submitBtn = page.locator("[role='dialog'] button[type='submit']");

    // Сообщение конкретного поля — form-message ближайшего form-item-предка.
    const fieldMessage = (input) =>
      input
        .locator("xpath=ancestor::*[@data-slot='form-item'][1]")
        .locator("[data-slot='form-message']");
    const readMessage = async (input) =>
      (await fieldMessage(input).count()) > 0
        ? ((await fieldMessage(input).first().textContent()) || "").trim()
        : null;

    // До правки ошибки появляются только после клика по submit (mode onSubmit);
    // после правки — на изменение (mode all), а кнопка при невалидных данных
    // disabled, и клик в этом случае пропускается (иначе таймаут actionability).
    const triggerValidation = async () => {
      if ((await submitBtn.count()) > 0 && !(await submitBtn.first().isDisabled())) {
        await submitBtn.first().click();
      }
      await page.waitForTimeout(400);
    };

    // ── B4: границы ──────────────────────────────────────────────────────────────
    await cleanInput.fill("1");
    await triggerValidation();
    out.boundary = { messageAt1: await readMessage(cleanInput) };
    // Клик НЕ делаем: до правки валидные данные ушли бы на сервер (мутация),
    // а после правки ошибка и так снимается на change.
    await cleanInput.fill("2");
    await page.waitForTimeout(400);
    out.boundary.messageAt2 = await readMessage(cleanInput);

    // ── B5: кросс-поле ───────────────────────────────────────────────────────────
    await cleanInput.fill("4");
    await setReadInput.fill("9");
    await triggerValidation();
    out.crossField = { message: await readMessage(setReadInput) };

    // ── B6: кнопка при невалидных данных ─────────────────────────────────────────
    await cleanInput.fill("abc");
    await page.waitForTimeout(400);
    out.invalidButton = {
      disabled: (await submitBtn.count()) > 0 ? await submitBtn.first().isDisabled() : null,
    };

    // ── B7: успешное сохранение → тост ───────────────────────────────────────────
    await cleanInput.fill("9");
    await setReadInput.fill("5");
    await page.waitForTimeout(400);
    out.save = {
      buttonDisabledBeforeSave:
        (await submitBtn.count()) > 0 ? await submitBtn.first().isDisabled() : null,
    };
    if ((await submitBtn.count()) > 0 && !(await submitBtn.first().isDisabled())) {
      await submitBtn.first().click();
    }
    try {
      await page.waitForFunction(
        () => (document.body.textContent || "").includes("Конфигурация приложения сохранена."),
        { timeout: 8000 },
      );
      out.save.toast = true;
    } catch {
      out.save.toast = false;
    }

    out.diag = await diag();
  } finally {
    await api("POST", "/app-config/save", original);
    const after = await api("GET", "/app-config/get");
    out.cleanup = { identical: JSON.stringify(after.body) === JSON.stringify(original) };
  }

  const card = out.card;
  const dlg = out.dialog;
  const rawInCard = card.found
    ? card.rows.some((r) => RAW_KEYS.some((k) => r.name.includes(k)))
    : null;
  const userRow = card.found
    ? card.rows.find((r) => r.name.includes("Текущий пользователь"))
    : null;

  out.cases = [
    {
      key: "B1 (карточка: видны все 4 поля, включая «Текущий пользователь»)",
      rows: card.found ? card.rows : null,
      pass:
        !!card.found &&
        card.rows.length === 4 &&
        !!userRow &&
        userRow.value.includes(String(currentUserId)),
    },
    {
      key: "B2 (карточка: подписи локализованы — нет сырых ключей)",
      rawKeysInRowNames: rawInCard,
      pass: !!card.found && rawInCard === false,
    },
    {
      key: "B3 (диалог: лейблы/подсказки/плейсхолдеры локализованы — нет сырых ключей)",
      rawKeysInDialog: dlg.found ? RAW_KEYS.filter((k) => dlg.text.includes(k)) : null,
      pass: !!dlg.found && !RAW_KEYS.some((k) => dlg.text.includes(k)),
    },
    {
      key: "B4 (границы: 1 → «не меньше 2», 2 → ошибки нет)",
      messageAt1: out.boundary.messageAt1,
      messageAt2: out.boundary.messageAt2,
      pass:
        !!out.boundary.messageAt1 &&
        out.boundary.messageAt1.includes("не меньше 2") &&
        out.boundary.messageAt2 === null,
    },
    {
      key: "B5 (кросс-поле ошибка содержит значения)",
      message: out.crossField.message,
      pass:
        !!out.crossField.message &&
        out.crossField.message.includes("9") &&
        out.crossField.message.includes("4"),
    },
    {
      key: "B6 (кнопка «Изменить» disabled при невалидных данных)",
      disabled: out.invalidButton.disabled,
      pass: out.invalidButton.disabled === true,
    },
    {
      key: "B7 (успешное сохранение → тост «Конфигурация приложения сохранена.»)",
      toast: out.save.toast,
      pass: out.save.toast === true,
    },
    {
      key: "B8 (диалог: селектор defaultUserId показывает текущего пользователя)",
      hasUserSelector: dlg.hasUserSelector,
      userSelectorText: dlg.userSelectorText,
      pass:
        !!dlg.hasUserSelector &&
        !!dlg.userSelectorText &&
        dlg.userSelectorText.includes(String(currentUserId)),
    },
    {
      key: "B9 (страж: uncaughtShown === 0)",
      uncaughtShown: out.diag ? out.diag.uncaughtShown : -1,
      pass: !!out.diag && out.diag.uncaughtShown === 0,
    },
    {
      key: "B10 (страж: app-config идентичен после отката)",
      identical: out.cleanup.identical,
      pass: out.cleanup.identical,
    },
  ];

  return out;
});