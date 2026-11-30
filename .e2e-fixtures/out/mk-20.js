const fs = require("fs");
const rows = fs.readFileSync(".e2e-fixtures/out/def-rows.md", "utf8").split("\n").filter(Boolean);

const extra = [
  "| DEF-46 | Переименование фида не отражается на уже загруженных записях (кандидат) | P3 | §13.5 | кандидат: требует подтверждения ожидаемого поведения, по сути дубль DEF-30 |",
  "| DEF-47 | Unhandled rejection при недоступном `/rss/list` (промис auto-load'а leo-query) | P3 | S11-2, S15-6 | OPEN — подтверждён 30.11 повторно (§19.6: ровно 1 событие, UI не роняет) |",
  "| DEF-48 | У диалогов нет `aria-modal`/`aria-describedby`, после `Esc` фокус уходит в `body` | P2 | S13-4, S13-5 | FAIL |",
  "| DEF-49 | У контейнера sonner-тостов нет `role=«status»`/`role=«alert»` | P3 | S13-6 | FAIL |",
  "| DEF-50 | Разделители панелей: `separator` без `tabindex` и `aria-value*`, оба с одним именем | P2 | S13-2 | FAIL (клавиатурная часть пересекается с DEF-6) |",
  "| DEF-51 | Нет landmarks (`banner`/`nav`) и ни одного заголовка `h1…h3` | P2 | S13-2 | FAIL |",
  "| DEF-52 | Безымянные контролы: кнопки шапки, поиск, импорт, чекбокс и иконка-кнопка, 4 комббокса | P2 | S13-2, S13-5 | FAIL |",
  "| DEF-53 | 46…118 Tab-остановок на список, панель контента недостижима, нет стрелочной навигации | P3 | S13-1, S13-2 | FAIL |",
  "| DEF-54 | Подписи кнопок-переключателей макета не переводятся (ключи в словарях есть) | P2 | S13-8 | FAIL |",
  "| DEF-55 | Язык, выбранный в UI, теряется при перезагрузке (конфиг с бэкенда перезаписывает) | P2 | S13-8, S14-1 | FAIL (подтверждён 30.11, §18.1) |",
  "| DEF-56 | Контраст палитры Tailwind v4: `--border` 1,26:1, meta выбранной строки 4,01…4,35:1 | P2 | S13-9 | FAIL |",
  "| DEF-57 | `vite-ui-theme` не валидируется: мусор попадает в `<html class>` | P3 | S14-4 | FAIL — новый, §18.7 |",
  "| DEF-58 | Пустой ответ 200 от `/rss/rss/{id}` ломает панель контента (`<a href={функция}>`) | P2 | S15-2 | FAIL — новый, §19.7 |",
  "| DEF-59 | В экране ошибки показывается сырое сообщение axios вместо локализованного текста | P3 | S15-6 | FAIL — новый, §19.7 |",
  "| DEF-60 | Панель контента не объявляется при смене записи: нет `aria-live` и `aria-activedescendant` | P3 | S13-4 | FAIL — новый, §21.5 |",
];

const all = rows.concat(extra);
const id = (r) => +r.match(/DEF-(\d+)/)[1];
all.sort((a, b) => id(a) - id(b));

const prio = (r) => (r.match(/\| (P\d)/) || [])[1] || "?";
const stat = (r) => (/\bFIXED\b/.test(r) ? "FIXED" : /OPEN/.test(r) ? "OPEN" : /кандидат/.test(r) ? "кандидат" : "FAIL");
const cnt = (p, s) => all.filter((r) => prio(r) === p && (!s || stat(r) === s)).length;

const tally = ["FIXED", "OPEN", "FAIL", "кандидат"]
  .map((s) => "| " + s + " | " + cnt("P0", s) + " | " + cnt("P1", s) + " | " + cnt("P2", s) + " | " + cnt("P3", s) + " | " + all.filter((r) => stat(r) === s).length + " |")
  .join("\n");

let out = fs.readFileSync(".e2e-fixtures/out/append-20-head.md", "utf8");
out = out
  .replace("{{TABLE}}", all.join("\n"))
  .replace("{{TALLY}}", tally)
  .replace("{{P0}}", String(all.filter((r) => prio(r).startsWith("P0")).length))
  .replace("{{P1}}", String(cnt("P1")))
  .replace("{{P2}}", String(cnt("P2")))
  .replace("{{P3}}", String(cnt("P3")))
  .replace("{{TOTAL}}", String(all.length))
  .replace("{{ACTIVE}}", String(all.filter((r) => stat(r) !== "FIXED").length));

fs.writeFileSync(".e2e-fixtures/out/append-20.md", out, "utf8");
console.log("rows", all.length, "active", all.filter((r) => stat(r) !== "FIXED").length);
