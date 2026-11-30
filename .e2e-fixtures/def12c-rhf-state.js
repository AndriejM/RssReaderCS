/**
 * DEF-12, шаг 3: читаем внутреннее состояние react-hook-form из React-фибры.
 * От 4 невалидных полей сообщения исчезают, от 2 — появляются. Смотрим, что в _formState.errors.
 * Run: node .e2e-fixtures/def12c-rhf-state.js
 */
const { run, installPatch, initEnv } = require("./harness");

const PROBE = (arg) => {
    const set = (sel, value) => {
        const el = document.querySelector(sel);
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const fill = arg.fill;
    for (const k of Object.keys(fill)) set(k, fill[k]);
};

const FIND_RHF = () => {
    const el = document.querySelector('[role="dialog"] input');
    if (!el) return { error: "no input" };
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let root = el[key];
    let up = 0;
    while (root && root.return && up < 200) { root = root.return; up++; }
    const stack = [root];
    let node = null;
    let seen = 0;
    while (stack.length && seen < 20000) {
        const f = stack.pop();
        seen++;
        const v = f.memoizedProps && f.memoizedProps.value;
        if (v && typeof v === "object" && v._formControl) { node = v; break; }
        if (f.child) stack.push(f.child);
        if (f.sibling) stack.push(f.sibling);
    }
    if (!node) return { error: "rhf context not found", seen, up };
    const fc = node._formControl;
    const fs = fc._formState || {};
    const errors = fs.errors || {};
    const brief = {};
    for (const k of Object.keys(errors)) {
        const e = errors[k];
        brief[k] = e && typeof e === "object" ? { message: String(e.message).slice(0, 40), type: e.type } : typeof e;
    }
    return {
        seen,
        isArray: Array.isArray(errors),
        errorKeys: Object.keys(errors),
        errors: brief,
        values: fc._formValues,
        registered: Object.keys(fc._fields || {}),
        isSubmitted: fs.isSubmitted,
        submitCount: fs.submitCount,
        isValid: fs.isValid,
        isValidating: fs.isValidating,
        observers: (fc._subjects.state.observers || []).map((o) => (o.render ? o.render.name || "anon" : "?")).slice(0, 12),
    };
};

run("def12c-rhf-state", async ({ page, keep }) => {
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

    const ids = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => "#" + i.id.replace(/[^\w-]/g, (c) => "\\" + c)));
    out.ids = ids;

    const step = async (label, fill) => {
        await page.evaluate(PROBE, { sel: ids, fill });
        await page.waitForTimeout(250);
        await page.evaluate(() => {
            const d = document.querySelector('[role="dialog"]');
            const b = [...d.querySelectorAll("button")].find((x) => x.type === "submit");
            if (b) b.click();
        });
        await page.waitForTimeout(900);
        out[label] = await page.evaluate(FIND_RHF);
        out[label].msgs = await page.evaluate(() => document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length);
        out[label].invalid = await page.evaluate(() => document.querySelectorAll('[role="dialog"] [aria-invalid="true"]').length);
    };

    await step("two", { [ids[0]]: "Q", [ids[1]]: "not-a-url", [ids[2]]: "", [ids[3]]: "", [ids[4]]: "" });
    await step("plusCron", { [ids[0]]: "Q", [ids[1]]: "not-a-url", [ids[2]]: "abc", [ids[3]]: "", [ids[4]]: "" });
    await step("plusMinutes", { [ids[0]]: "Q", [ids[1]]: "not-a-url", [ids[2]]: "abc", [ids[3]]: "-1", [ids[4]]: "" });

    out.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-8) : []));
    out.reqs = await page.evaluate(() => (window.__h ? window.__h.reqs.filter((r) => r.m === "POST").length : -1));
    return out;
});
