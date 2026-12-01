/**
 * Срез состояния блока a11y (план 01.12, P2): DEF-50, DEF-51, DEF-52, DEF-60.
 *
 * Дефекты заведены 30.11 (§16.10, §16.7). Сегодня три кейса того же блока
 * (DEF-36, DEF-54, DEF-55) оказались либо уже починенными, либо артефактом
 * методики, поэтому перед правкой снимаем фактическое DOM-состояние, а не
 * повторяем вывод §16.10.
 *
 * Что меряем (по формулировкам §20.1):
 *   DEF-51 — «нет landmarks и ни одного заголовка h1…h3». Проверяем banner/header,
 *            nav, main, complementary, listbox и заголовки h1-h6 на /rss-list и
 *            /settings. В §16.10 пропущено, что <main> в разметке уже есть.
 *   DEF-50 — «role=separator без tabindex и aria-value*», «оба подписаны одним
 *            текстом». Снимаем все атрибуты разделителей.
 *   DEF-52 — «безымянные контролы». Считаем доступное имя приближённо
 *            (aria-label → aria-labelledby → текст → alt/label для input), спорные
 *            случаи выносим сниппетами, чтобы не чинить на глаз.
 *   DEF-60 — «панель контента не объявляется при смене записи». Смотрим, есть ли
 *            у панели контента имя/живой регион, и меняется ли что-то объявляемое
 *            при выборе другой записи.
 *
 * Правила §14.7: без page.route/CDP Fetch; моки только патчем XHR (addInitScript +
 * sessionStorage.__mock); своя вкладка с закрытием в finally; компактный результат.
 * Харнес ничего не сохраняет: читает и кликает по уже существующим записям.
 */
const { run, installPatch, initEnv, api, APP } = require("./harness");

const USER = 1;

const waitOptions = async (page, ms = 20000) => {
    try {
        await page.waitForFunction(() => document.querySelectorAll('[role="listbox"] [role="option"]').length > 0,
            null, { timeout: ms });
        return true;
    } catch { return false; }
};

const SURVEY = () => {
    const attr = (el, n) => el.getAttribute(n);
    const brief = (el) => {
        const cls = (el.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 3).join(".");
        const txt = (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40);
        return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls ? "." + cls : ""}${txt ? " «" + txt + "»" : ""}`;
    };

    // Приближённый accessible name: aria-label → aria-labelledby → текст → alt/label.
    const nameOf = (el) => {
        const al = el.getAttribute("aria-label");
        if (al && al.trim()) return { name: al.trim(), via: "aria-label" };
        const lb = el.getAttribute("aria-labelledby");
        if (lb) {
            const t = lb.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || "").join(" ").trim();
            if (t) return { name: t.slice(0, 60), via: "aria-labelledby" };
        }
        const img = el.tagName === "IMG" ? el.getAttribute("alt") : null;
        if (img && img.trim()) return { name: img.trim(), via: "alt" };
        const inner = el.querySelector(":scope > svg[aria-label], :scope > img[alt]");
        if (inner) {
            const n = inner.getAttribute("aria-label") || inner.getAttribute("alt");
            if (n && n.trim()) return { name: n.trim(), via: "inner" };
        }
        if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
            const id = el.id;
            if (id) {
                const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
                if (lab && lab.innerText.trim()) return { name: lab.innerText.trim(), via: "label[for]" };
            }
            const wrap = el.closest("label");
            if (wrap && wrap.innerText.trim()) return { name: wrap.innerText.trim().slice(0, 60), via: "wrapping label" };
            const ph = el.getAttribute("placeholder");
            if (ph && ph.trim()) return { name: ph.trim(), via: "placeholder" };
            return { name: "", via: "none" };
        }
        const t = (el.innerText || "").replace(/\s+/g, " ").trim();
        if (t) return { name: t.slice(0, 60), via: "text" };
        return { name: "", via: "none" };
    };

    const landmarks = {
        banner: document.querySelectorAll("header, [role=\"banner\"]").length,
        nav: document.querySelectorAll("nav, [role=\"navigation\"]").length,
        main: document.querySelectorAll("main, [role=\"main\"]").length,
        complementary: document.querySelectorAll("aside, [role=\"complementary\"]").length,
        region: document.querySelectorAll("section[aria-label], section[aria-labelledby], [role=\"region\"]").length,
        contentinfo: document.querySelectorAll("footer, [role=\"contentinfo\"]").length,
    };
    const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => ({
        tag: h.tagName.toLowerCase(),
        text: (h.innerText || "").replace(/\s+/g, " ").trim().slice(0, 50),
    }));

    const separators = [...document.querySelectorAll('[role="separator"]')].map((s) => ({
        orientation: attr(s, "aria-orientation"),
        label: attr(s, "aria-label"),
        labelledby: attr(s, "aria-labelledby"),
        tabindex: s.tabIndex,
        focusable: s.tabIndex >= 0,
        valuenow: attr(s, "aria-valuenow"),
        valuemin: attr(s, "aria-valuemin"),
        valuemax: attr(s, "aria-valuemax"),
        valuetext: attr(s, "aria-valuetext"),
        controls: attr(s, "aria-controls"),
        tag: s.tagName.toLowerCase(),
    }));

    const live = [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"], [aria-roledescription]')]
        .map((e) => ({
            tag: e.tagName.toLowerCase(),
            role: attr(e, "role"),
            live: attr(e, "aria-live"),
            label: (attr(e, "aria-label") || "").slice(0, 40),
            sonner: e.hasAttribute("data-sonner-toaster"),
        }));

    const controls = [...document.querySelectorAll(
        'button, a[href], input, select, textarea, [role="combobox"], [role="switch"], [role="checkbox"], [role="slider"], [role="tab"]'
    )].filter((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden" && el.offsetParent !== null;
    }).map((el) => {
        const n = nameOf(el);
        const outer = (el) => el.outerHTML.replace(/\s+/g, " ").slice(0, 140);
        return { el: brief(el), role: attr(el, "role"), name: n.name, via: n.via, outer: outer(el) };
    });

    return {
        url: location.pathname,
        landmarks,
        headings,
        separators,
        live,
        controlTotal: controls.length,
        unnamed: controls.filter((c) => !c.name).map((c) => ({ el: c.el, role: c.role, outer: c.outer })),
        nameVia: controls.reduce((acc, c) => (acc[c.via] = (acc[c.via] || 0) + 1, acc), {}),
    };
};

run("a11y-survey", async ({ page, mock, snap, keep }) => {
    const res = {};
    keep(res);

    // Харнес двигает колонки с клавиатуры, а это PUT настроек профиля → снимаем
    // настройки до прогона и возвращаем их в конце.
    const before = await api("GET", `/user-config/${USER}/settings`);
    res.settingsBefore = { status: before.status, columnWidths: before.body && before.body.columnWidths };

    await page.addInitScript(installPatch);
    await page.addInitScript(initEnv, "en");
    await mock({ logOnly: true });

    // ---------- читалка ----------
    await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
    await waitOptions(page);
    await page.waitForTimeout(500);
    res.reader = await page.evaluate(SURVEY);

    // DEF-60: чем объявляется панель контента и меняется ли объявляемое при выборе записи.
    res.readerContentPanel = await page.evaluate(() => {
        const main = document.querySelector("main") || document.querySelector('[role="main"]');
        const pick = (el) => {
            if (!el) return null;
            const a = {};
            for (const at of el.attributes) if (/^(role|aria-|id|tabindex)$/.test(at.name)) a[at.name] = at.value;
            return { tag: el.tagName.toLowerCase(), attrs: a, text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 70) };
        };
        const opts = [...document.querySelectorAll('[role="listbox"] [role="option"]')];
        return {
            main: pick(main),
            article: pick(document.querySelector("article, [data-testid*=\"content\" i]")),
            optionCount: opts.length,
            selected: opts.filter((o) => o.getAttribute("aria-selected") === "true").map((o) => (o.innerText || "").replace(/\s+/g, " ").trim().slice(0, 50)),
        };
    });

    const beforeSelect = await page.evaluate(() => {
        const main = document.querySelector("main");
        return (main && main.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120);
    });
    const opts = page.locator('[role="listbox"] [role="option"]');
    const n = await opts.count();
    res.readerOptionCount = n;
    if (n > 1) {
        await opts.nth(1).click();
        await page.waitForTimeout(700);
        const afterSelect = await page.evaluate(() => {
            const main = document.querySelector("main");
            return (main && main.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120);
        });
        res.readerSelectionChanged = beforeSelect !== afterSelect;
        res.readerAfterSelect = await page.evaluate(() => {
            const opts = [...document.querySelectorAll('[role="listbox"] [role="option"]')];
            return {
                selected: opts.filter((o) => o.getAttribute("aria-selected") === "true").length,
                activeDescendant: [...document.querySelectorAll('[role="listbox"]')].map((l) => l.getAttribute("aria-activedescendant")),
                focused: document.activeElement ? document.activeElement.tagName.toLowerCase() + (document.activeElement.getAttribute("role") ? "[" + document.activeElement.getAttribute("role") + "]" : "") : null,
            };
        });
    }

    // DEF-50: доходит ли фокус до разделителя и двигается ли колонка стрелками.
    res.readerSeparatorFocus = await page.evaluate(() => {
        const s = document.querySelector('[role="separator"]');
        if (!s) return { present: false };
        s.focus();
        return {
            present: true,
            gotFocus: document.activeElement === s,
            tabindex: s.tabIndex,
            label: s.getAttribute("aria-label"),
            valuenow: s.getAttribute("aria-valuenow"),
            valuemin: s.getAttribute("aria-valuemin"),
            valuemax: s.getAttribute("aria-valuemax"),
            controls: s.getAttribute("aria-controls"),
        };
    });

    // Клавиатура: ArrowRight по разделителю фидов → колонка шире на шаг, PUT один.
    const sep = page.locator('[role="separator"]').first();
    await sep.focus();
    const beforeKey = await page.evaluate(() => ({
        focused: document.activeElement === document.querySelector('[role="separator"]'),
        valuenow: document.querySelector('[role="separator"]').getAttribute("aria-valuenow"),
        paneWidth: (document.getElementById("reader-feeds-pane") || { style: {} }).style.width,
        puts: (window.__h ? window.__h.reqs : []).filter((r) => r.m === "PUT").length,
    }));
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(120);
    const midKey = await page.evaluate(() => ({
        valuenow: document.querySelector('[role="separator"]').getAttribute("aria-valuenow"),
        paneWidth: (document.getElementById("reader-feeds-pane") || { style: {} }).style.width,
        puts: (window.__h ? window.__h.reqs : []).filter((r) => r.m === "PUT").length,
    }));
    await page.waitForTimeout(700);
    const afterKey = await page.evaluate(() => ({
        valuenow: document.querySelector('[role="separator"]').getAttribute("aria-valuenow"),
        paneWidth: (document.getElementById("reader-feeds-pane") || { style: {} }).style.width,
        puts: (window.__h ? window.__h.reqs : []).filter((r) => r.m === "PUT").length,
    }));
    res.readerSeparatorKeyboard = { beforeKey, midKey, afterKey };

    // DEF-60: стрелки по заголовкам должны переносить фокус на выбранную запись
    // (roving focus) — иначе скринригер молчит, меняя только aria-selected.
    // Фокус ставим именно в колонку заголовков: из списка фидов стрелки остаются
    // глобальным хоткеем и фокус не перехватывают (так и задумано).
    await page.locator('[role="listbox"][aria-label*="аголовки"], [role="listbox"][aria-label*="Headlines"]')
        .locator('[role="option"]').first().focus();
    const focusBefore = await page.evaluate(() => {
        const el = document.activeElement;
        return {
            role: el && el.getAttribute("role"),
            selected: el && el.getAttribute("aria-selected"),
            text: (el && el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40),
        };
    });
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(250);
    const focusAfter = await page.evaluate(() => {
        const el = document.activeElement;
        const live = document.querySelector("main [aria-live]");
        return {
            role: el && el.getAttribute("role"),
            selected: el && el.getAttribute("aria-selected"),
            text: (el && el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40),
            live: live ? (live.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60) : null,
        };
    });
    res.readerArrowFocus = { focusBefore, focusAfter };

    // ---------- настройки ----------
    await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
    try {
        await page.waitForFunction(() => document.querySelectorAll('button[role="combobox"]').length >= 3, null, { timeout: 20000 });
    } catch {}
    await page.waitForTimeout(600);
    res.settings = await page.evaluate(SURVEY);

    res.snap = await snap("end");
    res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
    res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));

    // Возврат снятых настроек (клавиатурный ресайз их меняет).
    if (before.status === 200 && before.body) {
        const back = await api("PUT", `/user-config/${USER}/settings`, before.body);
        res.settingsRestored = { status: back.status, columnWidths: back.body && back.body.columnWidths };
    }
    return res;
});
