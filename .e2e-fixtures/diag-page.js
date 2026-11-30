/**
 * One-shot diagnostic: is the __def45 init patch installed, which API calls did the
 * page really make, and what do those endpoints answer right now?
 */
async (selected) => {
    const page = selected.context().pages().find((p) => (p.url() || "").includes("localhost:5173")) || selected;
    return await page.evaluate(async () => {
        const resources = performance.getEntriesByType("resource")
            .filter((e) => (e.name || "").includes("api") || /\/(rss|user|app-config|feeds)\b/.test(e.name || ""))
            .map((e) => ({url: e.name.replace(/^https?:\/\/[^/]+/, ""), status: e.responseStatus, ms: Math.round(e.duration)}));
        let probe = null;
        try {
            const r = await fetch("/api/app-config/get", {headers: {Accept: "application/json"}});
            probe = {status: r.status, body: (await r.text()).slice(0, 200)};
        } catch (e) {
            probe = {error: String(e)};
        }
        return {
            hasPatch: typeof window.__def45,
            mock: sessionStorage.getItem("__mock"),
            apiBase: (window.__API_BASE__ || null),
            resources,
            probe,
            bodyText: document.body.textContent.replace(/\s+/g, " ").trim().slice(0, 200),
            buttons: Array.from(document.querySelectorAll("button")).map((b) => b.textContent.trim().slice(0, 30)),
        };
    });
}
