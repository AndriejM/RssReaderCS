/**
 * S13-4, S13-5, S13-6, S13-7 — хоткеи, диалоги, live-region'ы.
 *
 *  S13-4: `?` открывает диалог горячих клавиш, повторное `?`/Esc закрывает, фокус возвращается.
 *  S13-5: Tab×12 в границах диалога, Shift+Tab, aria-modal/labelledby/describedby, Esc без сохранения.
 *  S13-6: тост и счётчик — в live-region (role/aria-live), время жизни тоста.
 *  S13-7: в <input> хоткеи не срабатывают (литеральный ввод), Escape только чистит поиск.
 *
 * Данные не меняются: в диалоге добавления фида только Esc/Отмена; для тоста — экспорт (чтение).
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s13b-dialogs.js" })
 */
async (selected) => {
    const context = selected.context();
    const out = { startedAt: new Date().toISOString() };

    const SNAP = () => {
        const sel = document.querySelector('[role="option"][aria-selected="true"]');
        return {
            active: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
            activeLabel: document.activeElement
                ? (document.activeElement.getAttribute("aria-label") || document.activeElement.innerText || document.activeElement.tagName)
                      .replace(/\s+/g, " ").trim().slice(0, 30)
                : null,
            selectedRow: sel ? sel.innerText.replace(/\s+/g, " ").trim().slice(0, 30) : null,
            dialogs: document.querySelectorAll('[role="dialog"]').length,
            url: location.pathname,
        };
    };

    let page = null;
    try {
        page = await context.newPage();
        await page.addInitScript(() => {
            try {
                localStorage.setItem("rss-language", "ru");
            } catch (e) {}
        });
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(
            () => document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]').length > 0,
            null,
            { timeout: 25000 }
        );
        await page.waitForTimeout(1200);

        // ── S13-7: хоткеи внутри <input> ────────────────────────────────────
        await page.evaluate(() => {
            const i = document.querySelector('input[type="text"], input:not([type])');
            if (i) i.focus();
        });
        const beforeTyping = await page.evaluate(SNAP);
        await page.keyboard.type("jkmf?/ d", { delay: 25 });
        await page.keyboard.press("Enter");
        await page.waitForTimeout(600);
        out.inInput = await page.evaluate(
            (b) => ({
                value: (document.querySelector('input[type="text"], input:not([type])') || {}).value,
                after: (function () {
                    const sel = document.querySelector('[role="option"][aria-selected="true"]');
                    return {
                        active: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
                        selectedRow: sel ? sel.innerText.replace(/\s+/g, " ").trim().slice(0, 30) : null,
                        dialogs: document.querySelectorAll('[role="dialog"]').length,
                        url: location.pathname,
                        options: document.querySelectorAll('[role="option"]').length,
                    };
                })(),
                before: b,
                extraTabs: document.querySelectorAll('button[aria-label="Горячие клавиши"]').length,
            }),
            beforeTyping
        );
        // Escape в поле: чистит поиск и снимает фокус, диалог не трогает
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        out.inInput.afterEscape = await page.evaluate(() => ({
            value: (document.querySelector('input[type="text"], input:not([type])') || {}).value,
            active: document.activeElement ? document.activeElement.tagName.toLowerCase() : null,
            dialogs: document.querySelectorAll('[role="dialog"]').length,
        }));
        // поиск реально фильтрует (sanity: `/` фокусирует поле)
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        await page.keyboard.press("Slash");
        await page.waitForTimeout(250);
        out.slashFocusesSearch = await page.evaluate(
            () => document.activeElement && document.activeElement.tagName.toLowerCase()
        );

        // ── S13-4: `?` — диалог горячих клавиш ──────────────────────────────
        await page.evaluate(() => document.activeElement && document.activeElement.blur());
        out.shortcuts = {};
        out.shortcuts.before = await page.evaluate(SNAP);
        await page.keyboard.press("Shift+Slash"); // '?'
        await page.waitForTimeout(700);
        out.shortcuts.opened = await page.evaluate(() => {
            const d = document.querySelector('[role="dialog"]');
            if (!d) return { open: false };
            const lb = d.getAttribute("aria-labelledby");
            const db = d.getAttribute("aria-describedby");
            const byId = (id) => {
                const el = id ? document.getElementById(id) : null;
                return el ? el.innerText.replace(/\s+/g, " ").trim().slice(0, 40) : null;
            };
            return {
                open: true,
                role: d.getAttribute("role"),
                modal: d.getAttribute("aria-modal"),
                labelledby: lb,
                labelledbyText: byId(lb),
                describedby: db,
                describedbyText: byId(db),
                hiddenOutside: document.querySelectorAll('[aria-hidden="true"]').length,
                listboxHidden: !!document
                    .querySelector('[role="listbox"][aria-label="Заголовки"]')
                    .closest('[aria-hidden="true"]'),
                kbdRows: d.querySelectorAll("kbd, [role=\"row\"], tr, li").length,
                text: d.innerText.replace(/\s+/g, " ").slice(0, 240),
                closeButtons: [...d.querySelectorAll("button")].map((b) =>
                    (b.getAttribute("aria-label") || b.innerText || "").trim().slice(0, 20)
                ),
            };
        });
        // Tab-ловушка внутри диалога
        const inside = [];
        for (let i = 0; i < 12; i++) {
            await page.keyboard.press("Tab");
            inside.push(
                await page.evaluate(() => {
                    const el = document.activeElement;
                    return {
                        inDialog: !!(el && el.closest('[role="dialog"]')),
                        name: el
                            ? (el.getAttribute("aria-label") || el.innerText || el.tagName).replace(/\s+/g, " ").trim().slice(0, 24)
                            : null,
                    };
                })
            );
        }
        out.shortcuts.tabConfinement = { total: inside.length, inside: inside.filter((x) => x.inDialog).length, names: inside.map((x) => x.name) };
        const back = [];
        for (let i = 0; i < 12; i++) {
            await page.keyboard.press("Shift+Tab");
            back.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
        }
        out.shortcuts.shiftTabConfinement = back.filter(Boolean).length + "/" + back.length;
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        out.shortcuts.afterEscape = await page.evaluate(SNAP);
        // повторное `?` закрывает (toggle) + клик по кнопке «?» возвращает фокус на неё
        await page.keyboard.press("Shift+Slash");
        await page.waitForTimeout(500);
        out.shortcuts.reopened = await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length);
        await page.keyboard.press("Shift+Slash");
        await page.waitForTimeout(500);
        out.shortcuts.closedBySecondPress = await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length);
        const trig = page.locator('button[aria-label="Горячие клавиши"]');
        if ((await trig.count()) > 0) {
            await trig.first().evaluate((el) => el.click());
            await page.waitForTimeout(500);
            out.shortcuts.byButton = await page.evaluate(() => ({
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                focusInDialog: !!document.activeElement.closest('[role="dialog"]'),
            }));
            await page.keyboard.press("Escape");
            await page.waitForTimeout(500);
            out.shortcuts.focusRestoredToTrigger = await page.evaluate(
                () => document.activeElement && (document.activeElement.getAttribute("aria-label") || document.activeElement.tagName)
            );
        }

        // ── S13-6: live-region счётчика + обход ARIA при смене выбора ───────
        out.liveRegions = await page.evaluate(() => {
            const nodes = [...document.querySelectorAll('[aria-live],[role="status"],[role="alert"],[role="log"]')];
            return nodes.map((el) => ({
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute("role"),
                live: el.getAttribute("aria-live"),
                atomic: el.getAttribute("aria-atomic"),
                relevant: el.getAttribute("aria-relevant"),
                text: el.innerText.replace(/\s+/g, " ").trim().slice(0, 40),
            }));
        });
        const counterBefore = await page.evaluate(
            () => (document.querySelector('[aria-live="polite"]') || {}).innerText
        );
        await page.evaluate(() => {
            const o = document.querySelectorAll('[role="listbox"][aria-label="Заголовки"] [role="option"]');
            if (o[3]) o[3].click();
        });
        await page.waitForTimeout(900);
        out.liveAfterSelect = {
            counter: await page.evaluate(() => (document.querySelector('[aria-live="polite"]') || {}).innerText),
            counterBefore: counterBefore,
        };

        // ── S13-5: диалог на странице настроек (открыть → Esc без сохранения) ─
        await page.goto("http://localhost:5173/settings", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(
            () => document.querySelectorAll("button").length > 5,
            null,
            { timeout: 25000 }
        );
        await page.waitForTimeout(1500);
        out.settings = await page.evaluate(() => {
            const btns = [...document.querySelectorAll("button")].map((b) =>
                (b.getAttribute("aria-label") || b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 28)
            );
            return {
                headings: [...document.querySelectorAll("h1,h2,h3,h4")].map((h) => h.innerText.trim().slice(0, 30)),
                addButtons: btns.filter((x) => /добав|создать|add|настрой/i.test(x)),
                buttons: btns.slice(0, 30),
                inputs: [...document.querySelectorAll("input,textarea")].map((i) => ({
                    type: i.type,
                    placeholder: i.placeholder,
                    aria: i.getAttribute("aria-label"),
                    labelledby: i.getAttribute("aria-labelledby"),
                    id: i.id,
                    labelFor: i.id ? !!document.querySelector('label[for="' + i.id + '"]') : false,
                })),
                tables: document.querySelectorAll("table").length,
                selects: document.querySelectorAll("select,[role=combobox]").length,
            };
        });
        const addLabel = await page.evaluate(() => {
            const b = [...document.querySelectorAll("button[aria-label]")].find(
                (x) => /rss/i.test(x.getAttribute("aria-label")) && !/(обнов|refresh)/i.test(x.getAttribute("aria-label"))
            );
            return b ? b.getAttribute("aria-label") : null;
        });
        const addBtn = addLabel ? page.locator(`button[aria-label="${addLabel}"]`).first() : null;
        const addCount = addBtn ? await addBtn.count() : 0;
        out.dialog = { trigger: addLabel };
        if (addCount > 0) {
            await addBtn.evaluate((el) => el.click());
            await page.waitForTimeout(700);
            out.dialog.opened = await page.evaluate(() => {
                const d = document.querySelector('[role="dialog"]');
                if (!d) return { open: false };
                const byId = (id) => {
                    const el = id ? document.getElementById(id) : null;
                    return el ? el.innerText.replace(/\s+/g, " ").trim().slice(0, 40) : null;
                };
                const lb = d.getAttribute("aria-labelledby");
                const db = d.getAttribute("aria-describedby");
                return {
                    open: true,
                    modal: d.getAttribute("aria-modal"),
                    title: byId(lb),
                    description: byId(db),
                    focusOnOpen: (document.activeElement.getAttribute("aria-label") || document.activeElement.tagName || "").slice(0, 20),
                    focusInside: !!document.activeElement.closest('[role="dialog"]'),
                    inputs: [...d.querySelectorAll("input,textarea")].map((i) => ({
                        placeholder: i.placeholder,
                        aria: i.getAttribute("aria-label"),
                        labelledby: i.getAttribute("aria-labelledby"),
                        id: i.id,
                        labelFor: i.id ? !!d.querySelector('label[for="' + i.id + '"]') : false,
                        required: i.required,
                    })),
                    buttons: [...d.querySelectorAll("button")].map((b) =>
                        (b.getAttribute("aria-label") || b.innerText || "").trim().slice(0, 20)
                    ),
                    firstInputHasLabel: [...d.querySelectorAll("input")].every(
                        (i) => !!i.getAttribute("aria-label") || !!i.getAttribute("aria-labelledby") || (i.id && !!d.querySelector('label[for="' + i.id + '"]'))
                    ),
                };
            });
            const conf = [];
            for (let i = 0; i < 12; i++) {
                await page.keyboard.press("Tab");
                conf.push(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')));
            }
            out.dialog.tabConfinement = conf.filter(Boolean).length + "/" + conf.length;
            await page.keyboard.press("Escape");
            await page.waitForTimeout(600);
            out.dialog.afterEscape = await page.evaluate(() => ({
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                focus: (document.activeElement.getAttribute("aria-label") || document.activeElement.innerText || document.activeElement.tagName || "").replace(/\s+/g, " ").trim().slice(0, 24),
            }));
        }

        // ── S13-6 (тост): экспорт фидов → toast.success в live-region ───────
        const exportIdx = await page.evaluate(() => {
            const btns = [...document.querySelectorAll("button")];
            const i = btns.findIndex((b) =>
                /экспорт|export/i.test((b.getAttribute("aria-label") || "") + " " + b.innerText)
            );
            return i;
        });
        out.toast = { exportButtonIndex: exportIdx };
        if (exportIdx >= 0) {
            await page.evaluate((i) => {
                document.querySelectorAll("button")[i].click();
            }, exportIdx);
            const marks = [];
            for (let i = 0; i < 12; i++) {
                await page.waitForTimeout(250);
                marks.push(
                    await page.evaluate(() => {
                        const secs = [...document.querySelectorAll('[role="status"],[aria-live]')].map((s) => ({
                            role: s.getAttribute("role"),
                            live: s.getAttribute("aria-live"),
                            label: s.getAttribute("aria-label"),
                            text: s.innerText.replace(/\s+/g, " ").trim().slice(0, 60),
                            toasts: s.querySelectorAll('[data-sonner-toast],[data-rich-colors],li').length,
                        }));
                        const sonner = document.querySelector('[data-sonner-toaster],[data-sonner-hotkey],ol[data-sonner-toaster]');
                        return {
                            any: secs.length > 0,
                            secs,
                            sonnerRoot: !!sonner,
                            sonnerText: sonner ? sonner.innerText.replace(/\s+/g, " ").trim().slice(0, 60) : null,
                            toastsDetail: [...document.querySelectorAll("[data-sonner-toast]")].map((t) => ({
                                role: t.getAttribute("role"),
                                live: t.getAttribute("aria-live"),
                                text: t.innerText.replace(/\s+/g, " ").trim().slice(0, 40),
                            })),
                            toasterSectionLabel: (() => {
                                const s = document.querySelector("[data-sonner-toaster]");
                                const box = s && (s.closest("section[aria-label]") || s.closest("[aria-label]"));
                                return box ? box.getAttribute("aria-label") : null;
                            })(),
                        };
                    })
                );
                if (marks.length >= 3 && marks[marks.length - 1].sonnerText) break;
            }
            // пока тост виден: не перекрывает ли он управление (кнопку «Экспорт»)?
            out.toastHitTest = await page.evaluate((i) => {
                const b = document.querySelectorAll("button")[i];
                if (!b) return null;
                const r = b.getBoundingClientRect();
                const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                const sec = document.querySelector("[data-sonner-toaster]");
                const sr = sec ? sec.getBoundingClientRect() : null;
                return {
                    buttonCenterCovered: hit ? !(hit === b || b.contains(hit)) : null,
                    hitTag: hit ? hit.tagName.toLowerCase() : null,
                    toasterRect: sr ? { top: Math.round(sr.top), left: Math.round(sr.left), w: Math.round(sr.width), h: Math.round(sr.height) } : null,
                    viewport: { w: innerWidth, h: innerHeight },
                    toasterOverlapsButton: sr ? !(sr.right < r.left || sr.left > r.right || sr.bottom < r.top || sr.top > r.bottom) : null,
                };
            }, exportIdx);
            out.toast = {
                samples: marks.filter((m) => m.sonnerText || m.secs.length),
                firstNonEmpty: marks.find((m) => m.sonnerText || (m.secs.length && m.secs.some((s) => s.text))),
            };
            await page.waitForTimeout(5000);
            out.toast.after5s = await page.evaluate(() => {
                const sonner = document.querySelector('[data-sonner-toaster]');
                return {
                    text: sonner ? sonner.innerText.replace(/\s+/g, " ").trim().slice(0, 60) : null,
                    toasts: sonner ? sonner.querySelectorAll('[data-sonner-toast]').length : 0,
                };
            });
        } else {
            out.toast = { skipped: "no export button" };
        }
    } catch (e) {
        out.fatal = String(e).slice(0, 600);
    } finally {
        if (page) {
            out.diag = await page
                .evaluate(() => ({
                    url: location.pathname,
                    dom: document.getElementsByTagName("*").length,
                    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
                    dialogs: document.querySelectorAll('[role="dialog"]').length,
                }))
                .catch(() => null);
            if (out.fatal) out.leftOpen = true;
            else await page.close().catch(() => {});
        }
        out.finishedAt = new Date().toISOString();
    }

    // ── компактное резюме (полный вывод не проходит в лимит MCP) ────────────
    const ii = out.inInput || {};
    const sc = out.shortcuts || {};
    const dg = out.dialog || {};
    const st = out.settings || {};
    const ts = out.toast || {};
    return {
        fatal: out.fatal || null,
        timing: [out.startedAt, out.finishedAt],
        s13_7_inInput: {
            typed: ii.value,
            dialogsWhileTyping: ii.after && ii.after.dialogs,
            url: ii.after && ii.after.url,
            optionsAfterFilter: ii.after && ii.after.options,
            rowChanged: !!(ii.before && ii.after && ii.before.selectedRow !== ii.after.selectedRow),
            afterEscape: ii.afterEscape,
            slashFocusesSearch: out.slashFocusesSearch,
        },
        s13_4_shortcuts: {
            open: sc.opened && sc.opened.open,
            role: sc.opened && sc.opened.role,
            modalAttr: sc.opened && sc.opened.modal,
            title: sc.opened && sc.opened.labelledbyText,
            describedby: sc.opened && sc.opened.describedbyText,
            rowsSemantics: sc.opened && sc.opened.kbdRows,
            closeButtons: sc.opened && sc.opened.closeButtons,
            ariaHiddenSiblings: sc.opened && sc.opened.hiddenOutside,
            listboxHiddenWhileOpen: sc.opened && sc.opened.listboxHidden,
            text: sc.opened && sc.opened.text,
            tabInside: sc.tabConfinement && sc.tabConfinement.inside + "/" + sc.tabConfinement.total,
            tabTargets: sc.tabConfinement && sc.tabConfinement.names && sc.tabConfinement.names.slice(0, 3),
            shiftTabInside: sc.shiftTabConfinement,
            afterEscapeActive: sc.afterEscape && sc.afterEscape.active,
            reopenedBySecondPress: sc.reopened,
            closedByThirdPress: sc.closedBySecondPress,
            byButton: sc.byButton,
            focusRestoredToTrigger: sc.focusRestoredToTrigger,
        },
        s13_6_liveRegions: {
            count: out.liveRegions && out.liveRegions.length,
            nodes: out.liveRegions && out.liveRegions.map((x) => x.tag + "|" + (x.role || "-") + "|" + (x.live || "-") + ":" + x.text),
            counterBefore: out.liveAfterSelect && out.liveAfterSelect.counterBefore,
            counterAfterSelect: out.liveAfterSelect && out.liveAfterSelect.counter,
        },
        s13_5_settingsPage: {
            headings: st.headings,
            inputs: st.inputs && st.inputs.length,
            inputsUnlabelled: st.inputs && st.inputs.filter((i) => !i.aria && !i.labelledby && !i.labelFor && !i.placeholder).length,
            tables: st.tables,
            selects: st.selects,
        },
        s13_5_dialog: {
            trigger: dg.trigger,
            open: dg.opened && dg.opened.open,
            modalAttr: dg.opened && dg.opened.modal,
            title: dg.opened && dg.opened.title,
            description: dg.opened && dg.opened.description,
            focusInsideOnOpen: dg.opened && dg.opened.focusInside,
            focusOnOpen: dg.opened && dg.opened.focusOnOpen,
            inputs: dg.opened && dg.opened.inputs,
            allInputsLabelled: dg.opened && dg.opened.firstInputHasLabel,
            buttons: dg.opened && dg.opened.buttons,
            tabInside: dg.tabConfinement,
            afterEscape: dg.afterEscape,
        },
        s13_6_toast: {
            skipped: ts.skipped || null,
            samples: ts.samples && ts.samples.length,
            first: ts.firstNonEmpty && { sonnerText: ts.firstNonEmpty.sonnerText, secs: ts.firstNonEmpty.secs },
            after5s: ts.after5s,
        },
    };
}
