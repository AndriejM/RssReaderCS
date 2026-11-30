const fs = require("fs");
const doc = "test-results-29-11-2026.md";
const raw = fs.readFileSync(doc, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const parts = ["sec23a.md", "sec23b.md", "sec23c.md"].map((f) =>
    fs.readFileSync(".e2e-fixtures/out/" + f, "utf8").replace(/\r\n/g, "\n")
);
const tail = raw.replace(/[\r\n]+$/, "") + eol + eol + parts.join("").replace(/\r?\n/g, eol);
fs.writeFileSync(doc, tail, "utf8");
console.log("appended", parts.join("").length, "chars; eol", JSON.stringify(eol));
