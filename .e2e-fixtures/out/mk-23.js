const fs = require("fs");
const F = "test-results-29-11-2026.md";
const L = fs.readFileSync(F, "utf8").split("\n");

// 1) восстановить строку DEF-48 в таблице §16.10 (4 колонки) — её задел предыдущий скрипт
const i16 = L.findIndex((l) => l.startsWith("| DEF-48 |") && (l.match(/\|/g) || []).length === 6 && !l.includes("| S13-4, S13-5 | P2 |"));
if (i16 < 0) throw new Error("16.10 row not found");
L[i16] = "| DEF-48 | `src/shared/ui/components/ui/dialog.tsx` + модалки | P2 | Диалоги не объявлены модальными: `aria-modal` нет, изоляция сделана массовым `inert`/`aria-hidden` (28…53 элемента); после `Esc`/«Отмена» фокус уходит в `body`, а не на открывающую кнопку; таблица горячих клавиш не отдаёт строк (`kbdRows: 0`). Уточнение 30.11 (§21.4): `aria-describedby` у диалогов фида и профиля есть, без описания остался только диалог «?» в читалке |";

// 2) строка DEF-48 в сводной таблице §20.1 (5 колонок)
const i20 = L.findIndex((l, i) => i > i16 && l.startsWith("| DEF-48 | У диалогов нет"));
if (i20 < 0) throw new Error("20.1 row not found");
L[i20] = "| DEF-48 | Диалоги не объявлены модальными (`aria-modal` нет, фон скрыт `aria-hidden`), после `Esc`/«Отмена» фокус уходит в `body` | P2 | S13-4, S13-5 | FAIL (уточнение по `aria-describedby` — §21.4) |";

fs.writeFileSync(F, L.join("\n"), "utf8");
console.log("fixed lines", i16 + 1, i20 + 1);
