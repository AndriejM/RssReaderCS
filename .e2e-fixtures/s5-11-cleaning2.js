/**
 * S5-11 — джоба «очистки» (DynamicScheduler.startCleaning, fixedDelay 15 мин) + cleanMinutes.
 * Версия 2: учтены уроки первого прогона (out/s5-11-cleaning.json):
 *  - POST /feeds/import сразу СТАВИТ задачу и планировщик выполняет её немедленно
 *    (TaskScheduler.scheduleWithFixedDelay = initialDelay 0) → первый ручной refresh всегда
 *    получает busy:true. Нужен повтор.
 *  - поллинг должен следить за ВСЕМИ пятью записями, иначе «исчезновение» FRESH-записи
 *    (minFresh:false) неотличимо от «её никогда не было».
 *
 * Запуск: node .e2e-fixtures/s5-11-cleaning2.js   (долгий: ждёт джобу до 20 минут)
 */
const fs = require("fs");
const path = require("path");
const { api } = require("./harness");

const USER = 41;
const FIXDIR = __dirname;
const POLL_MS = 15_000;
const MAX_WAIT_MS = 20 * 60_000;
const D = 24 * 3600_000;

const rfc = (d) => new Date(d).toUTCString();
const ago = (ms) => rfc(Date.now() - ms);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const feedXml = (title, items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${title}</title><link>http://localhost:8081/</link><description>fixture S5-11</description>
${items.map((i) => `  <item>
    <title>${i.t}</title>
    <link>http://localhost:8081/article-1.html?i=${i.g}</link>
    <guid>${i.g}</guid>
    <pubDate>${i.p}</pubDate>
    <description>fixture ${i.g}</description>
  </item>`).join("\n")}
</channel></rss>`;

const writeFixture = (file, xml) => fs.writeFileSync(path.join(FIXDIR, file), xml, "utf8");

const list = async () => (await api("GET", `/rss/list/${USER}`)).body || [];
const titles = async () => (await list()).map((x) => x.title);
const getFeeds = async () => (await api("GET", `/feeds/${USER}`)).body || [];
const findFeed = async (name) => (await getFeeds()).find((f) => f.name === name) || null;

const refresh = async (uuid, attempts = 8) => {
    let last = null;
    for (let i = 0; i < attempts; i++) {
        last = (await api("POST", `/rss/refresh/${USER}/${uuid}`)).body;
        if (!last.busy) return { attempt: i + 1, ...last };
        await sleep(3000);
    }
    return { attempt: attempts, busyStuck: true, ...last };
};

(async () => {
    const out = { case: "S5-11 v2", startedAt: new Date().toISOString() };
    const dump = () => fs.writeFileSync(path.join(FIXDIR, "out", "s5-11-cleaning2.json"), JSON.stringify(out, null, 1), "utf8");
    const WATCH = ["S511B AGE 10D", "S511B AGE 3.5D", "S511B AGE FRESH", "S511B MIN 90M", "S511B MIN FRESH"];

    try {
        out.appConfig = (await api("GET", "/app-config/get")).body.appConfigPayload;
        out.backendNow = (await api("GET", "/feeds/" + USER)).body[0].lastCheckedAt;
        out.baselineUnread = (await api("GET", `/rss/unread-count/${USER}`)).body;

        writeFixture("feed-clean-age2.xml", feedXml("E2E S5-11b age", [
            { g: "S511B_AGE_10D", t: "S511B AGE 10D", p: ago(10 * D) },
            { g: "S511B_AGE_3_5D", t: "S511B AGE 3.5D", p: ago(3.5 * D) },
            { g: "S511B_AGE_FRESH", t: "S511B AGE FRESH", p: ago(3 * 60_000) },
        ]));
        writeFixture("feed-clean-min2.xml", feedXml("E2E S5-11b min", [
            { g: "S511B_MIN_90M", t: "S511B MIN 90M", p: ago(90 * 60_000) },
            { g: "S511B_MIN_FRESH", t: "S511B MIN FRESH", p: ago(3 * 60_000) },
        ]));

        out.import = (await api("POST", `/feeds/import/${USER}`, {
            version: 1,
            feeds: [
                { name: "E2E S5-11b age", url: "http://localhost:8081/feed-clean-age2.xml", refreshCronExpression: "", refreshMinutes: 59 },
                { name: "E2E S5-11b min", url: "http://localhost:8081/feed-clean-min2.xml", refreshCronExpression: "", refreshMinutes: 59, cleanMinutes: 60 },
            ],
        })).body;

        const feedAge = await findFeed("E2E S5-11b age");
        const feedMin = await findFeed("E2E S5-11b min");
        if (!feedAge || !feedMin) throw new Error("feed not created");
        out.feeds = {
            age: { uuid: feedAge.uuid, cleanMinutes: feedAge.cleanMinutes, nextRunAt: feedAge.nextRunAt },
            min: { uuid: feedMin.uuid, cleanMinutes: feedMin.cleanMinutes, nextRunAt: feedMin.nextRunAt },
        };

        // наполнение: планировщик уже грузит ленты немедленно после import → ждём и повторяем
        await sleep(8000);
        out.refresh0 = { age: await refresh(feedAge.uuid), min: await refresh(feedMin.uuid) };
        out.t0 = new Date().toISOString();
        const t0list = await titles();
        out.present0 = Object.fromEntries(WATCH.map((x) => [x, t0list.includes(x)]));
        out.unread0 = (await api("GET", `/rss/unread-count/${USER}`)).body;
        out.feedState0 = {
            age: await findFeed("E2E S5-11b age"),
            min: await findFeed("E2E S5-11b min"),
        };
        dump();

        const t = Date.now();
        out.polls = [];
        let detected = null;
        while (Date.now() - t < MAX_WAIT_MS) {
            await sleep(POLL_MS);
            const ts = await titles();
            const row = {
                at: new Date().toISOString(),
                sec: Math.round((Date.now() - t) / 1000),
                present: Object.fromEntries(WATCH.map((x) => [x, ts.includes(x)])),
                unread: (await api("GET", `/rss/unread-count/${USER}`)).body.unread,
            };
            out.polls.push(row);
            const gone = WATCH.filter((x) => !row.present[x]);
            if (gone.length) { detected = { gone, titles: ts }; break; }
            dump();
        }
        out.waitSec = Math.round((Date.now() - t) / 1000);
        out.detectedGone = detected ? detected.gone : null;
        out.detectedAt = out.polls.length ? out.polls[out.polls.length - 1].at : null;
        dump();

        if (!detected) {
            out.verdict = "TIMEOUT";
        } else {
            const ts = detected.titles;
            out.afterJob = Object.fromEntries([
                ["AGE_10D_gone", !ts.includes("S511B AGE 10D")],
                ["AGE_3_5D_gone", !ts.includes("S511B AGE 3.5D")],
                ["AGE_FRESH_present", ts.includes("S511B AGE FRESH")],
                ["MIN_90M_gone", !ts.includes("S511B MIN 90M")],
                ["MIN_FRESH_present", ts.includes("S511B MIN FRESH")],
            ]);
            // повторный refresh различает «удалено» (добавится заново) и «просто READ» (пропустится)
            out.reRefresh = { age: await refresh(feedAge.uuid), min: await refresh(feedMin.uuid) };
            const ts2 = await titles();
            out.afterReRefresh = {
                AGE_10D_back: ts2.includes("S511B AGE 10D"),
                AGE_3_5D_back: ts2.includes("S511B AGE 3.5D"),
                MIN_90M_back: ts2.includes("S511B MIN 90M"),
            };
            out.feedStateAfter = {
                age: await findFeed("E2E S5-11b age"),
                min: await findFeed("E2E S5-11b min"),
            };
            out.unreadAfter = (await api("GET", `/rss/unread-count/${USER}`)).body;
        }
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 300);
    }

    out.finishedAt = new Date().toISOString();
    dump();
    console.log(JSON.stringify(out).slice(0, 2500));
})();
