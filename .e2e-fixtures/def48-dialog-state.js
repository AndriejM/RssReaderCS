/**
 * Проверка: остаются ли сообщения валидации после Escape и повторного открытия диалога фида.
 * Run: node .e2e-fixtures/def48-dialog-state.js
 */
const { run, installPatch, initEnv } = require("./harness");

async function openAdd(page) {
    await page.click('[data-h-add="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);
    return page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => "#" + i.id.replace(/[^\w-]/g, (c) => "\\" + c)));
}

run("def48-dialog-state", async ({ page, keep }) => {
    const out = { steps: [] };
    keep(out);
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });

    const findAdd = () => page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => /rss/i.test(x.getAttribute("aria-label") || "") && /добавить/i.test(x.getAttribute("aria-label") || ""));
        if (!b) return false;
        b.setAttribute("data-h-add", "1");
        return true;
    });
    let found = await findAdd();
    for (let i = 0; !found && i < 20; i++) {
        await page.evaluate(() => {
            const t = document.querySelector('[data-slot="accordion-trigger"]');
            if (t && t.getAttribute("data-state") !== "open") t.click();
        });
        await page.waitForTimeout(1000);
        found = await findAdd();
    }
    if (!found) return { error: "no add button" };

    const snap = () => page.evaluate(() => ({
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        msgs: document.querySelectorAll('[data-slot="form-message"]').length,
        dialogMsgs: document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length,
        values: [...document.querySelectorAll('[role="dialog"] input')].map((i) => i.value),
        invalid: document.querySelectorAll('[role="dialog"] [aria-invalid="true"]').length,
    }));

    // 1. открыть, испортить, сабмитнуть
    let ids = await openAdd(page);
    await page.evaluate((sels) => {
        const set = (sel, v) => {
            const el = document.querySelector(sel);
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, v);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        set(sels[0], "Q");
        set(sels[1], "not-a-url");
    }, ids);
    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        [...f.querySelectorAll("button")].find((x) => x.type === "submit").click();
    });
    await page.waitForTimeout(700);
    out.steps.push({ label: "1 после сабмита", s: await snap() });

    // 2. Escape
    await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    out.steps.push({ label: "2 после Escape", s: await snap() });

    // 3. открыть снова
    ids = await openAdd(page);
    out.steps.push({ label: "3 повторное открытие", s: await snap() });

    // 4. сабмит пустой формы (что должно быть 2 ошибки: name, url)
    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        [...f.querySelectorAll("button")].find((x) => x.type === "submit").click();
    });
    await page.waitForTimeout(700);
    out.steps.push({ label: "4 сабмит пустой", s: await snap() });

    // 5. закрыть кнопкой «Отмена» и открыть
    await page.evaluate(() => {
        const b = [...document.querySelectorAll('[role="dialog"] button')].find((x) => /отмена/i.test(x.innerText || ""));
        if (b) b.click();
    });
    await page.waitForTimeout(900);
    out.steps.push({ label: "5 после Отмена", s: await snap() });
    ids = await openAdd(page);
    out.steps.push({ label: "6 открытие после Отмена", s: await snap() });

    return out;
});
