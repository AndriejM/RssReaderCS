const fs = require("fs");
const F = "test-results-29-11-2026.md";
const L = fs.readFileSync(F, "utf8").split("\n");

// 1) строка S4-13 в §9.1
const i91 = L.findIndex((l) => l.startsWith("| S4-13 |"));
if (i91 < 0) throw new Error("S4-13 row");
L[i91] = "| S4-13 | ❌ | Переключение записей во время загрузки полного текста: если ответ по первой записи приходит позже ответа по второй, её текст **перетирает панель** — при выбранной item 12 в панели `FULLTEXT_MARKER_A` → **DEF-61** (подробности §22) |";

// 2) DEF-61 в журнал §13.5.1 — перед закрывающим ``` после DEF-60
const i60 = L.findIndex((l) => l.startsWith("DEF-60 [Browser]"));
if (i60 < 0) throw new Error("DEF-60 journal");
let fence = i60;
while (fence < L.length && L[fence] !== "```") fence++;
if (fence >= L.length) throw new Error("fence after DEF-60");
L.splice(fence, 0,
    "",
    "DEF-61 [Frontend][race] Поздний ответ «Полный текст» перетирает панель уже другой записи",
    "ID кейса: S4-13 | Приоритет: P2 | Статус: FAIL",
    "Фактически: при выбранной записи B в панели оказывается текст записи A, если её ответ пришёл",
    "            позже (задержки мока 6000/800 мс, прогон дважды — одинаково). Заголовок и ссылка",
    "            панели при этом принадлежат B. Индикатор загрузки снимается досрочно.",
    "Ожидалось: ответ неактуальной записи игнорируется либо отменяется.",
    "Источник: rss-list.page.tsx:363-381 (нет AbortController и сверки item.id с текущим выбором);",
    "            repro и правка — §22.3, §22.4");

// 3) DEF-61 в сводную таблицу §20.1
const i60t = L.findIndex((l) => l.startsWith("| DEF-60 |"));
if (i60t < 0) throw new Error("DEF-60 table row");
L.splice(i60t + 1, 0,
    "| DEF-61 | Поздний ответ «Полный текст» перетирает панель уже другой записи (нет отмены/сверки id) | P2 | S4-13 | FAIL — новый, §22.4 |");

// 4) пересчёт §20.2
const rep = (from, to) => {
    const i = L.findIndex((l) => l.trim() === from);
    if (i < 0) throw new Error("tally line not found: " + from);
    L[i] = to;
};
rep("| FAIL | 0 | 5 | 25 | 24 | 54 |", "| FAIL | 0 | 5 | 26 | 24 | 55 |");
rep("| **всего** | 1 | 5 | 26 | 26 | **58** |", "| **всего** | 1 | 5 | 27 | 26 | **59** |");

const ih = L.findIndex((l) => l.startsWith("## 20. Сводка дефектов"));
L[ih] = "## 20. Сводка дефектов за все прогоны (состояние на 30.11.2026, 19:55; включает DEF-60 из §21 и DEF-61 из §22)";

const iact = L.findIndex((l) => l.startsWith("Активных (FAIL + OPEN + кандидат)"));
if (iact < 0) throw new Error("active line");
L[iact] = L[iact].replace("Активных (FAIL + OPEN + кандидат) — 56,", "Активных (FAIL + OPEN + кандидат) — 57,");

fs.writeFileSync(F, L.join("\n"), "utf8");
console.log("ok: S4-13 row", i91 + 1, "| journal", fence + 1, "| table", i60t + 2);
