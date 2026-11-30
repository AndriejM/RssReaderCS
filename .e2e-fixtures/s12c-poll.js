/**
 * Читает результат долгого плана (s12c / s12d) из вкладки харнеса и закрывает её.
 * Возвращает компактную сводку: длинные массивы сжимаются до статистики,
 * иначе результат не влезает в ответ и теряется.
 *
 * Run: playwright browser_run_code_unsafe({ filename: ".e2e-fixtures/s12c-poll.js" })
 */
async (selected) => {
    const context = selected.context();
    const page = context.pages().find((p) => p.url().includes("localhost:5173"));
    if (!page) return { error: "no harness tab", tabs: context.pages().map((p) => p.url()) };
    const res = await page
        .evaluate(() => {
            const read = (k) => {
                try {
                    return JSON.parse(sessionStorage.getItem(k) || "[]");
                } catch (e) {
                    return [];
                }
            };
            const plan = (() => {
                try {
                    return JSON.parse(sessionStorage.getItem("__plan") || "null");
                } catch (e) {
                    return null;
                }
            })();
            const ids = (arr) => Array.from(new Set((arr || []).map((x) => (x.match(/unread-count\/(\d+)/) || [])[1]))).sort();
            const ts = (arr) => (arr || []).map((x) => Number(x.split("@")[1])).filter((n) => n);
            const compact = (s) => {
                if (!s) return null;
                const t = ts(s.unread);
                const gaps = [];
                for (let i = 1; i < t.length; i++) gaps.push(Math.round((t[i] - t[i - 1]) / 1000));
                return {
                    title: s.title,
                    url: s.url,
                    rows: s.rows,
                    counter: s.counter,
                    header: s.header ? s.header.slice(0, 70) : undefined,
                    headerLinks: s.headerLinks,
                    clickedSettings: s.clickedSettings,
                    clickedBack: s.clickedBack,
                    dom: s.dom,
                    heap: s.heap,
                    uncaught: s.uncaught,
                    errors: s.errors,
                    unreadCalls: (s.unread || []).length,
                    unreadUsers: ids(s.unread),
                    unreadGapsSec: gaps,
                    countSinceReturn: s.countSinceReturn,
                    sinceReturn: (s.sinceReturn || []).slice(0, 8),
                };
            };
            const out = { planStep: plan && plan.step, planId: plan && plan.planId, fatal: plan && plan.out && plan.out.fatal };
            if (plan && plan.out) {
                for (const k of Object.keys(plan.out)) {
                    if (k === "done") continue;
                    const v = plan.out[k];
                    out[k] = v && typeof v === "object" && v.title !== undefined ? compact(v) : v;
                }
            }
            const samples = read("__samples");
            if (samples.length) {
                const doms = samples.map((s) => s[1]);
                const heaps = samples.map((s) => s[2]).filter((n) => n != null);
                const reqs = samples.map((s) => s[3]);
                out.samples = {
                    n: samples.length,
                    spanSec: samples[samples.length - 1][0] - samples[0][0],
                    domFirst: doms[0],
                    domLast: doms[doms.length - 1],
                    domMax: Math.max.apply(null, doms),
                    heapFirst: heaps[0],
                    heapLast: heaps[heaps.length - 1],
                    heapMax: Math.max.apply(null, heaps),
                    unreadCallsFirst: reqs[0],
                    unreadCallsLast: reqs[reqs.length - 1],
                    unreadCallsGrowth: reqs[reqs.length - 1] - reqs[0],
                };
            }
            out.rejects = read("__rejects");
            out.errorsList = read("__errors").slice(0, 12);
            return out;
        })
        .catch((e) => ({ evalFailed: String(e).slice(0, 200) }));
    await page.close().catch(() => {});
    return res;
}
