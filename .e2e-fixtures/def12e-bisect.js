/**
 * DEF-12, шаг 5: бисект. Сколько полей успели заполнить до ПЕРВОГО сабмита — и появляется ли ошибка.
 * Каждый шаг — свежий диалог (Escape + повторное открытие).
 * Run: node .e2e-fixtures/def12e-bisect.js
 */
const { run, installPatch, initEnv } = require("./harness");

const FILL = (arg) => {
    const set = (sel, value) => {
        const el = document.querySelector(sel);
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    for (const k of Object.keys(arg.fill)) set(k, arg.fill[k]);
};

run("def12e-bisect", async ({ page, keep }) => {
    const out = { steps: [] };
    keep(out);
    const dbg = [];
    page.on("console", (m) => {
        const t = m.text();
        if (t.startsWith("[dbg12] invalid") || t.startsWith("[dbg12] onSubmit")) dbg.push(t.slice(0, 200));
        if (dbg.length > 30) dbg.shift();
    });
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
    for (let i = 0; !found && i < 10; i++) {
        await page.evaluate(() => {
            const t = document.querySelector('[data-slot="accordion-trigger"]');
            if (t && t.getAttribute("data-state") !== "open") t.click();
        });
        await page.waitForTimeout(1000);
        found = await findAdd();
    }
    if (!found) return { error: "no add button" };

    let ids = null;
    const openDialog = async () => {
        await page.click('[data-h-add="1"]');
        await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
        await page.waitForTimeout(500);
        ids = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => "#" + i.id.replace(/[^\w-]/g, (c) => "\\" + c)));
    };

    const step = async (label, pairs) => {
        await openDialog();
        const fill = {};
        for (const [idx, value] of pairs) fill[ids[idx]] = value;
        await page.evaluate(FILL, { fill });
        await page.waitForTimeout(250);
        const before = await page.evaluate(() => ({
            values: [...document.querySelectorAll('[role="dialog"] input')].map((i) => i.value),
        }));
        await page.evaluate(() => {
            const d = document.querySelector('[role="dialog"]');
            const b = [...d.querySelectorAll("button")].find((x) => x.type === "submit");
            b.click();
        });
        await page.waitForTimeout(900);
        const after = await page.evaluate(() => ({
            msgs: document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length,
            invalid: document.querySelectorAll('[role="dialog"] [aria-invalid="true"]').length,
            values: [...document.querySelectorAll('[role="dialog"] input')].map((i) => i.value),
        }));
        out.steps.push({ label, before, after });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(600);
    };

    await step("A name", [[0, "Q"]]);
    await step("B name+url", [[0, "Q"], [1, "not-a-url"]]);
    await step("C +cron", [[0, "Q"], [1, "not-a-url"], [2, "abc"]]);
    await step("D +minutes", [[0, "Q"], [1, "not-a-url"], [2, "abc"], [3, "-1"]]);

    out.dbg = dbg;
    return out;
});
