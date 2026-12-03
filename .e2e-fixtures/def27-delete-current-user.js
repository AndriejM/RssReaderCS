/**
 * DEF-27 (P2) — удаление ТЕКУЩЕГО профиля отдавало HTTP 500 с текстом Java-исключения.
 *
 * Кейс S8-5: `DELETE /user-config/delete/{текущий}` → 500, а тело — стандартный error body
 * Spring: `trace` с полным стектрейсом и именем пакета `pl.andriejsoft.rssreader.*`.
 * Ожидалось: 4xx (business-rule violation) с понятным сообщением и без внутренностей.
 *
 * Замеры (все — прямые вызовы бэкенда из вкладки приложения, CORS открыт на `*`):
 *   A   — DELETE текущего профиля: статус, размер тела, есть ли `trace`/имя пакета, message;
 *   B   — контроль: временный профиль создаётся и удаляется (200 «Deleted Successfully»,
 *         в GET /user/find его больше нет) — правка не должна сломать нормальный каскад;
 *   C   — GET /app-config/set-current-user/{несуществующий}: то же семейство отказов
 *         (было 500 + стектрейс) → обязано стать 404;
 *   D/E — контроль регрессии: 404 от Spring (нет такого профиля / нет такого маршрута)
 *         обязан остаться 404, а не превратиться в 500 от нового обработчика.
 * Уборка: временный профиль удаляется в finally, профиль и defaultUserId сверяются с baseline.
 *
 * Запуск: node .e2e-fixtures/def27-delete-current-user.js  (стенд: бэкенд :8080, Vite :5173)
 */
const { run, installPatch, api, APP } = require("./harness");

const MARK = "HARNESS DEF-27";
const GONE = 999999;

/** Вызов бэкенда из вкладки: тот же путь, что проходит через axios в приложении. */
const fetchIn = (page, method, path) =>
  page.evaluate(async ({ method, path }) => {
    const res = await fetch("http://localhost:8080" + path, { method });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return {
      status: res.status,
      bytes: text.length,
      // Сигнатуры утечки из DEF-27: стектрейс и имя внутреннего пакета в ответе клиенту.
      hasTrace: /"trace"/.test(text) || /\n\tat /.test(text),
      hasPackage: /pl\.andriejsoft/.test(text),
      message: json && json.message !== undefined ? json.message : null,
      error: json && json.error !== undefined ? json.error : null,
      body: text.length > 120 ? text.slice(0, 120) : text,
    };
  }, { method, path });

run("def27-delete-current-user", async ({ page, snap }) => {
  const out = { cases: {} };

  const appConfig = await api("GET", "/app-config/get");
  const currentId = appConfig.body?.appConfigPayload?.defaultUserId;
  const usersBefore = (await api("GET", "/user/find")).body?.length ?? -1;
  out.baseline = { currentId, usersBefore };

  await page.addInitScript(installPatch);
  await page.goto(APP + "/settings", { waitUntil: "networkidle" });

  // A — отказ удалить текущий профиль.
  out.cases.A_delete_current = await fetchIn(page, "DELETE", `/user-config/delete/${currentId}`);

  // B — контроль: чужой профиль удаляется как раньше.
  const created = await api("POST", "/user-config/save", {
    userName: MARK,
    userConfigPayload: { defaultCronExpression: "0 0 3 * * ?", groups: [{ name: "DEFAULT" }] },
  });
  const list = (await api("GET", "/user/find")).body || [];
  const temp = list.find((u) => u.userName === MARK);
  out.cases.B_created = { status: created.status, tempId: temp?.id ?? null };
  if (temp?.id) {
    out.cases.B_delete_other = await fetchIn(page, "DELETE", `/user-config/delete/${temp.id}`);
  }

  // C — то же семейство отказов: выбор несуществующего профиля.
  out.cases.C_set_current_unknown = await fetchIn(page, "GET", `/app-config/set-current-user/${GONE}`);

  // D/E — контроль: штатные 404 Spring не должны уехать в 500.
  out.cases.D_unknown_profile = await fetchIn(page, "GET", `/user-config/find/${GONE}`);
  out.cases.E_unknown_route = await fetchIn(page, "GET", `/no-such-endpoint`);

  const usersAfter = (await api("GET", "/user/find")).body || [];
  out.cleanup = {
    tempLeft: usersAfter.filter((u) => u.userName === MARK).length,
    usersRestored: usersAfter.length === usersBefore,
    currentIdUnchanged:
      (await api("GET", "/app-config/get")).body?.appConfigPayload?.defaultUserId === currentId,
  };

  out.diag = await snap("end");
  return out;
});
