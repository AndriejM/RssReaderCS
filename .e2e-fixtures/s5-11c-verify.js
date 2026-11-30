/**
 * S5-11 (домер) — различение «удалено» vs «помечено READ» + проверка разбора pubDate.
 *
 * Почему нужен домер: в out/s5-11-cleaning2.json повторный refresh дал notModified:true (HTTP 304,
 * Last-Modified фикстуры не менялся) → ни одна запись не прошла обработку, и «исчезновение»
 * записей нельзя было отличить от «записей просто нет в ленте». Здесь перед refresh фикстуры
 * перезаписываются (растёт mtime → python http.server отдаёт новый Last-Modified → 200 вместо 304).
 *
 * Логика различения (RssLoaderService.saveIfNew): запись пропускается, если есть read-маркер
 * или строка в БД; удалённую строку refresh добавит заново (added+1, статус NEW).
 *   AGE 10D  (> daysForCleanRssItems=4)  → должна быть УДАЛЕНА  → added
 *   AGE 3.5D (> daysForSetRead=3, < 4)   → должна быть READ     → skipped
 *   MIN 90M  (cleanMinutes=60)            → должна быть УДАЛЕНА  → added
 *
 * Отдельно измеряется разбор pubDate: фикстура отдаёт RFC1123 в GMT, а БД хранит LocalDateTime,
 * с которым сравниваются LocalDateTime.now() в джобе чистки. Если зона не учитывается, возраст
 * всех записей смещается на смещение таймзоны сервера (здесь UTC+1) — именно это, вероятно,
 * и убрало в прошлом прогоне запись «3 минуты назад» из ленты с cleanMinutes=60.
 *
 * Запуск: node .e2e-fixtures/s5-11c-verify.js
 */
const fs = require("fs");
const path = require("path");
const { api } = require("./harness");

const U = 41;
const D = 24 * 3600_000;
const ago = (ms) => new Date(Date.now() - ms).toUTCString();

const feedXml = (title, items, stamp) => `<?xml version="1.0" encoding="UTF-8"?>
<!-- cachebust ${stamp} -->
<rss version="2.0"><channel>
  <title>${title}</title><link>http://localhost:8081/</link><description>fixture S5-11 verify</description>
${items.map((i) => `  <item>
    <title>${i.t}</title>
    <link>http://localhost:8081/article-1.html?i=${i.g}</link>
    <guid>${i.g}</guid>
    <pubDate>${i.p}</pubDate>
    <description>fixture ${i.g}</description>
  </item>`).join("\n")}
</channel></rss>`;

const writeFixture = (file, xml) => fs.writeFileSync(path.join(__dirname, file), xml, "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

(async () => {
    const out = { case: "S5-11 verify", startedAt: new Date().toISOString() };
    const dump = () => fs.writeFileSync(path.join(__dirname, "out", "s5-11c-verify.json"), JSON.stringify(out, null, 1), "utf8");

    try {
        const stamp = Date.now();
        const feedAge = await findFeed("E2E S5-11b age");
        const feedMin = await findFeed("E2E S5-11b min");
        out.feeds = { age: feedAge && feedAge.uuid, min: feedMin && feedMin.uuid };
        if (!feedAge || !feedMin) throw new Error("S5-11b feeds not found");

        out.before = {
            titles: (await titles()).filter((t) => /^S511B/.test(t)),
            unread: (await api("GET", `/rss/unread-count/${U}`)).body,
        };

        // ── A. разбор pubDate: запись «только что» (GMT) + запись «60 минут назад» (GMT)
        writeFixture("feed-tz.xml", feedXml("E2E S5-11c tz", [
            { g: "S511C_NOW", t: "S511C NOW", p: ago(0) },
            { g: "S511C_60M", t: "S511C 60M", p: ago(60 * 60_000) },
        ], stamp));
        out.tzImport = (await api("POST", `/feeds/import/${U}`, {
            version: 1,
            feeds: [{ name: "E2E S5-11c tz", url: "http://localhost:8081/feed-tz.xml", refreshCronExpression: "", refreshMinutes: 59 }],
        })).body;
        await sleep(7000);
        const tzFeed = await findFeed("E2E S5-11c tz");
        out.tzRefresh = tzFeed ? await refresh(tzFeed.uuid) : null;
        const tzItems = (await listItems()).filter((x) => /^S511C/.test(x.title)).map((x) => ({ title: x.title, pubDate: x.pubDate, fetchedAt: x.fetchedAt }));
        const tzFeedNow = await findFeed("E2E S5-11c tz");
        out.tz = {
            fixtureNowGmt: new Date(Date.now()).toUTCString(),
            backendLocalNow: tzFeedNow && tzFeedNow.lastCheckedAt,
            items: tzItems,
        };
        const nowItem = tzItems.find((x) => x.title === "S511C NOW");
        if (nowItem && tzFeedNow && tzFeedNow.lastCheckedAt) {
            out.tz.skewMin = +(((new Date(tzFeedNow.lastCheckedAt) - new Date(nowItem.pubDate)) / 60000).toFixed(1));
        }

        // ── B. различение «удалено» vs «READ» для записей прошлого прогона
        writeFixture("feed-clean-age2.xml", feedXml("E2E S5-11b age", [
            { g: "S511B_AGE_10D", t: "S511B AGE 10D", p: ago(10 * D) },
            { g: "S511B_AGE_3_5D", t: "S511B AGE 3.5D", p: ago(3.5 * D) },
            { g: "S511B_AGE_FRESH", t: "S511B AGE FRESH", p: ago(3 * 60_000) },
        ], stamp));
        writeFixture("feed-clean-min2.xml", feedXml("E2E S5-11b min", [
            { g: "S511B_MIN_90M", t: "S511B MIN 90M", p: ago(90 * 60_000) },
            { g: "S511B_MIN_FRESH", t: "S511B MIN FRESH", p: ago(3 * 60_000) },
        ], stamp));

        out.reRefresh = { age: await refresh(feedAge.uuid), min: await refresh(feedMin.uuid) };
        const ts = await titles();
        out.afterReRefresh = Object.fromEntries([
            ["AGE_10D_back", ts.includes("S511B AGE 10D")],
            ["AGE_3_5D_back", ts.includes("S511B AGE 3.5D")],
            ["AGE_FRESH_present", ts.includes("S511B AGE FRESH")],
            ["MIN_90M_back", ts.includes("S511B MIN 90M")],
            ["MIN_FRESH_back", ts.includes("S511B MIN FRESH")],
        ]);
        out.unreadAfter = (await api("GET", `/rss/unread-count/${U}`)).body;

        // ── C. уборка: удаляем свои ленты и их записи
        const cfg = await api("GET", `/user-config/find/${U}`);
        const p = cfg.body.userConfigPayload;
        let removed = 0;
        for (const g of p.groups || []) {
            const before = (g.rssConfigs || []).length;
            g.rssConfigs = (g.rssConfigs || []).filter((r) => !/^E2E S5-11/.test(r.name || ""));
            removed += before - g.rssConfigs.length;
        }
        out.dropFeeds = { status: (await api("POST", "/user-config/save", { id: cfg.body.id, userConfigPayload: p })).status, removed };
        const orphans = (await listItems()).filter((x) => /^S511/.test(x.title));
        out.orphanDelete = await Promise.all(orphans.map((x) => api("DELETE", `/rss/rss/${x.id}`)));
        out.feedsEnd = (await getFeeds()).map((f) => f.name);
        out.unreadEnd = (await api("GET", `/rss/unread-count/${U}`)).body;
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 300);
    }

    out.finishedAt = new Date().toISOString();
    dump();
    console.log(JSON.stringify(out).slice(0, 2400));
})();
