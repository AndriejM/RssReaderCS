/**
 * DEF-12, шаг 4: доходит ли вообще submit-событие до React.
 * Вешаем нативные слушатели submit/click на form и кнопку, кликаем кнопку, потом requestSubmit().
 * Run: node .e2e-fixtures/def12d-submit-event.js
 */
const { run, installPatch, initEnv } = require("./harness");

run("def12d-submit-event", async ({ page, keep }) => {
    const out = {};
    keep(out);
    const dbg = [];
    page.on("console", (m) => {
        const t = m.text();
        if (t.startsWith("[dbg12]")) dbg.push(t.slice(0, 200));
        if (dbg.length > 40) dbg.shift();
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
    if (!found) {
        return { error: "no add button", buttons: await page.evaluate(() => [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 40)) };
    }

    await page.click('[data-h-add="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    out.setup = await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        if (!f) return { form: false };
        window.__ev = [];
        f.addEventListener("submit", (e) => window.__ev.push("submit(trusted=" + e.isTrusted + ",prevented=" + e.defaultPrevented + ")"));
        const btn = [...f.querySelectorAll("button")].find((x) => x.type === "submit");
        if (btn) {
            btn.addEventListener("click", (e) => window.__ev.push("btn click(prevented=" + e.defaultPrevented + ",form=" + (btn.form ? btn.form.className.slice(0, 20) : null) + ")"));
        }
        return {
            form: true,
            formsInDialog: document.querySelectorAll('[role="dialog"] form').length,
            formsInDoc: document.querySelectorAll("form").length,
            btnType: btn ? btn.type : null,
            btnDisabled: btn ? btn.disabled : null,
            btnFormAttr: btn ? btn.getAttribute("form") : null,
            btnParentTag: btn ? btn.parentElement.tagName + "." + String(btn.parentElement.className).slice(0, 20) : null,
            portalParent: (document.querySelector('[role="dialog"]').closest("body") ? "body" : "?"),
            rootChildren: [...document.getElementById("root").children].map((c) => c.tagName + "#" + c.id),
            dialogParentTag: document.querySelector('[role="dialog"]').parentElement.tagName,
        };
    });

    // клик по кнопке
    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        const btn = [...f.querySelectorAll("button")].find((x) => x.type === "submit");
        btn.click();
    });
    await page.waitForTimeout(700);
    out.afterClick = await page.evaluate(() => ({ ev: window.__ev, msgs: document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length }));

    // программный submit
    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        f.requestSubmit();
    });
    await page.waitForTimeout(700);
    out.afterRequestSubmit = await page.evaluate(() => ({ ev: window.__ev, msgs: document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length }));

    // реальный клик мышью через Playwright
    await page.click('[role="dialog"] button[type="submit"]');
    await page.waitForTimeout(700);
    out.afterPwClick = await page.evaluate(() => ({ ev: window.__ev, msgs: document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length }));

    out.dbg = dbg;
    return out;
});
