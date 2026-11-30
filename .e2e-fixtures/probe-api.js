async (selected) => {
    const ctx = selected.context();
    const page = await ctx.newPage();
    const out = { created: page.constructor && page.constructor.name };
    try {
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 25000 });
        await page.waitForTimeout(3000);
        out.typeof = {
            keyboard: typeof page.keyboard,
            press: typeof page.keyboard && typeof page.keyboard.press,
            screenshot: typeof page.screenshot,
            getByRole: typeof page.getByRole,
            locator: typeof page.locator,
        };
        const loc = page.locator('[role="option"]');
        out.count = await loc.count();
        out.firstCtor = loc.first().constructor && loc.first().constructor.name;
        out.firstAttrs = Object.getOwnPropertyNames(Object.getPrototypeOf(loc.first())).slice(0, 10);
        try {
            out.isDisabled = await loc.first().isDisabled();
        } catch (e) {
            out.isDisabledError = String(e.message).slice(0, 120);
        }
        try {
            await page.keyboard.press("Escape");
            out.keyboardPress = "ok";
        } catch (e) {
            out.keyboardPressError = String(e.message).slice(0, 120);
        }
        try {
            await page.screenshot({ path: ".e2e-fixtures/probe-shot.png" });
            out.screenshot = "ok";
        } catch (e) {
            out.screenshotError = String(e.message).slice(0, 120);
        }
        try {
            out.getByRoleCount = await page.getByRole("option").count();
        } catch (e) {
            out.getByRoleError = String(e.message).slice(0, 120);
        }
        try {
            out.pagePress = await page.press("body", "Escape").then(() => "ok");
        } catch (e) {
            out.pagePressError = String(e.message).slice(0, 120);
        }
        try {
            out.ariaSnapshot = (await page.locator('[role="listbox"]').first().ariaSnapshot()).slice(0, 200);
        } catch (e) {
            out.ariaSnapshotError = String(e.message).slice(0, 120);
        }
    } catch (e) {
        out.fatal = String(e).slice(0, 300);
    }
    try {
        await page.close();
    } catch (e) {
        out.closeError = String(e).slice(0, 120);
    }
    return out;
}
