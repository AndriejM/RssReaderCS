/**
 * Probe the app's own api module from inside the page: what baseURL does the axios
 * client use, what does a real call return, and does the __def45 XHR patch see it?
 */
async (selected) => {
    const page = selected.context().pages().find((p) => (p.url() || "").includes("localhost:5173")) || selected;
    return await page.evaluate(async () => {
        const out = {before: null, after: null, defaults: null, call: null, xhr: null};
        const mod = await import("/src/shared/api/api.ts");
        out.exports = Object.keys(mod).slice(0, 40);
        const client = mod.apiClient;
        out.defaults = client ? {baseURL: client.defaults.baseURL, timeout: client.defaults.timeout} : "no apiClient export";

        out.before = JSON.parse(JSON.stringify(window.__def45 || {})).reqs;
        try {
            const v = await mod.getAppConfig();
            out.call = {ok: true, value: JSON.stringify(v).slice(0, 200)};
        } catch (e) {
            out.call = {ok: false, name: e && e.name, message: String(e && e.message), keys: Object.keys(e || {}), kind: e && e.kind, status: e && e.status, url: e && e.url};
        }
        out.after = JSON.parse(JSON.stringify(window.__def45 || {})).reqs;

        await new Promise((resolve) => {
            const x = new XMLHttpRequest();
            x.open("GET", (client && client.defaults.baseURL ? client.defaults.baseURL : "") + "/app-config/get");
            x.onloadend = () => {
                out.xhr = {url: x.responseURL, status: x.status, len: (x.responseText || "").length, head: (x.responseText || "").slice(0, 120)};
                resolve();
            };
            x.onerror = () => {
                out.xhr = {url: x.responseURL, status: x.status, error: true};
                resolve();
            };
            x.send();
        });
        out.reqsNow = JSON.parse(JSON.stringify(window.__def45 || {})).reqs;
        return out;
    });
}
