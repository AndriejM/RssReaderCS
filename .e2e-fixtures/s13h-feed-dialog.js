/**
 * S13-4/S13-5 (финальная добивка): диалог «Добавить rss-ленту» — та самая модалка фида.
 * Кнопка живёт в шапке таблицы группы (group-view.tsx:146), поэтому сначала нужно выбрать
 * группу (кнопка «DEFAULT»), иначе её в DOM нет — на этом вчерашний s13d-dialogs2 и споткнулся.
 * Ничего не сохраняем: только снятие атрибутов и Escape.
 * Run: node .e2e-fixtures/s13h-feed-dialog.js
 */
const { run, installPatch, initEnv } = require("./harness");

const PROBE = () => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { open: false };
    const attrs = {};
    for (const a of Array.from(d.attributes)) attrs[a.name] = String(a.value).slice(0, 30);
    const a = document.activeElement;
    return {
        open: true,
        attrs,
        ariaModal: d.getAttribute("aria-modal"),
        describedby: !!d.getAttribute("aria-describedby"),
        labelledby: !!d.getAttribute("aria-labelledby"),
        anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
        ariaHidden: document.querySelectorAll('[aria-hidden="true"]').length,
        title: (d.querySelector("h1,h2,h3,h4,[data-slot=dialog-title]") || {}).innerText || null,
        focus: {
            tag: a.tagName.toLowerCase(),
            inDialog: !!a.closest('[role="dialog"]'),
            name: (a.getAttribute("aria-label") || a.innerText || a.type || "").replace(/\s+/g, " ").trim().slice(0, 26),
        },
        fields: [...d.querySelectorAll("input,textarea,select,[role=combobox],[role=checkbox]")].map((i) => ({
            tag: i.tagName.toLowerCase(),
            type: i.type || i.getAttribute("role") || null,
            aria: i.getAttribute("aria-label"),
            labelledby: i.getAttribute("aria-labelledby"),
            id: i.id || null,
            labelFor: i.id ? !!document.querySelector('label[for="' + i.id + '"]') : false,
            value: (i.value || "").toString().slice(0, 16),
        })),
        buttons: [...d.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 22)),
    };
};

run("s13h-feed-dialog", async ({ page, keep }) => {
    const out = {};
    keep(out);
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /добавить группу/i.test(b.getAttribute("aria-label") || b.innerText)), null, { timeout: 25000 });
    await page.waitForTimeout(1500);

    out.groupBtns = await page.evaluate(() =>
        [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim()).filter((x) => /default|групп/i.test(x)).slice(0, 6));

    await page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => /^default$/i.test((x.innerText || "").trim()));
        if (b) b.click();
    });
    await page.waitForTimeout(1500);

    out.addBtn = await page.evaluate(() => {
        const b = [...document.querySelectorAll('button[aria-label="Добавить rss-ленту"]')][0];
        return { found: !!b, label: b ? b.getAttribute("aria-label") : null };
    });
    if (!out.addBtn.found) {
        out.buttonsNow = await page.evaluate(() => [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 26)).filter(Boolean).slice(0, 40));
        return out;
    }

    out.before = await page.evaluate(() => ({ dialogs: document.querySelectorAll('[role="dialog"]').length, feedRows: document.querySelectorAll("tbody tr").length, focus: document.activeElement.tagName.toLowerCase() }));

    await page.click('button[aria-label="Добавить rss-ленту"]');
    await page.waitForTimeout(1000);
    out.opened = await page.evaluate(PROBE);

    const trap = [];
    for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(110);
        trap.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
    }
    out.tabInside = trap.filter(Boolean).length + "/" + trap.length;

    await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    out.afterEscape = await page.evaluate(() => ({
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        focusTag: document.activeElement.tagName.toLowerCase(),
        focusName: (document.activeElement.getAttribute("aria-label") || document.activeElement.innerText || "").replace(/\s+/g, " ").trim().slice(0, 26),
        feedRows: document.querySelectorAll("tbody tr").length,
    }));

    return out;
});
