/**
 * S8-6 — каскад удалений пользователя.
 *
 * H2-консоль в приложении не включена (в application.properties нет spring.h2.console.enabled),
 * поэтому таблицы напрямую не смотрим: проверяем наблюдаемые эффекты удаления + сверяем с кодом
 * UserFacadeService.deleteConfigById (rssItemRepository.deleteAllByUserId,
 * readMarkerRepository.deleteByUserId, userConfigService.deleteConfigById).
 *
 * Read-маркеры отдельным GET-эндпоинтом не отдаются (у ReadMarkerController только
 * DELETE /read-markers/{userId}), поэтому их наличие сначала доказывается поведением
 * (удалённую строку refresh не добавляет заново = маркер есть), а удаление после удаления
 * пользователя — только по коду.
 *
 * Запуск: node .e2e-fixtures/s8-6-cascade.js
 */
const { api } = require("./harness");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = "E2E S8-6 cascade";
const URL_FEED = "http://localhost:8081/feed-ok.xml?s86=1";

const refresh = async (uid, uuid, attempts = 10) => {
    let last = null;
    for (let i = 0; i < attempts; i++) {
        last = (await api("POST", `/rss/refresh/${uid}/${uuid}`)).body;
        if (!last.busy) return { attempt: i + 1, ...last };
        await sleep(2500);
    }
    return { attempt: attempts, busyStuck: true, ...last };
};

(async () => {
    const out = { case: "S8-6", startedAt: new Date().toISOString() };
    const dump = () => require("fs").writeFileSync(
        __dirname + "/out/s8-6-cascade.json", JSON.stringify(out, null, 1), "utf8");
    let uid = null;

    try {
        out.usersBefore = (await api("GET", "/user/find")).body;
        out.currentUser = (await api("GET", "/app-config/get")).body.appConfigPayload.defaultUserId;

        // 1. создаём временный профиль
        // у User сущности поле называется userName (в /user/find приходит {id, userName})
        out.create = await api("POST", "/user/create", { userName: NAME });
        const created = (await api("GET", "/user/find")).body.find((u) => u.userName === NAME);
        out.created = created || null;
        if (!created) throw new Error("user not created");
        uid = created.id;

        out.configAfterCreate = await api("GET", `/user-config/find/${uid}`);

        // 2. лента + наполнение
        out.import = (await api("POST", `/feeds/import/${uid}`, {
            version: 1,
            feeds: [{ name: "E2E S8-6 feed", url: URL_FEED, refreshCronExpression: "", refreshMinutes: 59 }],
        })).body;
        const feeds = (await api("GET", `/feeds/${uid}`)).body || [];
        out.feeds0 = feeds.map((f) => ({ name: f.name, uuid: f.uuid }));
        const uuid = feeds[0] && feeds[0].uuid;
        await sleep(6000); // планировщик грузит новую ленту немедленно после import
        out.refresh0 = await refresh(uid, uuid);
        out.items0 = ((await api("GET", `/rss/list/${uid}`)).body || []).map((x) => ({ id: x.id, title: x.title, status: x.status }));
        out.unread0 = (await api("GET", `/rss/unread-count/${uid}`)).body;

        // 3. доказываем существование read-маркера: маркер + удаление строки → refresh не добавляет
        const target = out.items0[0];
        if (target) {
            out.markRead = (await api("POST", `/rss/rss/${target.id}/mark-read`)).body.status;
            out.deleteItem = await api("DELETE", `/rss/rss/${target.id}`);
            out.refreshAfterDelete = await refresh(uid, uuid);
            out.markerHolds = !(await api("GET", `/rss/list/${uid}`)).body.some((x) => x.id === target.id || x.title === target.title);
            out.items3 = ((await api("GET", `/rss/list/${uid}`)).body || []).map((x) => x.title);
        }

        // 4. удалить текущего пользователя нельзя
        out.deleteCurrentUser = await api("DELETE", `/user-config/delete/${out.currentUser}`);
        out.currentUserStillThere = !!(await api("GET", `/user-config/find/${out.currentUser}`)).body;

        // 5. удаляем временный профиль
        out.deleteUser = await api("DELETE", `/user-config/delete/${uid}`);
        out.usersAfter = (await api("GET", "/user/find")).body.map((u) => u.id);
        out.after = {
            config: await api("GET", `/user-config/find/${uid}`),
            feeds: await api("GET", `/feeds/${uid}`),
            list: await api("GET", `/rss/list/${uid}`),
            unread: await api("GET", `/rss/unread-count/${uid}`),
            settings: await api("GET", `/user-config/${uid}/settings`),
        };
        out.gone = {
            user: !out.usersAfter.includes(uid),
            config: out.after.config.status !== 200 || !out.after.config.body || Object.keys(out.after.config.body).length === 0,
            feedsEmpty: Array.isArray(out.after.feeds.body) ? out.after.feeds.body.length === 0 : null,
            listEmpty: Array.isArray(out.after.list.body) ? out.after.list.body.length === 0 : null,
            unreadZero: out.after.unread.body && out.after.unread.body.unread === 0,
        };

        // 6. состояние текущего профиля не пострадало
        out.currentUnread = (await api("GET", `/rss/unread-count/${out.currentUser}`)).body;
        out.currentFeeds = ((await api("GET", `/feeds/${out.currentUser}`)).body || []).map((f) => f.name);
    } catch (e) {
        out.error = String((e && e.message) || e).slice(0, 300);
    } finally {
        if (uid) {
            const still = (await api("GET", "/user/find")).body.find((u) => u.userName === NAME);
            out.residual = still ? still.id : null;
            if (still) out.residualDelete = await api("DELETE", `/user-config/delete/${uid}`);
        }
        out.usersEnd = (await api("GET", "/user/find")).body.map((u) => u.id);
    }

    out.finishedAt = new Date().toISOString();
    dump();
    console.log(JSON.stringify(out).slice(0, 2200));
})();
