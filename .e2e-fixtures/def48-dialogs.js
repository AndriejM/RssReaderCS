/**
 * DEF-48 (P2, S13-4/S13-5) — модальность диалогов и возврат фокуса (02.12.2026).
 *
 * Карточка требует три вещи; харнесс меряет все три по каждому диалогу приложения:
 *  1. aria-modal="true" у role=dialog/alertdialog (сейчас его нет ни у одного, изоляция фона
 *     сделана массовым aria-hidden/inert — 28…53 элемента, §16.4);
 *  2. возврат фокуса на открывающий контрол после Esc / «Отмена» / клика по оверлею
 *     (сейчас фокус уходит в <body>);
 *  3. для диалога «?» — aria-describedby и строки таблицы (kbdRows: 0 в §16.4).
 * Плюс ловушка фокуса (15 Tab и 15 Shift+Tab, в §16.4 она работала — проверяем, что
 * правка её не сломала) и начальная точка фокуса.
 *
 * Правила §14.7: перехвата трафика нет (ни page.route, ни CDP Fetch), CDP только читает,
 * своя вкладка закрывается в finally (run() из harness.js).
 *
 * БЭкенД НЕ МУТИРУЕТСЯ: ни один диалог не сохраняется — закрытие только Esc / «Отмена» /
 * оверлей. Подтверждение удаления (AlertDialog) открывается и закрывается отменой; кнопка
 * действия («Удалить») не трогается: локатор ищет только Отмена/Cancel/Закрыть/Close.
 */
const { run, installPatch, initEnv, APP } = require("./harness");

const CANCEL_RX = /Отмена|Cancel|Закрыть|Close/i;

/** Куда смотрит фокус: в диалог, на открывающий контрол или в <body>. */
const FOCUS = () => {
    const a = document.activeElement;
    if (!a) return { tag: null, inDialog: false, isBody: false };
    const dlg = a.closest('[role="dialog"],[role="alertdialog"]');
    return {
        tag: a.tagName,
        role: a.getAttribute("role"),
        name: String(a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 40),
        inDialog: !!dlg,
        isBody: a === document.body,
        onOpener: !!document.querySelector("[data-h-opener]") && a === document.querySelector("[data-h-opener]"),
    };
};

/** Состояние открытого диалога + как изолирован фон. */
const DIALOG = () => {
    const all = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')];
    // Только реально открытый: элемент с data-state="closed" ещё висит в DOM до конца
    // анимации выхода, и считать его открытым — значит врать про stillOpen/ensureClosed.
    const c = all.find((el) => el.getAttribute("data-state") === "open");
    if (!c) return { open: false, dialogs: all.length };
    const textOf = (id) => (id
        ? String(id).split(/\s+/).map((i) => document.getElementById(i)).filter(Boolean)
            .map((el) => el.textContent.trim().slice(0, 60)).join(" / ")
        : null);
    const labelledBy = c.getAttribute("aria-labelledby");
    const describedBy = c.getAttribute("aria-describedby");
    return {
        open: true,
        dialogs: all.length,
        role: c.getAttribute("role"),
        ariaModal: c.getAttribute("aria-modal"),
        labelledBy,
        titleText: textOf(labelledBy),
        describedBy,
        descText: textOf(describedBy),
        tables: c.querySelectorAll("table").length,
        rows: c.querySelectorAll("tr").length,
        rowHeaders: c.querySelectorAll("th").length,
        // Массовый aria-hidden/inert вместо aria-modal — то, на что жалуются §16.4/§16.5.
        hiddenOutside: [...document.querySelectorAll('[aria-hidden="true"],[inert]')]
            .filter((el) => !c.contains(el) && el !== document.documentElement && el !== document.body).length,
    };
};

/**
 * Закрытие + куда и когда вернулся фокус. Radix снимает фокус-ловушку и удаляет элемент
 * только после анимации выхода (~200 мс), поэтому сначала ждём, пока диалог уйдёт из DOM,
 * потом ловим устойчивый фокус (два одинаковых снимка подряд).
 */
async function closed(page) {
    const t0 = Date.now();
    await page.waitForFunction(() => document.querySelectorAll('[role="dialog"],[role="alertdialog"]').length === 0,
        null, { timeout: 4000 }).catch(() => {});
    let focus = await page.evaluate(FOCUS);
    let stable = 0;
    while (Date.now() - t0 < 2500 && stable < 2) {
        await page.waitForTimeout(60);
        const now = await page.evaluate(FOCUS);
        stable = (now.tag === focus.tag && now.name === focus.name && now.isBody === focus.isBody) ? stable + 1 : 0;
        focus = now;
    }
    return {
        dialogsLeft: await page.evaluate(() => document.querySelectorAll('[role="dialog"],[role="alertdialog"]').length),
        focus,
        waitedMs: Date.now() - t0,
    };
}

/** N нажатий в одну сторону: сколько раз фокус вышел за пределы диалога. */
async function trap(page, key, n = 15) {
    let escapes = 0;
    const outside = [];
    for (let i = 0; i < n; i++) {
        await page.keyboard.press(key);
        await page.waitForTimeout(30);
        const f = await page.evaluate(FOCUS);
        if (!f.inDialog) {
            escapes++;
            if (outside.length < 3) outside.push(`${f.tag}:${f.name}`);
        }
    }
    return { presses: n, escapes, outside };
}

const cancelBtn = (page) => page.locator('[role="dialog"] button,[role="alertdialog"] button')
    .filter({ hasText: CANCEL_RX }).first();

/**
 * Гарантированно закрыть диалог перед следующим открытием: «Отмена» → Esc → перезагрузка.
 * Нужен потому, что Esc у AlertDialog (Radix) закрытие не обязан выполнять, а кликнуть по
 * контролу под модальным оверлеем нельзя — без этой страховки следующий прогон упал бы по
 * таймауту клика.
 */
async function ensureClosed(page) {
    if (!(await page.evaluate(DIALOG)).open) return "closed";
    const cancel = cancelBtn(page);
    if (await cancel.count()) {
        await cancel.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(250);
        if (!(await page.evaluate(DIALOG)).open) return "cancel";
    }
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300);
    if (!(await page.evaluate(DIALOG)).open) return "escape";
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    return "reloaded";
}

/**
 * Полный прогон одного диалога: помечаем открывающий контрол → открываем → замеры →
 * три способа закрытия (Esc, «Отмена», оверлей). Каждый способ — свой замер фокуса.
 */
async function probe(page, label, mark, open) {
    const rec = { label };
    await mark();
    await open();
    await page.waitForSelector('[role="dialog"],[role="alertdialog"]', { timeout: 6000 });
    await page.waitForTimeout(300);

    rec.opened = await page.evaluate(DIALOG);
    rec.initialFocus = await page.evaluate(FOCUS);
    rec.tabTrap = await trap(page, "Tab");
    rec.shiftTabTrap = await trap(page, "Shift+Tab");

    // 1) Esc
    await page.keyboard.press("Escape");
    await page.waitForTimeout(120);
    rec.afterEsc = await closed(page);

    // 2) «Отмена» / крестик
    rec.reopen1 = await ensureClosed(page);
    await mark();
    await open();
    await page.waitForSelector('[role="dialog"],[role="alertdialog"]', { timeout: 6000 });
    await page.waitForTimeout(300);
    const cancel = cancelBtn(page);
    if (await cancel.count()) {
        rec.cancelLabel = (await cancel.textContent() || "").trim();
        await cancel.click();
        await page.waitForTimeout(120);
        rec.afterCancel = await closed(page);
    } else {
        rec.afterCancel = { skipped: "no cancel button" };
    }

    // 3) клик по оверлею (для AlertDialog заблокирован по замыслу Radix)
    rec.reopen2 = await ensureClosed(page);
    await mark();
    await open();
    await page.waitForSelector('[role="dialog"],[role="alertdialog"]', { timeout: 6000 });
    await page.waitForTimeout(300);
    const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    await page.mouse.click(4, Math.round(vp.h / 2));
    await page.waitForTimeout(200);
    rec.afterOverlay = await closed(page);

    // страховка: к следующему прощупыванию диалог обязан быть закрыт
    if ((await page.evaluate(DIALOG)).open) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
        rec.forcedClose = await closed(page);
    }
    rec.stillOpen = (await page.evaluate(DIALOG)).open;
    await page.evaluate(() => document.querySelectorAll("[data-h-opener]").forEach((el) => el.removeAttribute("data-h-opener")));
    return rec;
}

async function main() {
    return run("def48-dialogs", async ({ page, snap, keep }) => {
        const res = { dialogs: [] };
        keep(res);
        await page.addInitScript(installPatch);
        await page.addInitScript(initEnv, "ru");

        /** Пометить контрол как открывающий (по локатору) и вернуть функцию клика. */
        const byName = async (rx) => {
            const loc = page.getByRole("button", { name: rx }).first();
            await loc.waitFor({ timeout: 8000 });
            await loc.evaluate((el) => {
                document.querySelectorAll("[data-h-opener]").forEach((e) => e.removeAttribute("data-h-opener"));
                el.setAttribute("data-h-opener", "1");
            });
            return loc;
        };

        // ── читалка ─────────────────────────────────────────────────────────────────────
        await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[role="listbox"] [role="option"]', { timeout: 20000 });
        await page.waitForTimeout(500);

        // Диалог «?» по кнопке: открывающий контрол — сама кнопка.
        res.dialogs.push(await probe(page, "читалка: «?» по кнопке",
            async () => { await byName(/Горячие клавиши/); },
            async () => { await page.getByRole("button", { name: /Горячие клавиши/ }).first().click(); }));

        // Диалог «?» по клавише: открывающего контрола нет, поэтому наводим фокус на кнопку
        // подсказки программно (без клика) и жмём «?» — фокус обязан вернуться на неё же.
        res.dialogs.push(await probe(page, "читалка: «?» по клавише",
            async () => { await byName(/Горячие клавиши/); },
            async () => {
                await page.getByRole("button", { name: /Горячие клавиши/ }).first().focus();
                await page.keyboard.press("?");
            }));

        const readerDiag = await snap("reader");

        // ── /settings ───────────────────────────────────────────────────────────────────
        await page.goto(APP + "/settings", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(900);

        // Группы лежат в Accordion. До DEF-73 у него был defaultValue="item-1", не совпадающий
        // ни с одним value={group.uuid}, — группа по умолчанию свёрнута, и кнопок GroupView
        // (добавить / удалить rss-ленту) в DOM просто нет. С 03.12 первая группа развёрнута,
        // поэтому разворачиваем только свёрнутую: клик по открытому заголовку её же и закроет.
        const acc = page.locator('[data-slot="accordion-trigger"]').first();
        if (await acc.count()
            && await acc.evaluate((el) => el.getAttribute("aria-expanded") !== "true")) {
            await acc.click();
            await page.waitForTimeout(500);
        }

        const dialogs = [
            ["settings: «Добавить группу»", /Добавить группу/],
            ["settings: «Изменить конфигурацию приложения»", /Изменить конфигурацию приложения/],
            ["settings: «Переименовать профиль»", /Переименовать профиль/],
            ["settings: «Добавить rss-ленту»", /Добавить rss-ленту/],
            ["settings: «Удалить RSS-ленту» (AlertDialog)", /Удалить RSS-ленту/],
            ["settings: «Забыть прочитанное» (AlertDialog)", /Забыть прочитанное/],
        ];
        for (const [label, rx] of dialogs) {
            try {
                res.dialogs.push(await probe(page, label,
                    async () => { await byName(rx); },
                    async () => { await page.getByRole("button", { name: rx }).first().click(); }));
            } catch (e) {
                res.dialogs.push({ label, error: String(e.message).slice(0, 200) });
                await page.keyboard.press("Escape").catch(() => {});
                await page.waitForTimeout(300);
            }
        }

        res.diag = { reader: readerDiag, settings: await snap("settings") };
        res.uncaughtShown = await page.evaluate(() => (window.__h ? window.__h.uncaughtShown : -1));
        res.errs = await page.evaluate(() => (window.__h ? window.__h.errs.slice(-6) : []));
        return res;
    });
}

main().then((r) => {
    if (r.error) console.log("ERROR", r.error);
}).catch((e) => {
    console.error("HARNESS FAILED:", e.message);
    process.exit(1);
});
