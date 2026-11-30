/**
 * DEF-13, детальная запись закрытия диалога: частые пробы + MutationObserver,
 * чтобы видеть анимацию закрытия и судьбу overlay в видимой вкладке.
 * Run: node .e2e-fixtures/def13e-close-trace.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

async function snapshot() {
    const r = await api("GET", "/user-config/find");
    return r.status === 200 ? r.body : null;
}

run("def13e-close-trace", async ({ page, keep }) => {
    const out = { steps: [] };
    keep(out);
    const before = await snapshot();

    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });

    const findEdit = () => page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => /изменить rss/i.test(x.getAttribute("aria-label") || ""));
        if (!b) return false;
        b.setAttribute("data-h-edit", "1");
        return true;
    });
    let found = await findEdit();
    for (let i = 0; !found && i < 20; i++) {
        await page.evaluate(() => {
            const t = document.querySelector('[data-slot="accordion-trigger"]');
            if (t && t.getAttribute("data-state") !== "open") t.click();
        });
        await page.waitForTimeout(1000);
        found = await findEdit();
    }
    if (!found) {
        out.error = "no edit button";
        return out;
    }

    await page.click('[data-h-edit="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    out.openState = await page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        const cs = getComputedStyle(d);
        return {
            overlay: document.querySelectorAll('[data-slot="dialog-overlay"], [data-radix-dialog-overlay]').length,
            animIn: cs.animationName,
            animDuration: cs.animationDuration,
            transitionDuration: cs.transitionDuration,
            classes: d.className,
        };
    });

    // Пишем каждый кадр, пока жив диалог.
    await page.evaluate(() => {
        window.__trace = [];
        const t0 = performance.now();
        const tick = () => {
            const d = document.querySelector('[role="dialog"]');
            const o = document.querySelector('[data-slot="dialog-overlay"], [data-radix-dialog-overlay]');
            window.__trace.push({
                t: Math.round(performance.now() - t0),
                dialog: d ? d.getAttribute("data-state") + "/" + getComputedStyle(d).opacity + "/" + getComputedStyle(d).animationName : null,
                overlay: o ? o.getAttribute("data-state") + "/" + getComputedStyle(o).opacity : null,
            });
            if (window.__trace.length < 400) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });

    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        [...f.querySelectorAll("button")].find((x) => x.type === "submit").click();
    });
    await page.waitForTimeout(2500);

    out.trace = await page.evaluate(() => {
        const tr = window.__trace || [];
        // Сжимаем: только моменты смены состояния.
        const res = [];
        let prev = null;
        for (const r of tr) {
            const key = r.dialog + "|" + r.overlay;
            if (key !== prev) res.push(r);
            prev = key;
        }
        return { frames: tr.length, changes: res, last: tr[tr.length - 1] || null };
    });

    out.saved = await snapshot();
    out.restoredIds = [];
    if (before && out.saved) {
        const arr = Array.isArray(out.saved) ? out.saved : [];
        for (let i = 0; i < arr.length; i++) {
            if (JSON.stringify(arr[i]) !== JSON.stringify(before[i])) {
                const r = await api("POST", "/user-config/save", before[i]);
                out.restoredIds.push({ id: before[i].id, status: r.status });
            }
        }
    }
    return out;
});
