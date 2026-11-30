const fs = require("fs");
const doc = "test-results-29-11-2026.md";
const raw = fs.readFileSync(doc, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const parts = process.argv.slice(2).map((f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
const body = parts.join("").replace(/\r?\n/g, eol);
fs.writeFileSync(doc, raw.replace(/[\r\n]+$/, "") + eol + eol + body, "utf8");
console.log("appended", body.length, "chars from", process.argv.slice(2).join(", "));
