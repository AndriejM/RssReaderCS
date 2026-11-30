const fs = require("fs");
const F = "test-results-29-11-2026.md";
let L = fs.readFileSync(F, "utf8").split("\n");

// 1) DEF-60 в журнал §13.5.1 — сразу после блока DEF-59
const def60 = `
\`\`\`
DEF-60 [Browser][a11y] Панель контента не объявляется при смене записи
ID кейса: S13-4 | Приоритет: P3 | Статус: FAIL
Фактически: у панели контента нет aria-live, у role="listbox" нет aria-activedescendant —
            содержимое записи меняется молча; объявляется только счётчик «N показано / M непрочитано».
Источник: rss-list.page.tsx; подробности и repro — §21.5
\`\`\`
`;
const i59 = L.findIndex((l) => l.includes("DEF-59 [Browser][UX]"));
if (i59 < 0) throw new Error("DEF-59 block not found");
let end = i59;
while (end < L.length && L[end].trim() !== "```") end++;
L.splice(end + 1, 0, ...def60.split("\n"));

// 2) уточнение DEF-48 в журнале
const i48 = L.findIndex((l) => l.startsWith("DEF-48 [Browser][a11y]"));
if (i48 < 0) throw new Error("DEF-48 not found");
L[i48 + 3] =
  "Фактически: aria-modal отсутствует (изоляция фона массовым aria-hidden — 28…52 элемента), после";
L.splice(i48 + 4, 0,
  "            Esc и «Отмена» фокус уходит в body. Уточнение 30.11 (§21.4): aria-describedby у");
L.splice(i48 + 5, 0,
  "            диалогов фида и профиля есть; без описания остался только диалог «?» в читалке.");

// 3) заменить §20 целиком на перегенерированный
const s20 = L.findIndex((l) => l.startsWith("## 20. Сводка дефектов"));
if (s20 < 0) throw new Error("§20 not found");
let s21 = L.length;
for (let i = s20 + 1; i < L.length; i++) if (/^## \d+\./.test(L[i])) { s21 = i; break; }
const fresh = fs.readFileSync(".e2e-fixtures/out/append-20.md", "utf8").split("\n");
L.splice(s20, s21 - s20, ...fresh);

fs.writeFileSync(F, L.join("\n"), "utf8");
console.log("lines", L.length);
