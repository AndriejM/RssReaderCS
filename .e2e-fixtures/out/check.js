const fs = require("fs");
const L = fs.readFileSync("test-results-29-11-2026.md", "utf8").split("\n");
const bad = [];
// табличные строки: все в одном блоке должны иметь одинаковое число колонок
let block = [];
const flush = (start) => {
    const cols = block.map((r) => (r.match(/\|/g) || []).length);
    if (new Set(cols).size > 1) bad.push("row-count mismatch at line " + start + ": " + JSON.stringify(cols));
    block = [];
};
L.forEach((l, i) => {
    if (/^\s*\|/.test(l)) { if (!block.length) block.start = i + 1; block.push(l); }
    else if (block.length) { flush(block.start); }
});
if (block.length) flush(block.start);

const ids = [...new Set(L.filter((l) => /^\| DEF-\d+ \|/.test(l)).map((l) => l.match(/DEF-(\d+)/)[1]))].map(Number).sort((a, b) => a - b);
console.log("lines", L.length);
console.log("§20 table ids:", ids.length, ids.join(","));
console.log("headings:", L.filter((l) => /^#{2,3} (1[89]|2[01])/.test(l)).length);
console.log("issues:", bad.length ? bad.join(" ;; ") : "none");
console.log("fences balanced:", (L.filter((l) => /^```/.test(l)).length % 2) === 0);
