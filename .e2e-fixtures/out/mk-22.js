const fs = require("fs");
const F = "test-results-29-11-2026.md";
let s = fs.readFileSync(F, "utf8");

const a = "## 20. Сводка дефектов за все прогоны (состояние на 30.11.2026, 19:20)";
const b = "## 20. Сводка дефектов за все прогоны (состояние на 30.11.2026, 19:40; включает DEF-60 из §21)";
if (!s.includes(a)) throw new Error("head not found");
s = s.replace(a, b);

const lines = s.split("\n");
const i = lines.findIndex((l) => l.startsWith("| DEF-48 |"));
if (i < 0) throw new Error("row not found");
lines[i] = "| DEF-48 | Диалоги не объявлены модальными (`aria-modal` нет, фон скрыт `aria-hidden`), после `Esc`/«Отмена» фокус уходит в `body` | P2 | S13-4, S13-5 | FAIL (уточнение по `aria-describedby` — §21.4) |";
fs.writeFileSync(F, lines.join("\n"), "utf8");
console.log("ok, DEF-48 row:", lines[i].slice(0, 60));
