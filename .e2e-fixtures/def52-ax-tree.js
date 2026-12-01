/**
 * DEF-52 (P2, S13-2/S13-5) — безымянные контролы по accessibility-дереву Chrome.
 *
 * §16.10 перечисляет безымянные «кнопки шапки, поиск, импорт, чекбокс и
 * иконка-кнопку, 4 комббокса». Срез a11y-survey.js считает имя приближённо
 * (aria-label → aria-labelledby → текст → alt/label) и потому даёт ложные
 * срабатывания: <a href="/"><button aria-label="Читалка"><svg/></button></a>
 * остаётся «безымянным», хотя имя приходит из вложенной кнопки.
 *
 * Здесь имя не вычисляется руками: Accessibility.getFullAXTree отдаёт то, что
 * уже посчитал Chrome (role, name, focusable, ignored). Заодно снимаем, чем
 * дерево видит landmarks и заголовки (DEF-51) и разделители (DEF-6/DEF-50) —
 * роль focusable separator'а в дереве тоже стоит проверить, а не предполагать.
 *
 * CDP-сессия — только чтение accessibility-дерева. Перехвата трафика (CDP Fetch,
 * page.route) нет и здесь: моки по-прежнему патчем XHR через addInitScript +
 * sessionStorage.__mock (§14.7). Своя вкладка, закрывается в finally.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

const waitOptions = async (page, ms = 20000) => {
    try {
        await page.waitForFunction(() => document.querySelectorAll('[role="listbox"] [role="option"]').length > 0,
            null, { timeout: ms });
        return true;
    } catch { return false; }
};

const axTree = async (page) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    await cdp.detach();
    const prop = (n, name) => {
        const p = (n.properties || []).find((x) => x.name === name);
        return p && p.value ? p.value.value : undefined;
    };
    const focusableOf = (n) => {
        if (n.focusable && n.focusable.value !== undefined) return !!n.focusable.value;
        return !!prop(n, "focusable");
    };
    const interesting = (role) => [
        "button", "link", "combobox", "textbox", "checkbox", "switch", "slider",
        "separator", "searchbox", "listbox", "option", "menu", "menuitem", "tab",
    ].includes(role);
    const named = [];
    const unnamed = [];
    const landmarks = {};
    const headings = [];
    for (const n of nodes) {
        if (n.ignored) continue;
        const role = (n.role && n.role.value) || "";
        const name = (n.name && n.name.value) || "";
        const domId = n.backendDOMNodeId ? `#${n.backendDOMNodeId}` : "";
        if (["banner", "navigation", "main", "complementary", "region", "contentinfo", "header", "form"].includes(role)) {
            landmarks[role] = (landmarks[role] || 0) + 1;
        }
        if (/^heading$/.test(role)) {
            headings.push({ level: n.level && n.level.value, name: name.slice(0, 50) });
        }
        if (interesting(role)) {
            const rec = { role, name: name.slice(0, 60), focusable: focusableOf(n), dom: domId };
            if (name.trim()) named.push(rec); else unnamed.push(rec);
        }
    }
    return {
        total: nodes.length,
        notIgnored: nodes.filter((n) => !n.ignored).length,
        landmarks,
        headings,
        namedCount: named.length,
        unnamed,
        separators: nodes.filter((n) => !n.ignored && n.role && n.role.value === "separator")
            .map((n) => ({
                name: (n.name && n.name.value) || "",
                focusable: focusableOf(n),
                valuenow: n.value && n.value.value,
                orientation: prop(n, "orientation"),
            })),
    };
};

/** Чем именно являются безымянные комббоксы: Radix показывает значение текстом,
 *  а role=combobox имени из содержимого не получает — нужен внешний label. */
const comboboxes = () => [...document.querySelectorAll('[role="combobox"]')].map((el) => {
    const prev = el.previousElementSibling;
    const wrap = el.closest("div,label,section");
    const lab = wrap && wrap.querySelector("label");
    return {
        tag: el.tagName.toLowerCase(),
        ariaLabel: el.getAttribute("aria-label"),
        labelledby: el.getAttribute("aria-labelledby"),
        text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 30),
        nearLabel: (prev && (prev.innerText || "").trim())
            ? prev.innerText.replace(/\s+/g, " ").trim().slice(0, 30)
            : (lab ? lab.innerText.replace(/\s+/g, " ").trim().slice(0, 30) : null),
        outer: el.outerHTML.replace(/\s+/g, " ").slice(0, 120),
    };
});

run("def52-ax-tree", async ({ page, mock, keep }) => {
    const res = {};
    keep(res);

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "en");
    await mock({ logOnly: true });

    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await waitOptions(page);
    await page.waitForTimeout(500);
    res.reader = await axTree(page);
    res.readerComboboxes = await page.evaluate(comboboxes);
    // Разделитель в порядке Tab: от первой опции списка фидов к разделителю.
    await page.locator('[role="listbox"] [role="option"]').first().focus();
    const tabStops = [];
    for (let i = 0; i < 8; i++) {
        await page.keyboard.press("Tab");
        const stop = await page.evaluate(() => {
            const el = document.activeElement;
            if (!el) return null;
            return {
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute("role"),
                label: (el.getAttribute("aria-label") || "").slice(0, 44),
                separator: el.matches('[role="separator"]'),
            };
        });
        tabStops.push(stop);
        if (stop && stop.separator) break;
    }
    res.readerTabStops = tabStops;
    // Безымянные ссылки из контента фида — это данные, не контролы приложения.
    res.reader.unnamed = res.reader.unnamed.slice(0, 25);

    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3, null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(600);
    res.settings = await axTree(page);
    res.settingsComboboxes = await page.evaluate(comboboxes);

    res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
    return res;
});
