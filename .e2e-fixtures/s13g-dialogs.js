/**
 * S13-4/S13-5 (закрытие оговорки §16): поведение диалога Radix на /settings.
 * Диалог «Переименовать профиль» — тот же компонент Dialog, что и диалог фида, и он доступен
 * без изменения данных: открыли → сняли атрибуты/фокус/ловушку Tab → Escape.
 * Данные не меняются (сохранение не нажимается).
 * Run: node .e2e-fixtures/s13g-dialogs.js
 */
const { run, installPatch, initEnv } = require("./harness");

const PROBE = () => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return { open: false };
    const attrs = {};
    for (const a of Array.from(d.attributes)) attrs[a.name] = String(a.value).slice(0, 34);
    const a = document.activeElement;
    return {
        open: true,
        attrs,
        ariaModal: d.getAttribute("aria-modal"),
        describedby: d.getAttribute("aria-describedby"),
        labelledby: d.getAttribute("aria-labelledby"),
        anyAriaModal: document.querySelectorAll('[aria-modal="true"]').length,
        ariaHidden: document.querySelectorAll('[aria-hidden="true"]').length,
        focus: {
            tag: a.tagName.toLowerCase(),
            inDialog: !!a.closest('[role="dialog"]'),
            name: (a.getAttribute("aria-label") || a.innerText || a.type || "").replace(/\s+/g, " ").trim().slice(0, 26),
        },
        fields: [...d.querySelectorAll("input,textarea,select,[role=combobox]")].map((i) => ({
            tag: i.tagName.toLowerCase(),
            type: i.type || null,
            aria: i.getAttribute("aria-label"),
            labelledby: i.getAttribute("aria-labelledby"),
            id: i.id || null,
            labelFor: i.id ? !!document.querySelector('label[for="' + i.id + '"]') : false,
        })),
    };
};

run("s13g-dialogs", async ({ page, keep }) => {
    const out = {};
    keep(out);
    await page.addInitScript(initEnv, "ru");
    await page.addInitScript(installPatch);
    await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /переименовать профиль/i.test(b.getAttribute("aria-label") || b.innerText)), null, { timeout: 25000 });
    await page.waitForTimeout(1200);

    out.before = await page.evaluate(() => ({
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        focus: document.activeElement.tagName.toLowerCase(),
        rows: document.querySelectorAll("tbody tr").length,
    }));

    await page.click('button[aria-label="Переименовать профиль"]');
    await page.waitForTimeout(900);
    out.opened = await page.evaluate(PROBE);

    const trap = [];
    for (let i = 0; i < 10; i++) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(110);
        trap.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
    }
    out.tabInside = trap.filter(Boolean).length + "/" + trap.length;

    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    out.afterEscape = await page.evaluate(() => ({
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        focusTag: document.activeElement.tagName.toLowerCase(),
        focusName: (document.activeElement.getAttribute("aria-label") || document.activeElement.innerText || "").replace(/\s+/g, " ").trim().slice(0, 26),
        rows: document.querySelectorAll("tbody tr").length,
        nameStillThere: [...document.querySelectorAll("button")].some((b) => /переименовать профиль/i.test(b.getAttribute("aria-label") || "")),
    }));

    // тот же диалог, но закрытие кнопкой «Отмена»
    await page.click('button[aria-label="Переименовать профиль"]');
    await page.waitForTimeout(700);
    const cancel = await page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return null;
        const b = [...d.querySelectorAll("button")].find((x) => /отмен/i.test(x.innerText));
        if (!b) return { buttons: [...d.querySelectorAll("button")].map((x) => x.innerText.trim().slice(0, 18)) };
        b.click();
        return { clicked: b.innerText.trim() };
    });
    await page.waitForTimeout(800);
    out.afterCancel = { clicked: cancel, ...(await page.evaluate(() => ({
        dialogs: document.querySelectorAll('[role="dialog"]').length,
        focusTag: document.activeElement.tagName.toLowerCase(),
    }))) };

    return out;
});
