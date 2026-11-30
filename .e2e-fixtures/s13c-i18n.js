/**
 * S13-8: многоязычность — обход всех языков (LANGUAGES из i18n.ts) по страницам
 * «Читалка» и «Настройки», поиск утечек сырых ключей (`xxx.yyy`), непереведённых
 * строк (латиница в не-EN UI), синхронизации `document.documentElement.lang`
 * и aria-атрибутов (переключатель макета — переводится ли подпись).
 *
 * Переключение — штатным механизмом приложения (`setLanguage` из того же модуля,
 * тот же путь, что у смен языка в настройках), без смены серверных настроек:
 * навигация выполняется клиентскими ссылками, поэтому перезагрузок нет и
 * settings-bootstrap не перебивает язык. Язык восстанавливается в конце.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13c-i18n.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString() };
    let page = null;

    const SAMPLE_KEYS = ["common.save", "nav.reader", "nav.settings", "reader.threePane", "reader.outlook", "reader.split", "reader.headlines", "reader.feeds", "group.addRss", "shortcuts.title", "settings.appSettingsTitle"];

    try {
        page = await context.newPage();
        await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 0, null, { timeout: 25000 });
        await page.waitForTimeout(1200);

        out.boot = await page.evaluate(() => ({
            langLocalStorage: localStorage.getItem("rss-language"),
            langAttr: document.documentElement.lang,
        }));

        // тот же модуль, что у приложения (Vite резолвит @/shared/i18n/i18n.ts в тот же id)
        out.module = await page.evaluate(async () => {
            try {
                const mod = await import("/src/shared/i18n/i18n.ts");
                window.__i18n = mod;
                return { ok: true, languages: mod.LANGUAGES, current: mod.getLanguage() };
            } catch (e) {
                return { ok: false, error: String(e).slice(0, 160) };
            }
        });
        const langs = (out.module && out.module.languages) || [];

        const scan = () =>
            page.evaluate(() => {
                const root = document.getElementById("root") || document.body;
                const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
                const texts = [];
                let n;
                while ((n = walker.nextNode())) {
                    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
                    if (!t) continue;
                    const p = n.parentElement;
                    if (!p) continue;
                    const cs = getComputedStyle(p);
                    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;
                    if (p.closest("script,style,noscript")) continue;
                    texts.push(t);
                }
                const uniq = [...new Set(texts)];
                // 1) утечки сырых ключей и незаполненных плейсхолдеров
                const keyLeak = uniq.filter((t) => /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9_]+)+$/.test(t) || /\{[a-zA-Z_][a-zA-Z0-9_]*\}/.test(t));
                // 2) «латинские» строки в не-EN интерфейсе (грубый, но рабочий сигнал пропуска перевода)
                const latin = uniq.filter((t) => t.length > 2 && /[A-Za-z]{3,}/.test(t) && !/[Ѐ-ӿ]/.test(t) && !/^(https?:|\/\/|www\.)/.test(t) && !/^(RssReader|localhost|[\d.:,\s-]+)$/.test(t) && !/[{}]/.test(t));
                // 3) aria-метки, которые должны переводиться
                const layout = [...document.querySelectorAll('button[aria-label][aria-pressed]')].map((b) => b.getAttribute("aria-label"));
                const ariaNamed = [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute("aria-label"));
                return {
                    langAttr: document.documentElement.lang,
                    textUniq: uniq.length,
                    keyLeakCount: keyLeak.length,
                    keyLeaks: keyLeak.slice(0, 8),
                    latinCount: latin.length,
                    latinSamples: latin.slice(0, 6),
                    layoutLabels: layout,
                    ariaUniqueCount: [...new Set(ariaNamed)].length,
                };
            });

        const switchTo = (lang) =>
            page.evaluate((code) => {
                try {
                    window.__i18n.setLanguage(code);
                } catch (e) {
                    return String(e).slice(0, 120);
                }
                return null;
            }, lang);

        const anchors = await page.evaluate(() => ({ settings: !!document.querySelector("a[href='/settings']"), reader: !!document.querySelector("a[href='/']") }));
        out.navAnchors = anchors;
        // переходы клиентскими ссылками (SPA-навигация, без перезагрузки → bootstrap не перебивает язык)
        const gotoRoute = (href) =>
            page.evaluate((h) => {
                const a = document.querySelector("a[href='" + h + "']");
                if (!a) return false;
                a.click();
                return true;
            }, href);

        out.perLang = [];
        for (const lang of langs) {
            const err = await switchTo(lang);
            await page.waitForTimeout(700);
            const row = { lang: lang, switchError: err, reader: await scan() };
            await page.screenshot({ path: ".e2e-fixtures/shots/i18n-" + lang + "-reader.png" }).catch(() => {});
            if (anchors.settings) {
                row.navToSettings = await gotoRoute("/settings");
                await page.waitForTimeout(1200);
                row.settings = await scan();
                await page.screenshot({ path: ".e2e-fixtures/shots/i18n-" + lang + "-settings.png" }).catch(() => {});
                row.navBack = await gotoRoute("/");
                await page.waitForTimeout(1000);
            }
            // перевод ключей напрямую из словарей
            row.keys = await page.evaluate(
                (keys) => {
                    const m = window.__i18n;
                    const code = m.getLanguage();
                    return keys.map((k) => {
                        const v = m.translateFor(code, k);
                        const en = m.translateFor("en", k);
                        return { k: k, v: v, sameAsEn: v === en, isKey: v === k };
                    });
                },
                SAMPLE_KEYS
            );
            out.perLang.push(row);
        }

        // поведение при перезагрузке: серверные настройки языка перебивают локальный выбор?
        out.reloadBehavior = await (async () => {
            await page.evaluate(() => window.__i18n.setLanguage("de"));
            await page.waitForTimeout(400);
            const before = await page.evaluate(() => ({ current: window.__i18n.getLanguage(), ls: localStorage.getItem("rss-language"), langAttr: document.documentElement.lang }));
            await page.reload({ waitUntil: "domcontentloaded" });
            await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 0, null, { timeout: 25000 });
            await page.waitForTimeout(1800);
            const after = await page.evaluate(() => ({ ls: localStorage.getItem("rss-language"), langAttr: document.documentElement.lang, title: document.title.slice(0, 24) }));
            return { before, after };
        })();

        out.restored = await page.evaluate((want) => {
            try {
                return import("/src/shared/i18n/i18n.ts").then((m) => {
                    m.setLanguage(want);
                    return { langLocalStorage: localStorage.getItem("rss-language"), langAttr: document.documentElement.lang, current: m.getLanguage() };
                });
            } catch (e) {
                return { error: String(e).slice(0, 120) };
            }
        }, out.boot && out.boot.langLocalStorage ? out.boot.langLocalStorage : "ru");

        out.diag = await page.evaluate(() => ({
            url: location.pathname,
            dom: document.getElementsByTagName("*").length,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
            uncaught: window.__err ? window.__err.length : 0,
        }));
    } catch (e) {
        out.fatal = String(e).slice(0, 500);
    } finally {
        if (page) {
            if (out.fatal) out.leftOpen = true;
            else await page.close().catch(() => {});
        }
        out.finishedAt = new Date().toISOString();
    }

    // компактное резюме
    const brief = (s) =>
        s && {
            lang: s.langAttr,
            txt: s.textUniq,
            leaks: s.keyLeakCount + (s.keyLeaks.length ? " → " + JSON.stringify(s.keyLeaks.slice(0, 3)) : ""),
            latin: s.latinCount + (s.latinSamples.length ? " → " + JSON.stringify(s.latinSamples.slice(0, 3)) : ""),
            layout: s.layoutLabels,
        };
    return {
        fatal: out.fatal || null,
        timing: [out.startedAt, out.finishedAt],
        diag: out.diag,
        boot: out.boot,
        module: out.module,
        navAnchors: out.navAnchors,
        reloadBehavior: out.reloadBehavior,
        perLang: (out.perLang || []).map((r) => ({
            lang: r.lang,
            switchError: r.switchError,
            nav: [r.navToSettings, r.navBack],
            reader: brief(r.reader),
            settings: brief(r.settings),
            sample: (r.keys || []).slice(0, 3).map((k) => k.v),
            sameAsEn: (r.keys || []).filter((k) => k.sameAsEn && !k.isKey).map((k) => k.k),
            unknownKeys: (r.keys || []).filter((k) => k.isKey).map((k) => k.k),
        })),
        restored: out.restored,
    };
}
