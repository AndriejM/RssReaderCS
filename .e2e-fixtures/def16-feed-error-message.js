/**
 * DEF-16 (P2) — текст ошибки загрузки фида не приходит с бэкенда → UI показывает заглушку.
 *
 * Сценарий S5-4: фид с недоступным адресом. Ожидалось «в DTO и в UI конкретная причина»,
 * фактически POST /rss/refresh → `{ok:false, error:null}`, в GET /feeds → `lastErrorCode`
 * заполнен, а `lastErrorMessage=null`, поэтому и тост, и тултип бейджа показывают заглушку.
 *
 * Харнес заводит ДВА временных фида (открытый порт отказывает + не существующий хост —
 * разные причины, и после правки они должны различаться), снимает:
 *   A — DTO refresh и поля здоровья фида напрямую из бэкенда;
 *   B — что реально видит пользователь: текст тоста и тултип бейджа статуса на /settings.
 * В конце всегда возвращает профиль целиком (POST /user-config/save принимает ОДИН объект).
 *
 * Запуск: node .e2e-fixtures/def16-feed-error-message.js   (стенд: бэкенд :8080, Vite :5173)
 */
const { run, installPatch, api, APP } = require("./harness");

const USER_ID = 1;
const MARK = "HARNESS DEF-16";
const CASES = [
  { key: "refused", name: `${MARK} refused`, url: "http://127.0.0.1:9/feed.xml" },
  { key: "dns", name: `${MARK} dns`, url: "http://def16-no-such-host.invalid/feed.xml" },
];

const uuid = () => "hdef16-" + Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6);

run("def16-feed-error-message", async ({ page, keep }) => {
  const out = { cases: [] };
  keep(out);
  await page.addInitScript(installPatch);

  const before = await api("GET", `/user-config/find/${USER_ID}`);
  if (before.status !== 200) {
    return { fatal: "config snapshot failed", before };
  }
  // Снимок не трогаем: в finally возвращаем именно его, а мутируем копию
  // (иначе «уборка» сохранила бы обратно уже временные фиды).
  const original = before.body;
  const mutated = JSON.parse(JSON.stringify(original));
  const group = mutated.userConfigPayload.groups[0];
  const feedsBefore = group.rssConfigs.length;

  try {
    // --- заводим временные фиды тем же путём, что и UI (цельный профиль → /user-config/save)
    const ids = {};
    for (const c of CASES) {
      ids[c.key] = uuid();
      group.rssConfigs.push({
        uuid: ids[c.key],
        name: c.name,
        url: c.url,
        refreshCronExpression: "",
        refreshMinutes: null,
        cleanMinutes: null,
        icon: null,
      });
    }
    const saved = await api("POST", "/user-config/save", mutated);
    out.saveStatus = saved.status;

    // --- A: что отдаёт бэкенд
    for (const c of CASES) {
      const refresh = await api("POST", `/rss/refresh/${USER_ID}/${ids[c.key]}`);
      const feeds = await api("GET", `/feeds/${USER_ID}`);
      const feed = Array.isArray(feeds.body)
        ? feeds.body.find((f) => f.uuid === ids[c.key])
        : null;
      out.cases.push({
        key: c.key,
        url: c.url,
        refresh: {
          status: refresh.status,
          ok: refresh.body && refresh.body.ok,
          busy: refresh.body && refresh.body.busy,
          error: refresh.body ? refresh.body.error : null,
        },
        feed: feed
          ? {
              lastErrorCode: feed.lastErrorCode,
              lastErrorMessage: feed.lastErrorMessage,
              lastErrorAt: !!feed.lastErrorAt,
              fetchFailureCount: feed.fetchFailureCount,
            }
          : { missing: true },
      });
    }

    // --- B: что видит пользователь (тост + тултип бейджа), на свежей загрузке /settings
    await page.goto(`${APP}/settings`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-slot='accordion-trigger']", { timeout: 15000 });

    for (const c of CASES) {
      const row = page.locator("tr", { hasText: c.name }).first();
      await row.waitFor({ timeout: 10000 });
      const cells = row.locator("td");

      // Badge внутри TooltipTrigger asChild: Radix-Slot перекрывает data-slot,
      // поэтому бейдж ищем по слоту триггера, а не по «badge».
      const badge = cells.nth(3).locator("[data-slot='tooltip-trigger']").first();
      const badgeText = (await badge.textContent()) || "";

      await badge.hover();
      let tooltip = "";
      try {
        const tip = page.locator("[role='tooltip']").last();
        await tip.waitFor({ timeout: 3000 });
        tooltip = (await tip.textContent()) || "";
      } catch {
        tooltip = "<нет тултипа>";
      }
      await page.mouse.move(0, 0);

      await row.locator("button[aria-label='Загрузить сейчас']").first().click();
      let toastText = "";
      try {
        // Тосты sonner складываются стопкой и предыдущий ещё висит — ждём именно свой.
        const t = page.locator("[data-sonner-toast]", { hasText: c.name }).last();
        await t.waitFor({ timeout: 25000 });
        toastText = (await t.textContent()) || "";
      } catch {
        toastText = "<тост не появился>";
      }
      await page.waitForTimeout(400);

      const entry = out.cases.find((x) => x.key === c.key);
      entry.ui = { badgeText, tooltip, toastText };
    }

    out.diag = await page.evaluate(() => ({
      url: location.pathname,
      dom: document.getElementsByTagName("*").length,
      uncaughtShown: window.__h ? window.__h.uncaughtShown : -1,
    }));
  } finally {
    // --- уборка: профиль целиком обратно, временных фидов остаться не должно
    await api("POST", "/user-config/save", original);
    const after = await api("GET", `/feeds/${USER_ID}`);
    out.cleanup = {
      feedsBefore,
      feedsAfter: Array.isArray(after.body) ? after.body.length : -1,
      leftovers: Array.isArray(after.body)
        ? after.body.filter((f) => (f.name || "").startsWith(MARK)).length
        : -1,
    };
  }

  return out;
});
