/**
 * S5-7, S5-8, S5-9, S5-10, S5-12 — планировщик, параллельные refresh'и, read-маркеры.
 *
 * Логи бэкенда в файл не пишутся, поэтому вместо «смотрим лог rss-scheduled-task-» используются
 * наблюдаемые эффекты планировщика:
 *   RssConfig.nextRunAt    — пишется в updateNextRunAt() при ПОСТАНОВКЕ задачи (cron → nextCronRun,
 *                            иначе now+refreshMinutes) → по нему видно, каким правилом запланировали;
 *   RssConfig.lastCheckedAt/lastOkAt — пишутся в FeedHealthService.recordSuccess при каждой загрузке
 *                            → по ним видно, что задача реально сработала без наших POST.
 *
 * Запуск: node .e2e-fixtures/s5-scheduler.js
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { run, api, initEnv } = require("./harness");

const U = 41;          // текущий профиль QA
const U2 = 52;         // второй профиль (не текущий)
const FIXDIR = __dirname;

const rfc = (d) => new Date(d).toUTCString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const feedXml = (title, items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${title}</title><link>http://localhost:8081/</link><description>fixture S5</description>
${items.map((i) => `  <item>
    <title>${i.t}</title>
    <link>http://localhost:8081/article-1.html?i=${i.g}</link>
    <guid>${i.g}</guid>
    <pubDate>${rfc(Date.now() - (i.age || 0))}</pubDate>
    <description>fixture ${i.g}</description>
  </item>`).join("\n")}
</channel></rss>`;

const writeFixture = (file, xml) => fs.writeFileSync(path.join(FIXDIR, file), xml, "utf8");

const getFeeds = async (userId) => {
    const r = await api("GET", `/feeds/${userId}`);
    return Array.isArray(r.body) ? r.body : [];
};
const feedByName = async (userId, name) => (await getFeeds(userId)).find((f) => f.name === name) || null;
const listTitles = async (userId) => {
    const r = await api("GET", `/rss/list/${userId}`);
    return (Array.isArray(r.body) ? r.body : []).map((x) => x.title);
};
const importFeeds = (userId, feeds) => api("POST", `/feeds/import/${userId}`, { version: 1, feeds });
const dropFeeds = async (userId, rx) => {
    const cfg = await api("GET", `/user-config/find/${userId}`);
    if (!cfg.body || !cfg.body.userConfigPayload) return { status: cfg.status, note: "no config" };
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
const diffMin = (iso) => (iso == null ? null : +(((new Date(iso) - Date.now()) / 60000).toFixed(1)));

run("s5-scheduler", async ({ page, keep }) => {
    const out = { case: "S5-7/8/9/10/12", startedAt: new Date().toISOString() };
    keep(out);
    let slowServer = null;

    try {
        /* ───────────── S5-8: приоритет cron над refreshMinutes ───────────── */
        writeFixture("feed-cron.xml", feedXml("E2E S5-8", [{ g: "S58_A", t: "S58 A" }]));
        out.s58_import = (await importFeeds(U, [
            { name: "E2E S5-8 cron", url: "http://localhost:8081/feed-cron.xml", refreshCronExpression: "0 * * * * *", refreshMinutes: 59 },
            { name: "E2E S5-8 min", url: "http://localhost:8081/feed-cron.xml", refreshCronExpression: "", refreshMinutes: 59 },
            { name: "E2E S5-8 badcron", url: "http://localhost:8081/feed-cron.xml", refreshCronExpression: "не крон", refreshMinutes: 59 },
        ])).body;
        out.s58_readAt = new Date().toISOString();
        const f8 = await getFeeds(U);
        out.s58 = f8.filter((f) => /^E2E S5-8/.test(f.name)).map((f) => ({
            name: f.name,
            cron: f.refreshCronExpression,
            refreshMinutes: f.refreshMinutes,
            nextRunAt: f.nextRunAt,
            nextRunInMin: diffMin(f.nextRunAt),
        }));
        // существующая лента с Quartz-кроном «0 */15 * ? * *» — принимает ли его Spring CronExpression
        const quartz = f8.find((f) => f.name === "E2E OK");
        out.s58_quartz = quartz ? { name: quartz.name, cron: quartz.refreshCronExpression, nextRunAt: quartz.nextRunAt, nextRunInMin: diffMin(quartz.nextRunAt) } : null;

        /* ───────────── S5-7: auto-refresh текущего пользователя ───────────── */
        writeFixture("feed-auto.xml", feedXml("E2E S5-7 auto", [{ g: "S57_V1", t: "S57 V1" }]));
        out.s57_import = (await importFeeds(U, [
            { name: "E2E S5-7 auto", url: "http://localhost:8081/feed-auto.xml", refreshCronExpression: "", refreshMinutes: 1 },
        ])).body;
        const a0 = await feedByName(U, "E2E S5-7 auto");
        out.s57_t0 = new Date().toISOString();
        out.s57_feed0 = a0 && { uuid: a0.uuid, nextRunAt: a0.nextRunAt, nextRunInMin: diffMin(a0.nextRunAt), lastCheckedAt: a0.lastCheckedAt, lastOkAt: a0.lastOkAt };

        // через 5 с добавляем в фикстуру новую запись — её должен принести только планировщик
        await sleep(5000);
        writeFixture("feed-auto.xml", feedXml("E2E S5-7 auto", [
            { g: "S57_V1", t: "S57 V1" },
            { g: "S57_V2", t: "S57 V2 NEW" },
        ]));
        out.s57_fixtureChangedAt = new Date().toISOString();
        out.s57_manualRefreshesDuringWait = 0;

        const watch = [];
        for (let i = 0; i < 8; i++) {
            await sleep(15000);
            const f = await feedByName(U, "E2E S5-7 auto");
            const titles = await listTitles(U);
            watch.push({
                sec: (i + 1) * 15,
                lastCheckedAt: f && f.lastCheckedAt,
                lastOkAt: f && f.lastOkAt,
                fetchFailures: f && f.fetchFailureCount,
                hasV1: titles.includes("S57 V1"),
                hasV2: titles.includes("S57 V2 NEW"),
            });
            if (watch[watch.length - 1].hasV2) break;
        }
        out.s57_watch = watch;
        out.s57_autoAppeared = !!watch[watch.length - 1].hasV2;

        // UI: видна ли новая запись без перезагрузки
        await page.addInitScript(initEnv, "ru");
        await page.goto("http://localhost:5173/rss-list", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(1200);
        out.s57_uiNoReload = await page.evaluate(() => {
            const t = [...document.querySelectorAll('[role="option"]')].map((o) => (o.textContent || "").trim());
            return { rows: t.length, hasV2: t.some((x) => /S57 V2 NEW/.test(x)), hasV1: t.some((x) => /S57 V1/.test(x)) };
        });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length > 3, null, { timeout: 25000 });
        await page.waitForTimeout(800);
        out.s57_uiAfterReload = await page.evaluate(() => {
            const t = [...document.querySelectorAll('[role="option"]')].map((o) => (o.textContent || "").trim());
            return { rows: t.length, hasV2: t.some((x) => /S57 V2 NEW/.test(x)), hasV1: t.some((x) => /S57 V1/.test(x)) };
        });

        /* ───────────── S5-7b: лента НЕтекущего пользователя ───────────── */
        out.s57b_users = (await api("GET", "/user/find")).body;
        out.s57b_import = (await importFeeds(U2, [
            { name: "E2E S5-7 other", url: "http://localhost:8081/feed-auto.xml", refreshCronExpression: "", refreshMinutes: 1 },
        ])).body;
        const o0 = await feedByName(U2, "E2E S5-7 other");
        out.s57b_feed0 = o0 && { uuid: o0.uuid, nextRunAt: o0.nextRunAt, lastCheckedAt: o0.lastCheckedAt, lastOkAt: o0.lastOkAt };
        out.s57b_titles0 = await listTitles(U2);
        await sleep(75000);
        const o1 = await feedByName(U2, "E2E S5-7 other");
        out.s57b_feed1 = o1 && { nextRunAt: o1.nextRunAt, lastCheckedAt: o1.lastCheckedAt, lastOkAt: o1.lastOkAt };
        out.s57b_titles1 = await listTitles(U2);

        /* ───────────── S5-9: смена пользователя → планировщик ───────────── */
        const a1 = await feedByName(U, "E2E S5-7 auto");
        out.s59_before = {
            currentUser: (await api("GET", "/app-config/get")).body.appConfigPayload.defaultUserId,
            u41: a1 && { lastCheckedAt: a1.lastCheckedAt, lastOkAt: a1.lastOkAt, nextRunAt: a1.nextRunAt },
            u52: o1 && { lastCheckedAt: o1.lastCheckedAt, lastOkAt: o1.lastOkAt, nextRunAt: o1.nextRunAt },
        };
        out.s59_switch = await api("GET", `/app-config/set-current-user/${U2}`);
        const o2 = await feedByName(U2, "E2E S5-7 other");
        out.s59_u52_armed = o2 && { nextRunAt: o2.nextRunAt, nextRunInMin: diffMin(o2.nextRunAt), lastCheckedAt: o2.lastCheckedAt };
        await sleep(80000);
        const a2 = await feedByName(U, "E2E S5-7 auto");
        const o3 = await feedByName(U2, "E2E S5-7 other");
        out.s59_after = {
            u41: a2 && { lastCheckedAt: a2.lastCheckedAt, lastOkAt: a2.lastOkAt },
            u52: o3 && { lastCheckedAt: o3.lastCheckedAt, lastOkAt: o3.lastOkAt },
            u52_titles: await listTitles(U2),
        };
        out.s59_u41_frozen = out.s59_before.u41 && a2 && out.s59_before.u41.lastCheckedAt === a2.lastCheckedAt;
        out.s59_u52_running = !!((o2 && o3 && o3.lastCheckedAt && o3.lastCheckedAt !== o2.lastCheckedAt));
        out.s59_restore = await api("GET", `/app-config/set-current-user/${U}`);
        out.s59_restored = (await api("GET", "/app-config/get")).body.appConfigPayload.defaultUserId;

        /* ───────────── S5-10: параллельные refresh'и (busy) ───────────── */
        const slowXml = feedXml("E2E S5-10 slow", [{ g: "S510_A", t: "S510 A" }, { g: "S510_B", t: "S510 B" }]);
        slowServer = http.createServer((req, res) => {
            setTimeout(() => {
                res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
                res.end(slowXml);
            }, 5000);
        }).listen(8082);
        out.s510_import = (await importFeeds(U, [
            { name: "E2E S5-10 slow", url: "http://localhost:8082/feed-slow.xml", refreshCronExpression: "", refreshMinutes: 59 },
        ])).body;
        const sl = await feedByName(U, "E2E S5-10 slow");
        out.s510_uuid = sl && sl.uuid;
        const t = Date.now();
        const three = await Promise.all([0, 1, 2].map(() => api("POST", `/rss/refresh/${U}/${sl.uuid}`)));
        out.s510_concurrent = three.map((r) => ({ ms: Date.now() - t, status: r.status, body: r.body }));
        await sleep(1500);
        out.s510_after = (await api("POST", `/rss/refresh/${U}/${sl.uuid}`)).body;
        out.s510_titles = (await listTitles(U)).filter((x) => /^S510/.test(x));

        /* ───────────── S5-12: read-маркеры ───────────── */
        const titlesNow = await api("GET", `/rss/list/${U}`);
        const item = (titlesNow.body || []).find((x) => /S57 V2 NEW/.test(x.title)) || (titlesNow.body || []).find((x) => /S510/.test(x.title));
        out.s512_item = item && { id: item.id, title: item.title, sourceId: item.sourceId, rssUuid: item.rssUuid, status: item.status };
        if (item) {
            out.s512_markRead = await api("POST", `/rss/${item.id}/mark-read`);
            out.s512_afterMarkRead = (await listTitles(U)).includes(item.title);
            out.s512_refresh1 = (await api("POST", `/rss/refresh/${U}/${item.rssUuid}`)).body;
            out.s512_stillAbsentAfterRefresh = !(await listTitles(U)).includes(item.title);
            out.s512_forget = await api("DELETE", `/read-markers/${U}`);
            out.s512_refresh2 = (await api("POST", `/rss/refresh/${U}/${item.rssUuid}`)).body;
            out.s512_backAfterForget = (await listTitles(U)).includes(item.title);
            out.s512_markUnread = await api("POST", `/rss/${item.id}/mark-unread`);
            out.s512_backAfterMarkUnread = (await listTitles(U)).includes(item.title);
        }
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 400);
    } finally {
        if (slowServer) slowServer.close();
        // уборка своих лент
        out.cleanup41 = await dropFeeds(U, /^E2E S5-(7|8|10)/);
        out.cleanup52 = await dropFeeds(U2, /^E2E S5-7 other/);
        out.cleanupCurrent = (await api("GET", "/app-config/get")).body.appConfigPayload.defaultUserId;
        out.feeds41 = (await getFeeds(U)).map((f) => f.name);
        out.feeds52 = (await getFeeds(U2)).map((f) => f.name);
    }

    out.finishedAt = new Date().toISOString();
    return out;
});
