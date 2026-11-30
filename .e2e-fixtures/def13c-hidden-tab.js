/**
 * Гипотеза к DEF-13: «залипший» диалог — следствие фоновой вкладки (CSS-анимации не идут,
 * Radix Presence не получает animationend). Вкладка-жертва уходит в фон до отправки формы.
 * Run: node .e2e-fixtures/def13c-hidden-tab.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

async function snapshot() {
    const r = await api("GET", "/user-config/find");
    return r.status === 200 ? r.body : null;
}

run("def13c-hidden-tab", async ({ page, context, keep }) => {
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

    // Уводим вкладку в фон: открываем и активируем другую.
    const other = await context.newPage();
    await other.goto("about:blank");
    await other.bringToFront();
    await page.waitForTimeout(700);
    out.visibilityBeforeSubmit = await page.evaluate(() => document.visibilityState);

    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        [...f.querySelectorAll("button")].find((x) => x.type === "submit").click();
    });

    const probe = () => page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return { present: false, vis: document.visibilityState };
        const cs = getComputedStyle(d);
        const r = d.getBoundingClientRect();
        return {
            present: true,
            state: d.getAttribute("data-state"),
            opacity: cs.opacity,
            pointerEvents: cs.pointerEvents,
            box: [Math.round(r.width), Math.round(r.height)],
            animName: cs.animationName,
            animPlayState: cs.animationPlayState,
            overlay: document.querySelectorAll('[data-slot="dialog-overlay"], [data-radix-dialog-overlay]').length,
            vis: document.visibilityState,
        };
    });

    for (const t of [500, 1500, 3000]) {
        await page.waitForTimeout(t === 500 ? 500 : t === 1500 ? 1000 : 1500);
        out.steps.push({ t, hidden: await probe() });
    }

    // Вернуть вкладку: если гипотеза верна, анимация доиграет и диалог исчезнет.
    await page.bringToFront();
    await page.waitForTimeout(800);
    out.afterFocus = await probe();

    out.saved = await snapshot();
    out.renameApplied = JSON.stringify(out.saved).includes(" X");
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
    try { await other.close(); } catch {}
    return out;
});
