/**
 * DEF-79: POST /app-config/save с «висячим» defaultUserId (профиль удалён).
 *
 * Замер «до» (HEAD): save принимает несуществующего пользователя (200) и сохраняет
 * defaultUserId=999999 — состояние, которое UI пережил только благодаря DEF-70, а бэкенд
 * при следующем рестарте роняет (DynamicScheduler.init → startSchedulersForCurrentUser →
 * getCurrentUserConfig=null → NPE). «После» (правка): save отвергает 404, конфиг не меняется.
 *
 * Гонка, которую воспроизводит запрос: профиль удалён между открытием диалога конфигурации
 * приложения и submit (наблюдение §71, handoff-05-12). Замер — только API, без браузера.
 *
 * Правило 7 §14.7: снимок app-config до и возврат в finally.
 */
const fs = require("fs");
const path = require("path");
const { api } = require("./harness");

const OUT = path.join(__dirname, "out");
const DANGLING = 999999; // заведомо несуществующий профиль (тот же id, что в S11-7/DEF-70)

async function main() {
    const result = { steps: [] };
    const note = (step, data) => result.steps.push({ step, ...data });

    // 1. Снимок конфигурации приложения.
    const before = await api("GET", "/app-config/get");
    note("snapshot", { status: before.status, config: before.body });
    if (before.status !== 200 || !before.body || !before.body.appConfigPayload) {
        result.error = "cannot snapshot app-config";
        return finish(result);
    }
    const original = before.body;
    const originalDefaultUserId = original.appConfigPayload.defaultUserId;

    try {
        // 2. Мутация: тот же конфиг, но defaultUserId на несуществующий профиль.
        const dangling = JSON.parse(JSON.stringify(original));
        dangling.appConfigPayload.defaultUserId = DANGLING;
        const save = await api("POST", "/app-config/save", dangling);
        note("saveDangling", { status: save.status, body: save.body });

        // 3. Наблюдение: что эндпоинт сохранил (правило 6 §14.7 — по наблюдаемым данным API).
        const after = await api("GET", "/app-config/get");
        note("configAfterSave", {
            status: after.status,
            defaultUserId: after.body && after.body.appConfigPayload
                ? after.body.appConfigPayload.defaultUserId : null,
        });
        result.danglingPersisted = !!(after.body && after.body.appConfigPayload
            && after.body.appConfigPayload.defaultUserId === DANGLING);
    } finally {
        // 4. Возврат снимка (правило 7 §14.7).
        const restore = await api("POST", "/app-config/save", original);
        const check = await api("GET", "/app-config/get");
        note("restore", {
            status: restore.status,
            defaultUserId: check.body && check.body.appConfigPayload
                ? check.body.appConfigPayload.defaultUserId : null,
        });
        result.restored = !!(check.body && check.body.appConfigPayload
            && check.body.appConfigPayload.defaultUserId === originalDefaultUserId);
    }

    return finish(result);
}

function finish(result) {
    result.finishedAt = new Date().toISOString();
    if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, "def79-appconfig-save.json"), JSON.stringify(result, null, 1));
    console.log(JSON.stringify(result, null, 1));
    return result;
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});