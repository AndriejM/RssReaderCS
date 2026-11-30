const fs = require("fs");
const L = fs.readFileSync("test-results-29-11-2026.md", "utf8").split("\n");
const s = L.findIndex((l) => l.startsWith("## 9.1"));
const e = L.findIndex((l) => l.startsWith("## 9.2"));
let bad = 0;
for (let i = s; i < e; i++) {
    const l = L[i];
    if (!/^\s*\|/.test(l)) continue;
    const bare = (l.match(/(?<!\\)\|/g) || []).length;
    if (bare !== 4) { bad++; console.log((i + 1) + " bare=" + bare + " :: " + l.slice(0, 70)); }
}
console.log("bad rows in 9.1:", bad);
