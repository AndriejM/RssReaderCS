/**
 * DEF-12, шаг 6: нативная валидность полей (browser constraint validation блокирует submit).
 * Run: node .e2e-fixtures/def12f-native-validity.js
 */
const { run, installPatch, initEnv } = require("./harness");

run("def12f-native-validity", async ({ page, keep }) => {
    const out = {};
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
    if (!found) {
        return { error: "no add button", buttons: await page.evaluate(() => [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 30)) };
    }

    await page.click('[data-h-add="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    const dump = () => {
        const f = document.querySelector('[role="dialog"] form');
        const fields = [...f.querySelectorAll("input,select,textarea")];
        return {
            noValidate: f.noValidate,
            report: typeof f.reportValidity === "function" ? f.reportValidity() : null,
            check: f.checkValidity(),
            invalid: f.querySelectorAll(":invalid").length,
            fields: fields.map((el) => ({
                id: el.id,
                type: el.type,
                value: el.value,
                required: el.required,
                min: el.getAttribute("min"),
                max: el.getAttribute("max"),
                pattern: el.getAttribute("pattern"),
                minLength: el.minLength,
                step: el.getAttribute("step"),
                name: el.name,
                validity: el.validity ? Object.keys(el.validity).filter((k) => k !== "valid" && el.validity[k]) : null,
                valid: el.validity ? el.validity.valid : null,
                msg: el.validationMessage ? el.validationMessage.slice(0, 60) : "",
            })),
        };
    };

    out.empty = await page.evaluate(dump);

    await page.evaluate(() => {
        const set = (el, value) => {
            const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        const ins = [...document.querySelectorAll('[role="dialog"] input')];
        set(ins[0], "Q");
        set(ins[1], "not-a-url");
        set(ins[2], "abc");
        set(ins[3], "-1");
    });
    await page.waitForTimeout(400);
    out.filled = await page.evaluate(dump);

    return out;
});
