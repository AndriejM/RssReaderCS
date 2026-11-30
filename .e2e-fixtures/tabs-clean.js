/**
 * Служебный хелпер: показать все вкладки, которые открывали харнесы (localhost:5173),
 * закрыть их (вкладка пользователя chrome://extensions/ не трогается) и вернуть
 * текущего defaultUserId.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/tabs-clean.js" })
 */
async (selected) => {
    const context = selected.context();
    const cfg = await (await fetch("http://localhost:8080/app-config/get")).json();
    const closed = [];
    for (const p of context.pages()) {
        const u = p.url();
        if (u.indexOf("localhost:5173") !== -1) {
            try {
                await p.close();
                closed.push(u);
            } catch (e) {}
        }
    }
    return {
        defaultUserId: cfg.defaultUserId,
        closed: closed,
        remaining: context.pages().map((p) => p.url().slice(0, 50)),
    };
}
