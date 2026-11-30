const { run, installPatch, initEnv, APP } = require("./harness");
run("tmp-flake", async ({ context }) => {
    const out = [];
    for (let i = 0; i < 6; i++) {
        const page = await context.newPage();
        page.setDefaultTimeout(20000);
        try {
            await page.addInitScript(installPatch);
            await page.addInitScript(initEnv, "en");
            await page.goto(APP + "/rss-list", { waitUntil: "domcontentloaded" });
            await page.waitForTimeout(4000);
            const r = await page.evaluate(() => {
                const boxes = [...document.querySelectorAll('[role="listbox"]')].map((lb) => ({
                    // aria-label is localized; keep only a stable ascii fingerprint
                    label: (lb.getAttribute("aria-label") || "").replace(/[^\x20-\x7e]/g, "#"),
                    opts: lb.querySelectorAll('[role="option"]').length,
                }));
                const req = (rx) => window.__h.reqs.filter((x) => rx.test(x.p)).map((x) => x.s + "@" + x.t).join(",");
                return {
                    list: req(/rss\/list/),
                    uc: req(/user-config\/find/),
                    set: req(/settings/),
                    boxes,
                };
            });
            out.push(r);
        } finally {
            await page.close();
        }
    }
    return out;
});
