/**
 * DEF-12, шаг 2: почему в браузере formState.errors не попадают в DOM.
 * Поднимаемся по React-фибре от input к FormProvider и читаем состояние RHF напрямую.
 * Run: node .e2e-fixtures/def12b-fiber.js
 */
const { run, installPatch, initEnv } = require("./harness");

const FIBER_PROBE = () => {
    const input = document.querySelector('[role="dialog"] input');
    if (!input) return { error: "no input" };
    const key = Object.keys(input).find((k) => k.startsWith("__reactFiber$"));
    const propsKey = Object.keys(input).find((k) => k.startsWith("__reactProps$"));
    if (!key) return { error: "no fiber key", keys: Object.keys(input).slice(0, 8) };
    let f = input[key];
    let found = null;
    let hops = 0;
    const providers = [];
    while (f && hops < 60) {
        const v = f.memoizedProps && f.memoizedProps.value;
        if (v && typeof v === "object" && v._formControl) {
            found = v;
            providers.push({ hops, names: Object.keys(v).slice(0, 12) });
            break;
        }
        f = f.return;
        hops++;
    }
    if (!found) return { error: "no rhf context in " + hops + " hops", propsKeys: Object.keys(input).slice(0, 6) };
    const fc = found._formControl;
    const fs = fc._formState || {};
    const errObj = fs.errors || {};
    const shape = (o) => {
        const out = {};
        for (const k of Object.keys(o)) {
            const v = o[k];
            out[k] = v && typeof v === "object" ? { message: v.message, type: v.type, keys: Object.keys(v).slice(0, 6) } : typeof v;
        }
        return out;
    };
    return {
        hops,
        providers,
        isArrayErrors: Array.isArray(errObj),
        errorKeys: Object.keys(errObj).slice(0, 10),
        errors: shape(errObj),
        isValid: fs.isValid,
        isValidating: fs.isValidating,
        isSubmitted: fs.isSubmitted,
        submitCount: fs.submitCount,
        dirty: Object.keys(fs.dirtyFields || {}),
        values: fc._formValues,
        names: Object.keys(fc._fields || {}),
        resolver: String(found._options && found._options.resolver).slice(0, 120),
        mode: found._options && found._options.mode,
        reValidate: found._options && found._options.reValidateMode,
        ariaInvalid: input.getAttribute("aria-invalid"),
        ownProps: propsKey ? Object.keys(input[propsKey]).slice(0, 12) : null,
    };
};

run("def12b-fiber", async ({ page, keep }) => {
    const out = {};
    keep(out);
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll("button").length > 4, null, { timeout: 25000 });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /rss/i.test(b.getAttribute("aria-label") || "")), null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(500);

    const findAdd = () => page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => /rss/i.test(x.getAttribute("aria-label") || "") && /добавить/i.test(x.getAttribute("aria-label") || ""));
        if (!b) return false;
        b.setAttribute("data-h-add", "1");
        return true;
    });
    out.filled = await findAdd();
    if (!out.filled) {
        await page.evaluate(() => {
            const t = document.querySelector('[data-slot="accordion-trigger"]');
            if (t) t.click();
        });
        await page.waitForTimeout(1200);
        out.filled = await findAdd();
    }
    if (!out.filled) {
        out.buttons = await page.evaluate(() => [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 40));
        return out;
    }

    await page.click('[data-h-add="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    const ids = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => "#" + i.id.replace(/[^\w-]/g, (c) => "\\" + c)));
    await page.evaluate((sels) => {
        const set = (sel, value) => {
            const el = document.querySelector(sel);
            if (!el) return;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
            setter.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        set(sels[0], "Q");
        set(sels[1], "not-a-url");
    }, ids);
    await page.waitForTimeout(300);

    out.before = await page.evaluate(FIBER_PROBE);

    await page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        const b = [...d.querySelectorAll("button")].find((x) => x.type === "submit");
        if (b) b.click();
    });
    await page.waitForTimeout(1200);
    out.afterSubmit = await page.evaluate(FIBER_PROBE);
    out.msgs = await page.evaluate(() => document.querySelectorAll('[role="dialog"] [data-slot="form-message"]').length);
    out.reqs = await page.evaluate(() => (window.__h ? window.__h.reqs.filter((r) => r.m === "POST").length : -1));
    out.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    return out;
});
