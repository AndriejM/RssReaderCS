/**
 * DEF-13: диалог фида не закрывается после успешного сохранения.
 * Профиль бэкенда восстанавливается исходным снимком в конце.
 * Run: node .e2e-fixtures/def13-dialog-stuck.js
 */
const { run, installPatch, initEnv, api } = require("./harness");

const FEED_NAME = "HARNESS DEF-13";

async function snapshot() {
    const r = await api("GET", "/user-config/get");
    return r.status === 200 ? r.body : null;
}

async function restore(profile) {
    if (!profile) return "no snapshot";
    const r = await api("POST", "/user-config/save", profile);
    return r.status;
}

run("def13-dialog-stuck", async ({ page, keep }) => {
    const out = { steps: [] };
    keep(out);
    const before = await snapshot();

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
    for (let i = 0; !found && i < 20; i++) {
        await page.evaluate(() => {
            const t = document.querySelector('[data-slot="accordion-trigger"]');
            if (t && t.getAttribute("data-state") !== "open") t.click();
        });
        await page.waitForTimeout(1000);
        found = await findAdd();
    }
    if (!found) {
        out.error = "no add button";
        out.restore = await restore(before);
        return out;
    }

    await page.click('[data-h-add="1"]');
    await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    const ids = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => "#" + i.id.replace(/[^\w-]/g, (c) => "\\" + c)));
    await page.evaluate((sels) => {
        const set = (sel, v) => {
            const el = document.querySelector(sel);
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, v);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        set(sels[0], "HARNESS DEF-13");
        set(sels[1], "http://localhost:8081/feed-ok.xml");
    }, ids);

    const reqs = [];
    page.on("request", (r) => { if (r.url().includes("/user-config/save")) reqs.push(r.method() + " " + r.url()); });
    const resps = [];
    page.on("response", (r) => { if (r.url().includes("/user-config/save")) resps.push(r.status()); });

    const probe = () => page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return { present: false };
        const cs = getComputedStyle(d);
        const r = d.getBoundingClientRect();
        const cx = Math.round(r.left + r.width / 2);
        const cy = Math.round(r.top + r.height / 2);
        const hit = document.elementFromPoint(cx, cy);
        return {
            present: true,
            state: d.getAttribute("data-state"),
            opacity: cs.opacity,
            visibility: cs.visibility,
            pointerEvents: cs.pointerEvents,
            display: cs.display,
            box: [Math.round(r.width), Math.round(r.height)],
            animName: cs.animationName,
            animDuration: cs.animationDuration,
            hit: hit ? hit.tagName + "#" + hit.id : null,
            hitInDialog: hit ? d.contains(hit) : false,
            overlay: document.querySelectorAll('[data-slot="dialog-overlay"], [data-radix-dialog-overlay]').length,
            title: !!d.querySelector("h2"),
        };
    });

    await page.evaluate(() => {
        const f = document.querySelector('[role="dialog"] form');
        [...f.querySelectorAll("button")].find((x) => x.type === "submit").click();
    });

    for (const wait of [300, 700, 1500, 3000]) {
        await page.waitForTimeout(wait === 300 ? 300 : wait - (wait === 700 ? 300 : wait === 1500 ? 700 : 1500));
        out.steps.push({ label: "+" + wait + "ms", s: await probe() });
    }

    out.saveReqs = reqs;
    out.saveStatuses = resps;
    out.saved = (await snapshot());
    out.savedHasFeed = JSON.stringify(out.saved).includes(FEED_NAME);
    out.restore = await restore(before);
    out.afterRestore = JSON.stringify(await snapshot()).includes(FEED_NAME);
    return out;
});
