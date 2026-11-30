/**
 * DEF-12 (повторное воспроизведение): форма «Добавить rss-ленту» блокирует сохранение,
 * но сообщения об ошибках валидации zod нигде не видны (aria-invalid=false).
 * Ничего не сохраняем: заведомо невалидные значения, отправка кнопкой и Enter.
 * Run: node .e2e-fixtures/def12-form-validation.js
 */
const { run, installPatch, initEnv } = require("./harness");

const PROBE = () => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { open: false };
    return {
        open: true,
        messages: [...d.querySelectorAll('[data-slot="form-message"]')].map((p) => ({
            id: p.id,
            text: (p.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60),
            visible: !!(p.offsetWidth || p.offsetHeight),
        })),
        messageCount: d.querySelectorAll('[data-slot="form-message"]').length,
        items: [...d.querySelectorAll('[data-slot="form-item"]')].map((it) => {
            const input = it.querySelector("input,textarea,select");
            const label = it.querySelector('[data-slot="form-label"]');
            const msg = it.querySelector('[data-slot="form-message"]');
            return {
                label: (label ? label.innerText : "").replace(/\s+/g, " ").trim().slice(0, 24),
                value: input ? String(input.value).slice(0, 20) : null,
                ariaInvalid: input ? input.getAttribute("aria-invalid") : null,
                describedby: input ? input.getAttribute("aria-describedby") : null,
                msgText: msg ? (msg.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60) : null,
                labelDataError: label ? label.getAttribute("data-error") : null,
            };
        }),
        dialogText: (d.innerText || "").replace(/\s+/g, " ").trim().slice(0, 400),
    };
};

run("def12-form-validation", async ({ page, keep, consoleLines }) => {
    const out = {};
    keep(out);
    const dbg = [];
    page.on("console", (m) => {
        const t = m.text();
        if (t.startsWith("[dbg12]")) dbg.push(t.slice(0, 220));
        if (dbg.length > 60) dbg.shift();
    });
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll("button").length > 4, null, { timeout: 25000 });
    out.buttons = await page.evaluate(() =>
        [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 40));

    const findAdd = () => page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => /rss/i.test(x.getAttribute("aria-label") || "") && /добавить|add|додати|dodaj|hinzuf|ajouter|a[^\s]*adir/i.test(x.getAttribute("aria-label") || ""));
        if (!b) return { found: false };
        b.setAttribute("data-h-add", "1");
        return { found: true, label: b.getAttribute("aria-label") };
    });

    out.lang = await page.evaluate(() => localStorage.getItem("rss-language"));
    out.addBtn = await findAdd();
    if (!out.addBtn.found) {
        // группа свёрнута — раскрыть первый аккордеон
        await page.evaluate(() => {
            const t = document.querySelector('[data-slot="accordion-trigger"]');
            if (t) t.click();
        });
        await page.waitForTimeout(1200);
        out.addBtn = await findAdd();
    }
    if (!out.addBtn.found) {
        out.buttonsAfterGroup = await page.evaluate(() =>
            [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 60));
        return out;
    }

    await page.click('[data-h-add="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    out.ids = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => i.id));
    const sels = out.ids.map((id) => "#" + id.replace(/[^\w-]/g, (ch) => "\\" + ch));

    await page.evaluate(() => {
        window.__h = window.__h || {};
        window.__h.formNode = document.querySelector('[role="dialog"] form');
        window.__ev = [];
        if (window.__h.formNode) window.__h.formNode.addEventListener("submit", (e) => window.__ev.push("early submit(prevented=" + e.defaultPrevented + ")"));
    });
    if (!process.env.SKIP_FILL) await page.evaluate(([name, url, cron, minutes, withMinutes]) => {
        const set = (sel, value) => {
            const el = document.querySelector(sel);
            if (!el) return;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
            setter.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        set(name, "Q");
        set(url, "not-a-url");
        set(cron, "abc");
        if (withMinutes) set(minutes, "-1");
    }, [...sels, !process.env.SKIP_MINUTES]);
    await page.waitForTimeout(300);

    out.beforeSubmit = await page.evaluate(PROBE);

    // жив ли тот же DOM-узел формы после заполнения и привязана ли к нему кнопка
    out.formIdentity = await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        const b = [...document.querySelectorAll('[role="dialog"] button')].find((x) => x.type === "submit");
        return {
            formInDom: !!f,
            sameNode: window.__h ? window.__h.formNode === f : null,
            btnFormIsDialogForm: !!(b && f && b.form === f),
            btnFormClass: b && b.form ? b.form.className.slice(0, 20) : null,
            formsInDialog: document.querySelectorAll('[role="dialog"] form').length,
            formsInDoc: document.querySelectorAll("form").length,
            formResetAttr: f ? f.hasAttribute("data-rhf-uncontrolled") : null,
        };
    });

    // отправка кнопкой «Добавить» (submit в футере диалога) + диагностика самого клика
    out.clickInfo = await page.evaluate(() => {
        const ds = document.querySelectorAll('[role="dialog"]');
        const d = ds[0];
        const f = d ? d.querySelector("form") : null;
        window.__ev = window.__ev || [];
        if (f) f.addEventListener("submit", (e) => window.__ev.push("late submit(prevented=" + e.defaultPrevented + ")"));
        document.addEventListener("click", (e) => window.__ev.push("doc click(target=" + (e.target.tagName || "?") + "." + (e.target.type || "") + ", prevented=" + e.defaultPrevented + ", bubbles=" + e.bubbles + ")"), false);
        const btns = d ? [...d.querySelectorAll("button")].map((b) => b.type + ":" + (b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 12)) : [];
        const b = f ? [...f.querySelectorAll("button")].find((x) => x.type === "submit") : null;
        if (b) b.click();
        return {
            dialogs: ds.length,
            dialogParent: d ? d.parentElement.tagName : null,
            hasForm: !!f,
            btns,
            clicked: !!b,
            after: b ? { connected: b.isConnected, owner: b.form ? b.form.className.slice(0, 12) : null, disabled: b.disabled, formNoValidate: b.form ? b.form.noValidate : null } : null,
        };
    });
    // частая выборка: ошибки могут появляться и тут же стираться (form.reset в useEffect)
    out.samples = [];
    for (let i = 0; i < 25; i++) {
        out.samples.push(await page.evaluate(() => {
            const d = document.querySelector('[role="dialog"]');
            return {
                t: Math.round(performance.now()),
                msgs: d ? d.querySelectorAll('[data-slot="form-message"]').length : -1,
                invalid: d ? d.querySelectorAll('[aria-invalid="true"]').length : -1,
            };
        }));
        await page.waitForTimeout(60);
    }
    await page.waitForTimeout(400);
    out.afterButton = await page.evaluate(PROBE);
    out.ev = await page.evaluate(() => window.__ev);
    out.reqsAfterButton = await page.evaluate(() => (window.__h ? window.__h.reqs.filter((r) => r.m === "POST").length : -1));

    // ещё раз через Enter
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    out.afterEnter = await page.evaluate(PROBE);

    // blur-валидация: уходит ли ошибка при вводе корректного значения
    await page.evaluate((urlId) => {
        const el = document.querySelector(urlId);
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(el, "http://localhost:8081/feed-ok.xml");
        el.dispatchEvent(new Event("input", { bubbles: true }));
    }, sels[1]);
    await page.waitForTimeout(500);
    out.afterFixUrl = await page.evaluate(PROBE);

    out.diag = await page.evaluate(() => ({
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        dom: document.getElementsByTagName("*").length,
    }));
    out.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-10) : []));
    out.uncaught = await page.evaluate(() => (window.__h ? window.__h.uncaught : -1));
    out.console = consoleLines.slice(-20);
    out.dbg = dbg;
    return out;
});
