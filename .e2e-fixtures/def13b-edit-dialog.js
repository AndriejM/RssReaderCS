/**
 * DEF-13 (уточнение): закрывается ли диалог «Изменить rss-ленту» после сохранения,
 * и при какой видимости вкладки это происходит. Профиль восстанавливается снимком.
 * Run: node .e2e-fixtures/def13b-edit-dialog.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

async function snapshot() {
    const r = await api("GET", "/user-config/find");
    return r.status === 200 ? r.body : null;
}

run("def13b-edit-dialog", async ({ page, keep }) => {
    const out = { steps: [] };
    keep(out);
    const before = await snapshot();

    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });

    // Открыть первый аккордеон с группой и найти кнопку «Изменить rss-ленту».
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

    out.visibilityBefore = await page.evaluate(() => ({ vis: document.visibilityState, focus: document.hasFocus() }));

    // Меняем имя, чтобы сохранить было чем, и отправляем форму.
    await page.evaluate(() => {
        const el = document.querySelector('[role="dialog"] input');
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, el.value + " X");
        el.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const probe = () => page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return { present: false };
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
            hit: (() => { const h = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)); return h ? h.tagName + "#" + h.id : null; })(),
            vis: document.visibilityState,
        };
    });

    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        [...f.querySelectorAll("button")].find((x) => x.type === "submit").click();
    });

    // Частые пробы, чтобы поймать момент анимации закрытия.
    for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(150);
        out.steps.push({ t: (i + 1) * 150, s: await probe() });
    }

    out.saved = await snapshot();
    out.renameApplied = JSON.stringify(out.saved).includes(" X");
    // Вернуть только те профили, которые изменились (save принимает один объект).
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
    out.restoreApplied = JSON.stringify(await snapshot()).includes(" X");
    return out;
});
