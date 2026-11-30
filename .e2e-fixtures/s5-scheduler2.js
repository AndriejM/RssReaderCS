/**
 * S5-8, S5-10, S5-12 — версия 2 (правки после первого прогона, out/s5-scheduler.json):
 *  - import лент с ОДИНАКОВЫМ url схлопывается (normalizeUrl = trim+lowercase, дедуп по url) →
 *    для трёх вариантов cron/minutes нужны разные url;
 *  - планировщик после import грузит ленту НЕМЕДЛЕННО (initialDelay 0) → до замера параллельных
 *    refresh'ей надо дождаться окончания этой загрузки, иначе все ответы busy:true;
 *  - реальный путь эндпоинтов статуса: /rss/rss/{id}/mark-read и /rss/rss/{id}/mark-unread
 *    (у контроллера базовый префикс /rss).
 *
 * Запуск: node .e2e-fixtures/s5-scheduler2.js
 */
const http = require("http");
const path = require("path");
const fs = require("fs");
const { run, api } = require("./harness");

const U = 41;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const diffMin = (iso) => (iso == null ? null : +(((new Date(iso) - Date.now()) / 60000).toFixed(1)));

const feedXml = (title, items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${title}</title><link>http://localhost:8081/</link><description>fixture S5 v2</description>
${items.map((i) => `  <item>
    <title>${i.t}</title>
    <link>http://localhost:8081/article-1.html?i=${i.g}</link>
    <guid>${i.g}</guid>
    <pubDate>${new Date(Date.now() - (i.age || 0)).toUTCString()}</pubDate>
    <description>fixture ${i.g}</description>
  </item>`).join("\n")}
</channel></rss>`;

const getFeeds = async () => (await api("GET", `/feeds/${U}`)).body || [];
const findFeed = async (name) => (await getFeeds()).find((f) => f.name === name) || null;
const listItems = async () => (await api("GET", `/rss/list/${U}`)).body || [];
const titles = async () => (await listItems()).map((x) => x.title);
const refresh = async (uuid, attempts = 10) => {
    let last = null;
    for (let i = 0; i < attempts; i++) {
        last = (await api("POST", `/rss/refresh/${U}/${uuid}`)).body;
        if (!last.busy) return { attempt: i + 1, ...last };
        await sleep(2500);
    }
    return { attempt: attempts, busyStuck: true, ...last };
};
const dropFeeds = async (rx) => {
    const cfg = await api("GET", `/user-config/find/${U}`);
    const p = cfg.body.userConfigPayload;
    let removed = 0;
    for (const g of p.groups || []) {
        const before = (g.rssConfigs || []).length;
        g.rssConfigs = (g.rssConfigs || []).filter((r) => !rx.test(r.name || ""));
        removed += before - g.rssConfigs.length;
    }
    const s = await api("POST", "/user-config/save", { id: cfg.body.id, userConfigPayload: p });
    return { status: s.status, removed };
};

run("s5-scheduler2", async ({ keep }) => {
    const out = { case: "S5-8/10/12 v2", startedAt: new Date().toISOString() };
    keep(out);
    let slowServer = null;

    try {
        /* ─────────── S5-8: приоритет cron над refreshMinutes ─────────── */
        fs.writeFileSync(path.join(__dirname, "feed-cron.xml"), feedXml("E2E S5-8", [{ g: "S58B_A", t: "S58B A" }]), "utf8");
        out.s58_import = (await api("POST", `/feeds/import/${U}`, {
            version: 1,
            feeds: [
                { name: "E2E S5-8b cron", url: "http://localhost:8081/feed-cron.xml?c=1", refreshCronExpression: "0 * * * * *", refreshMinutes: 59 },
                { name: "E2E S5-8b min", url: "http://localhost:8081/feed-cron.xml?c=2", refreshCronExpression: "", refreshMinutes: 59 },
                { name: "E2E S5-8b badcron", url: "http://localhost:8081/feed-cron.xml?c=3", refreshCronExpression: "не крон", refreshMinutes: 59 },
                { name: "E2E S5-8b badcron-nomin", url: "http://localhost:8081/feed-cron.xml?c=4", refreshCronExpression: "0 0 32 * *", refreshMinutes: null },
            ],
        })).body;
        out.s58_readAt = new Date().toISOString();
        out.s58 = (await getFeeds()).map((f) => ({
            name: f.name,
            cron: f.refreshCronExpression,
            refreshMinutes: f.refreshMinutes,
            nextRunAt: f.nextRunAt,
            nextRunInMin: diffMin(f.nextRunAt),
        }));

        /* ─────────── S5-10: параллельные refresh'и ─────────── */
        const slowXml = feedXml("E2E S5-10 slow", [{ g: "S510B_A", t: "S510B A" }, { g: "S510B_B", t: "S510B B" }]);
        let slowHits = 0;
        slowServer = http.createServer((req, res) => {
            slowHits++;
            setTimeout(() => {
                res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
                res.end(slowXml);
            }, 5000);
        }).listen(8082);

        out.s510_import = (await api("POST", `/feeds/import/${U}`, {
            version: 1,
            feeds: [{ name: "E2E S5-10b slow", url: "http://localhost:8082/feed-slow.xml", refreshCronExpression: "", refreshMinutes: 59 }],
        })).body;
        const sl = await findFeed("E2E S5-10b slow");
        out.s510_uuid = sl && sl.uuid;
        out.s510_warmup = await refresh(sl.uuid);        // ждём, пока планировщик закончит немедленную загрузку
        out.s510_hitsAfterWarmup = slowHits;

        const t = Date.now();
        const trio = await Promise.all([0, 1, 2].map(() => api("POST", `/rss/refresh/${U}/${sl.uuid}`)));
        out.s510_concurrent = trio.map((r) => ({ ms: Date.now() - t, status: r.status, ...r.body }));
        out.s510_hitsAfterTrio = slowHits;
        await sleep(6500);
        out.s510_after = await refresh(sl.uuid);
        out.s510_hitsFinal = slowHits;
        out.s510_titles = (await titles()).filter((x) => /^S510B/.test(x));

        /* ─────────── S5-12: read-маркеры ─────────── */
        const item = (await listItems()).find((x) => x.title === "S510B A");
        out.s512_item = item && { id: item.id, title: item.title, sourceId: item.sourceId, rssUuid: item.rssUuid, status: item.status };
        if (item) {
            out.s512_markRead = await api("POST", `/rss/rss/${item.id}/mark-read`);
            out.s512_absentAfterMarkRead = !(await titles()).includes(item.title);
            out.s512_refresh1 = await refresh(item.rssUuid);
            out.s512_absentAfterRefresh = !(await titles()).includes(item.title);
            out.s512_forget = await api("DELETE", `/read-markers/${U}`);
            out.s512_refresh2 = await refresh(item.rssUuid);
            out.s512_backAfterForget = (await titles()).includes(item.title);
            out.s512_markUnread = await api("POST", `/rss/rss/${item.id}/mark-unread`);
            out.s512_backAfterMarkUnread = (await titles()).includes(item.title);
            out.s512_refresh3 = await refresh(item.rssUuid);
            out.s512_stillThereAfterMarkUnread = (await titles()).includes(item.title);
        }
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 400);
    } finally {
        if (slowServer) slowServer.close();
        out.cleanup = await dropFeeds(/^E2E S5-(8b|10b)/);
        // орфаны от предыдущих прогонов этих же кейсов (ленты удалены, записи остались)
        const orphans = (await listItems()).filter((x) => /^S5(7|8|10)/.test(x.title) || /^S511 (AGE|MIN)/.test(x.title));
        out.orphans = orphans.map((x) => x.title);
        out.orphanDelete = await Promise.all(orphans.map((x) => api("DELETE", `/rss/rss/${x.id}`)));
        out.unreadEnd = (await api("GET", `/rss/unread-count/${U}`)).body;
        out.feedsEnd = (await getFeeds()).map((f) => f.name);
    }

    out.finishedAt = new Date().toISOString();
    return out;
});
