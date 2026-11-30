/**
 * DEF-12, шаг 7: бисект внутри одного харнеса + нативная валидность формы.
 * Run: node .e2e-fixtures/def12g-bisect-native.js
 */
const { run, installPatch, initEnv } = require("./harness");

run("def12g-bisect-native", async ({ page, keep }) => {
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
    for (let i = 0; !found && i < 15; i++) {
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
        await page.waitForTimeout(600);
        ids = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => "#" + i.id.replace(/[^\w-]/g, (c) => "\\" + c)));
    };

    const step = async (label, pairs) => {
        await openDialog();
        await page.evaluate(({ sels, pairs }) => {
            const set = (el, value) => {
                const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
                Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
                el.dispatchEvent(new Event("input", { bubbles: true }));
            };
            for (const [idx, value] of pairs) {
                const el = document.querySelector(sels[idx]);
                if (el) set(el, value);
            }
        }, { sels: ids, pairs });
        await page.waitForTimeout(350);

        const native = await page.evaluate(() => {
            const f = document.querySelector('[role="dialog"] form');
            return {
                check: f.checkValidity(),
                invalid: [...f.querySelectorAll(":invalid")].map((e) => e.name || e.id),
                values: [...f.querySelectorAll("input")].map((i) => i.type + "=" + i.value),
            };
        });

        await page.evaluate(() => {
            window.__ev = [];
            const f = document.querySelector('[role="dialog"] form');
            f.addEventListener("submit", (e) => window.__ev.push("submit"));
            const b = [...f.querySelectorAll("button")].find((x) => x.type === "submit");
            b.click();
        });
        await page.waitForTimeout(900);
        const after = await page.evaluate(() => ({
            ev: window.__ev,
            msgs: document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length,
            invalid: document.querySelectorAll('[role="dialog"] [aria-invalid="true"]').length,
        }));
        out.steps.push({ label, native, after });

        await page.keyboard.press("Escape");
        await page.waitForTimeout(700);
    };

    await step("A: name only", [[0, "Q"]]);
    await step("B: name+url", [[0, "Q"], [1, "not-a-url"]]);
    await step("C: +cron", [[0, "Q"], [1, "not-a-url"], [2, "abc"]]);
    await step("D: +minutes", [[0, "Q"], [1, "not-a-url"], [2, "abc"], [3, "-1"]]);
    await step("E: url only", [[1, "not-a-url"]]);
    await step("F: minutes only", [[3, "-1"]]);

    return out;
});
