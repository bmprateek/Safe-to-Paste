/*
 * Scores the usefulness ratings testers sent back.
 *
 * 1. Save each tester's copied text as a file in the ratings folder,
 *    for example ratings/ana.json, ratings/raj.json
 * 2. Run (from the safe-to-paste folder):
 *      node eval/score_usefulness.js
 */

const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "..", "ratings");
if (!fs.existsSync(dir)) { console.error("No ratings folder yet. Create it and add one .json file per tester."); process.exit(1); }

const scores = { blank: [], placeholder: [] };
const perTask = {};
let testers = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  testers++;
  for (const r of data.ratings) {
    scores[r.version].push(r.score);
    ((perTask[r.task] ||= { blank: [], placeholder: [] })[r.version]).push(r.score);
  }
}
const avg = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : "n/a");
const wins = Object.values(perTask).length;

console.log(`Testers: ${testers}`);
console.log(`Average usefulness (1 to 5, 5 = as useful as the original):`);
console.log(`  Blank [REDACTED]:          ${avg(scores.blank)}   (${scores.blank.length} ratings)`);
console.log(`  Typed placeholders (ours): ${avg(scores.placeholder)}   (${scores.placeholder.length} ratings)`);
console.log("\nPer task (blank vs placeholder):");
for (const [t, s] of Object.entries(perTask)) console.log(`  ${t.padEnd(4)} ${avg(s.blank)}  vs  ${avg(s.placeholder)}`);
console.log(`\nTasks: ${wins}`);
