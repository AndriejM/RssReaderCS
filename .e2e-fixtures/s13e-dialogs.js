/**
 * S13-4/S13-5 (закрытие оговорки §16): диалоги на /settings — aria-атрибуты, фокус при открытии,
 * ловушка Tab, Esc, фокус после Esc, сохранность данных.
 * Ничего не сохраняем: только Отмена/Esc.
 * Run: node .e2e-fixtures/s13e-dialogs.js
 */
const { run, installPatch, initEnv } = require("./harness");

const ATTRS = () => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return null;
    const o = {};
    for (const a of Array.from(d.attributes)) o[a.name] = String(a.value).slice(0, 40);
    return {
        attrs: o,
        ariaModal: d.getAttribute("aria-modal"),
        describedby: d.getAttribute("aria-describedby"),
        labelledby: !!d.getAttribute("aria-labelledby"),
        anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
        hiddenSiblings: document.querySelectorAll('[aria-hidden="true"]').length,
        focus: (() => {
            const a = document.activeElement;
            return { tag: a.tagName.toLowerCase(), inDialog: !!a.closest('[role="dialog"]'), label: (a.getAttribute("aria-label") || a.innerText || "").replace(/\s+/g, " ").trim().slice(0, 24) };
        })(),
    };
};

run("s13e-dialogs", async ({ page, keep }) => {
    const out = {};
    keep(out);
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll("button").length > 8, null, { timeout: 25000 });
    await page.waitForTimeout(2500);

    out.controls = await page.evaluate(() =>
        [...document.querySelectorAll("button")]
            .map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 28))
            .filter(Boolean)
    );
    out.sections = await page.evaluate(() => [...document.querySelectorAll("h1,h2,h3,h4,h5")].map((h) => h.tagName + ":" + h.innerText.trim().slice(0, 30)));
    out.rows = await page.evaluate(() => document.querySelectorAll("tbody tr").length);

    // диалог редактирования фида (иконка-карандаш в таблице фидов)
    const edit = await page.evaluate(() => {
        const btns = [...document.querySelectorAll("tbody button, tbody a[role=button]")];
        const i = btns.findIndex((b) => /edit|ред|измен|настрой/i.test((b.getAttribute("aria-label") || "") + b.innerText));
        return { total: btns.length, idx: i, labels: btns.map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 24)).slice(0, 8) };
    });
    out.editBtn = edit;

    if (edit.idx >= 0) {
        await page.evaluate((i) => document.querySelectorAll("tbody button")[i].click(), edit.idx);
        await page.waitForTimeout(900);
        out.editDialog = await page.evaluate(ATTRS);
        const trap = [];
        for (let i = 0; i < 8; i++) {
            await page.keyboard.press("Tab");
            await page.waitForTimeout(120);
            trap.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
        }
        out.editDialog.tabInside = trap.filter(Boolean).length + "/" + trap.length;
        await page.keyboard.press("Escape");
        await page.waitForTimeout(700);
        out.editDialog.afterEscape = await page.evaluate(() => ({
            dialogs: document.querySelectorAll('[role="dialog"]').length,
            focusTag: document.activeElement.tagName.toLowerCase(),
            focusLabel: (document.activeElement.getAttribute("aria-label") || document.activeElement.innerText || "").replace(/\s+/g, " ").trim().slice(0, 24),
            rows: document.querySelectorAll("tbody tr").length,
        }));
    }

    // диалог добавления фида (кнопка с aria-label по ключу group.addRss)
    const add = await page.evaluate(() => {
        const btns = [...document.querySelectorAll("button")];
        const i = btns.findIndex((b) => /addrss|добав.*rss|rss.*добав/i.test((b.getAttribute("aria-label") || "") + b.innerText));
        return { idx: i, label: i >= 0 ? btns[i].getAttribute("aria-label") : null };
    });
    out.addBtn = add;
    if (add.idx >= 0) {
        await page.evaluate((i) => document.querySelectorAll("button")[i].click(), add.idx);
        await page.waitForTimeout(900);
        out.addDialog = await page.evaluate(ATTRS);
        if (out.addDialog) {
            await page.keyboard.press("Escape");
            await page.waitForTimeout(600);
            out.addDialog.afterEscape = await page.evaluate(() => ({
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                focusTag: document.activeElement.tagName.toLowerCase(),
            }));
        }
    }

    return out;
});
