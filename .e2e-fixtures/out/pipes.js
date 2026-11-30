const fs = require("fs");
const F = "test-results-29-11-2026.md";
const L = fs.readFileSync(F, "utf8").split("\n");
L.forEach((l, i) => {
    if (!/^\s*\|/.test(l)) return;
    const n = (l.match(/\|/g) || []).length;
    if (n <= 5) return;
    // показываем только строки, где лишние pipe НЕ экранированы
    const bare = l.replace(/\\\|/g, "").match(/\|/g);
    if (!bare || bare.length <= 5) return;
    const pos = [...l.matchAll(/\|/g)].map((m) => m.index);
    console.log((i + 1) + " pipes=" + n + " :: " + pos.map((p) => JSON.stringify(l.slice(Math.max(0, p - 22), p + 22))).join(" ~ "));
});
