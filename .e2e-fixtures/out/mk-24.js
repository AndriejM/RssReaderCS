const fs = require("fs");
const F = "test-results-29-11-2026.md";
const L = fs.readFileSync(F, "utf8").split("\n");
const start = L.findIndex((l) => l.startsWith("## 9.1"));
const end = L.findIndex((l) => l.startsWith("## 9.2"));
let fixed = 0;
for (let i = start; i < end; i++) {
    const l = L[i];
    if (!/^\s*\|/.test(l)) continue;
    if ((l.match(/\|/g) || []).length <= 4) continue;
    // экранируем pipe, который стоит внутри `...` (code span) — GFM иначе режет строку
    let out = "", inCode = false;
    for (let k = 0; k < l.length; k++) {
        const ch = l[k];
        if (ch === "`") inCode = !inCode;
        if (ch === "|" && inCode && l[k - 1] !== "\\") { out += "\\|"; fixed++; continue; }
        out += ch;
    }
    if (out !== l) { L[i] = out; console.log("fixed line", i + 1); }
}
fs.writeFileSync(F, L.join("\n"), "utf8");
console.log("escaped pipes:", fixed);
