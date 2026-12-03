/**
 * DEF-24 (P2, S6-9): на узком экране трёхколоночная раскладка не адаптируется.
 *
 * Замер только читает: читалка в layout=three, затем вьюпорт 375×667 (эмуляция
 * CDP Emulation.setDeviceMetricsOverride поверх той же вкладки харнеса — как
 * page.emulateMedia в def3-system-theme.js, вкладки пользователя не трогает).
 *
 * Снимаем на каждой ширине: фактические ширины колонок и панели контента,
 * scrollWidth у reader-root и у документа, есть ли у reader-root горизонтальный
 * скролл (overflowX), и влезает ли кнопка селектора пользователя в вьюпорт.
 *
 * `offenders` — элементы, чей правый край торчит за вьюпорт, с полем `clippedBy`
 * (ближайший предок с overflow-x): по нему видно, кто клипнут скроллером читалки,
 * а кто действительно создаёт скролл всего документа. `docScrollH`/`innerH` —
 * вертикаль: reader-root это h-screen, и шапка сверху добавляет к ней свою высоту.
 *
 * Профиль и настройки не мутируются.
 */
const { run, installPatch, APP } = require("./harness");

const MEASURE = () => {
    const px = (el) => Math.round(el.getBoundingClientRect().width);
    const root = document.querySelector('[data-testid="reader-root"]');
    const doc = document.documentElement;
    const feeds = document.getElementById("reader-feeds-pane");
    const headlines = document.getElementById("reader-headlines-pane");
    const content = document.getElementById("reader-content-pane");
    const combo = document.querySelector('[role="combobox"]');
    const cs = root ? getComputedStyle(root) : null;
    // Кто из ПРЯМЫХ детей body вылезает за вьюпорт: дети reader-root клипнуты его
    // собственным overflow-x, поэтому виноват кто-то из детей body.
    const kidsOf = (parent) => [...parent.children].map((el) => ({
        tag: el.tagName.toLowerCase(),
        testid: el.getAttribute("data-testid"),
        w: Math.round(el.getBoundingClientRect().width),
        right: Math.round(el.getBoundingClientRect().right),
        scrollW: el.scrollWidth,
        pos: getComputedStyle(el).position,
    }));
    const htmlKids = kidsOf(document.documentElement);
    const bodyKids = kidsOf(document.body);
    // Кто торчит за правый край вьюпорта. Клипнутые overflow-x:auto предки не
    // мешают элементу вылезти в собственной системе координат, поэтому для
    // «скроллится ли документ» важнее scrollWidth у html/body — но обидчика по
    // этому списку видно сразу.
    // Кто торчит за правый край вьюпорта. Важно читать вместе с docScrollW:
    // у элемента внутри reader-root (overflow-x:auto) есть clippedBy — он клипнут
    // этим скроллером и доходит до пользователя его горизонтальным скроллом.
    // Без clippedBy наружу вылезает только то, что и делает скролл документа.
    const clippedBy = (el) => {
        for (let p = el.parentElement; p; p = p.parentElement) {
            if (["auto", "scroll", "hidden"].includes(getComputedStyle(p).overflowX)) {
                return p.id || p.getAttribute("data-testid") || p.tagName.toLowerCase();
            }
        }
        return null;
    };
    const offenders = [...document.querySelectorAll("*")]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(0, 8)
        .map((el) => ({
            tag: el.tagName.toLowerCase(),
            testid: el.getAttribute("data-testid"),
            id: el.id || null,
            cls: (el.getAttribute("class") || "").slice(0, 90),
            w: Math.round(el.getBoundingClientRect().width),
            right: Math.round(el.getBoundingClientRect().right),
            pos: getComputedStyle(el).position,
            clippedBy: clippedBy(el),
        }));
    const header = document.querySelector("header");
    return {
        vw: window.innerWidth,
        layout: root ? root.getAttribute("data-layout") : null,
        feedsW: feeds ? px(feeds) : null,
        headlinesW: headlines ? px(headlines) : null,
        contentW: content ? px(content) : null,
        rootScrollW: root ? root.scrollWidth : null,
        rootClientW: root ? root.clientWidth : null,
        rootOverflowX: cs ? cs.overflowX : null,
        docScrollW: doc.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        docOverflowX: getComputedStyle(doc).overflowX,
        comboRight: combo ? Math.round(combo.getBoundingClientRect().right) : null,
        comboVisible: combo ? combo.getBoundingClientRect().right <= window.innerWidth : null,
        headerW: header ? px(header) : null,
        headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : null,
        docScrollH: doc.scrollHeight,
        innerH: window.innerHeight,
        offenders,
        htmlKids,
        bodyKids,
    };
};

run("def24-narrow-viewport", async ({ page }) => {
    await page.addInitScript(installPatch);
    await page.goto(`${APP}/rss-list`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="reader-root"]');

    const wide = await page.evaluate(MEASURE);
    const natural = { width: wide.vw, height: await page.evaluate(() => window.innerHeight) };

    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(400);
    const narrow = await page.evaluate(MEASURE);

    // Перезагрузка на узком вьюпорте: сохранённые ширины не должны «починяться»
    // иначе, чем на живой загрузке.
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="reader-root"]');
    const narrowReloaded = await page.evaluate(MEASURE);

    await page.setViewportSize(natural);
    await page.waitForTimeout(300);
    const restored = await page.evaluate(MEASURE);

    return { wide, narrow, narrowReloaded, restored };
});
