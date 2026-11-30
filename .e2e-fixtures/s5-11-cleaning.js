/**
 * S5-11 — джоба «очистки» записей (DynamicScheduler.startCleaning, fixedDelay 15 мин,
 * initialDelay 5 мин) + per-feed cleanMinutes.
 *
 * Логи бэкенда в файл не пишутся (application.properties: только logging.level), H2-консоль
 * не включена (spring.h2.console.enabled не задан) → pub_date в БД не подделать. Поэтому
 * возраст записей задаём самим фикстуром: RSS-парсер берёт pubDate из ленты.
 *
 * Проверяемое поведение (по коду):
 *   setStatusByUserIdAndStatusAndPubDate: NEW и pubDate < now-daysForSetRead(3) → READ
 *   deleteByUserIdAndStatusAndPubDate:    READ и pubDate < now-daysForCleanRssItems(4) → DELETE
 *   deleteByUserIdAndRssUuidAndPubDateBefore: чистит ленту по cleanMinutes (обе джобы в одном проходе)
 *
 * Дискриминатор «удалено vs помечено прочитанным»: повторный refresh. saveIfNew пропускает
 * запись, если она есть в БД (exists) или есть read-маркер; удалённую запись он добавит снова
 * (added+1), существующую — пропустит.
 *
 * Запуск: node .e2e-fixtures/s5-11-cleaning.js   (долгий: ждёт до 20 минут)
 */
const fs = require("fs");
const path = require("path");
const { api } = require("./harness");

const USER = 41;
const FIXDIR = __dirname;
const POLL_MS = 20_000;
const MAX_WAIT_MS = 20 * 60_000;

const rfc = (d) => new Date(d).toUTCString();
const ago = (ms) => rfc(Date.now() - ms);
const D = 24 * 3600_000;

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

const writeFixture = (file, xml) => {
    const p = path.join(FIXDIR, file);
    fs.writeFileSync(p, xml, "utf8");
    return p;
};

const listTitles = async () => {
    const r = await api("GET", `/rss/list/${USER}`);
    const arr = Array.isArray(r.body) ? r.body : [];
    return arr.map((x) => x.title);
};

const feeds = async () => {
    const r = await api("GET", `/feeds/${USER}`);
    const arr = Array.isArray(r.body) ? r.body : (r.body && r.body.feeds) || [];
    return arr;
};

const findFeed = async (name) => (await feeds()).find((f) => f.name === name) || null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
    const out = { case: "S5-11", startedAt: new Date().toISOString() };
    const dump = () => fs.writeFileSync(path.join(FIXDIR, "out", "s5-11-cleaning.json"), JSON.stringify(out, null, 1), "utf8");

    try {
        // 0. базовые настройки
        const cfg = await api("GET", "/app-config/get");
        out.appConfig = cfg.body.appConfigPayload;
        const daysRead = out.appConfig.daysForSetRead;
        const daysClean = out.appConfig.daysForCleanRssItems;
        out.baselineUnread = (await api("GET", `/rss/unread-count/${USER}`)).body;

        // 1. фикстуры с известным возрастом
        const ageItems = [
            { g: "S511_AGE_10D", t: "S511 AGE 10D", p: ago(10 * D) },
            { g: "S511_AGE_3_5D", t: "S511 AGE 3.5D", p: ago(3.5 * D) },
            { g: "S511_AGE_FRESH", t: "S511 AGE FRESH", p: ago(2 * 60_000) },
        ];
        const minItems = [
            { g: "S511_MIN_90M", t: "S511 MIN 90M", p: ago(90 * 60_000) },
            { g: "S511_MIN_FRESH", t: "S511 MIN FRESH", p: ago(2 * 60_000) },
        ];
        writeFixture("feed-clean-age.xml", feedXml("E2E S5-11 age", ageItems));
        writeFixture("feed-clean-min.xml", feedXml("E2E S5-11 min", minItems));

        // 2. создаём ленты (import перезапускает планировщик → nextRunAt сразу виден)
        const imp = await api("POST", `/feeds/import/${USER}`, {
            version: 1,
            feeds: [
                { name: "E2E S5-11 age", url: "http://localhost:8081/feed-clean-age.xml", refreshCronExpression: "", refreshMinutes: 59 },
                { name: "E2E S5-11 min", url: "http://localhost:8081/feed-clean-min.xml", refreshCronExpression: "", refreshMinutes: 59, cleanMinutes: 60 },
            ],
        });
        out.import = imp.body;

        const feedAge = await findFeed("E2E S5-11 age");
        const feedMin = await findFeed("E2E S5-11 min");
        out.feeds = {
            age: feedAge && { uuid: feedAge.uuid, refreshMinutes: feedAge.refreshMinutes, cleanMinutes: feedAge.cleanMinutes, nextRunAt: feedAge.nextRunAt },
            min: feedMin && { uuid: feedMin.uuid, refreshMinutes: feedMin.refreshMinutes, cleanMinutes: feedMin.cleanMinutes, nextRunAt: feedMin.nextRunAt },
        };
        if (!feedAge || !feedMin) throw new Error("feed not created");

        // 3. наполнение
        out.refresh0 = {
            age: (await api("POST", `/rss/refresh/${USER}/${feedAge.uuid}`)).body,
            min: (await api("POST", `/rss/refresh/${USER}/${feedMin.uuid}`)).body,
        };
        out.titles0 = await listTitles();
        out.present0 = {
            age10d: out.titles0.includes("S511 AGE 10D"),
            age35d: out.titles0.includes("S511 AGE 3.5D"),
            ageFresh: out.titles0.includes("S511 AGE FRESH"),
            min90m: out.titles0.includes("S511 MIN 90M"),
            minFresh: out.titles0.includes("S511 MIN FRESH"),
        };
        dump();

        // 4. ждём джобу
        const t0 = Date.now();
        const watch = ["S511 AGE 10D", "S511 AGE 3.5D", "S511 MIN 90M"];
        out.polls = [];
        let detected = null;
        while (Date.now() - t0 < MAX_WAIT_MS) {
            await sleep(POLL_MS);
            const titles = await listTitles();
            const gone = watch.filter((t) => !titles.includes(t));
            const still = watch.filter((t) => titles.includes(t));
            out.polls.push({ at: new Date().toISOString(), sec: Math.round((Date.now() - t0) / 1000), gone, still });
            if (gone.length) { detected = { gone, still, titles }; break; }
            dump();
        }
        out.waitSec = Math.round((Date.now() - t0) / 1000);
        out.detected = detected ? { gone: detected.gone, still: detected.still } : null;
        dump();

        if (!detected) {
            out.verdict = "TIMEOUT — джоба за 20 минут не наблюдалась";
        } else {
            // 5. сразу после джобы: повторный refresh различает «удалено» и «READ»
            const titlesAfter = detected.titles;
            out.afterJob = {
                age10d: !titlesAfter.includes("S511 AGE 10D"),
                age35d: !titlesAfter.includes("S511 AGE 3.5D"),
                ageFresh: titlesAfter.includes("S511 AGE FRESH"),
                min90m: !titlesAfter.includes("S511 MIN 90M"),
                minFresh: titlesAfter.includes("S511 MIN FRESH"),
            };
            const reAge = await api("POST", `/rss/refresh/${USER}/${feedAge.uuid}`);
            const reMin = await api("POST", `/rss/refresh/${USER}/${feedMin.uuid}`);
            out.reRefresh = { age: reAge.body, min: reMin.body };
            const titlesRe = await listTitles();
            out.afterReRefresh = {
                age10dBack: titlesRe.includes("S511 AGE 10D"),
                age35dBack: titlesRe.includes("S511 AGE 3.5D"),
                min90mBack: titlesRe.includes("S511 MIN 90M"),
            };
            out.unreadAfter = await api("GET", `/rss/unread-count/${USER}`);
        }

        // 6. убираем свои ленты из конфига (save перезапускает планировщик)
        const cfgNow = await api("GET", `/user-config/find/${USER}`);
        const payload = cfgNow.body.userConfigPayload;
        for (const g of payload.groups) {
            g.rssConfigs = (g.rssConfigs || []).filter((r) => !/^E2E S5-11 /.test(r.name || ""));
        }
        const saved = await api("POST", "/user-config/save", { id: cfgNow.body.id, userConfigPayload: payload });
        out.cleanupFeeds = saved.status;
        out.feedsAfterCleanup = (await feeds()).map((f) => f.name);
    } catch (e) {
        out.error = String(e && e.message || e).slice(0, 300);
    }

    out.finishedAt = new Date().toISOString();
    dump();
    console.log(JSON.stringify(out).slice(0, 1800));
})();
