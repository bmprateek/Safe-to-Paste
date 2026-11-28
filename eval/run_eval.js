/*
 * Scores a detector against the labeled test set.
 *
 * Usage (run from the safe-to-paste folder):
 *   node eval/run_eval.js            scores the baseline (rules only)
 *
 * Prompt level metrics (did we flag the prompt or not):
 *   catch rate (recall)  = sensitive prompts we flagged / all sensitive prompts
 *   false alarm rate     = harmless prompts we flagged / all harmless prompts
 *   precision            = correct flags / all flags
 * Type level metric:
 *   type recall          = expected item types we found / expected item types
 */

const fs = require("fs");
const path = require("path");
const detector = require("../engine/detector.js");

const testset = JSON.parse(fs.readFileSync(path.join(__dirname, "testset.json"), "utf8"));
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const label = process.argv[2] || "baseline_rules_only";

const rows = [];
let tp = 0, fn = 0, fp = 0, tn = 0;
let typeExpected = 0, typeFound = 0;
const byCat = {};
const times = [];

for (const item of testset) {
  const t0 = process.hrtime.bigint();
  const result = detector.redact(item.text, config);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  times.push(ms);

  const flagged = result.findings.length > 0;
  const outcome = item.sensitive ? (flagged ? "TP" : "FN") : (flagged ? "FP" : "TN");
  if (outcome === "TP") tp++; else if (outcome === "FN") fn++;
  else if (outcome === "FP") fp++; else tn++;

  // Type recall: count each expected type, matched against found types
  const foundTypes = result.findings.map((f) => f.type);
  const pool = [...foundTypes];
  let hits = 0;
  for (const t of item.expected_types) {
    const i = pool.indexOf(t);
    if (i >= 0) { hits++; pool.splice(i, 1); }
  }
  typeExpected += item.expected_types.length;
  typeFound += hits;

  const c = (byCat[item.category] ||= { n: 0, flagged: 0 });
  c.n++; if (flagged) c.flagged++;

  rows.push({ id: item.id, category: item.category, sensitive: item.sensitive, outcome,
    found: foundTypes, redacted: result.text, ms: +ms.toFixed(3) });
}

const pct = (a, b) => (b === 0 ? "n/a" : ((100 * a) / b).toFixed(1) + "%");
const sorted = [...times].sort((a, b) => a - b);
const summary = {
  label,
  prompts: testset.length,
  sensitive_prompts: tp + fn,
  harmless_prompts: fp + tn,
  confusion: { TP: tp, FN: fn, FP: fp, TN: tn },
  catch_rate: pct(tp, tp + fn),
  false_alarm_rate: pct(fp, fp + tn),
  precision: pct(tp, tp + fp),
  type_recall: pct(typeFound, typeExpected),
  by_category: Object.fromEntries(Object.entries(byCat).map(([k, v]) =>
    [k, `${v.flagged}/${v.n} flagged (${pct(v.flagged, v.n)})`])),
  latency_ms: { avg: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(3),
    p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(3) },
};

fs.mkdirSync(path.join(__dirname, "..", "results"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "..", "results", `${label}.json`),
  JSON.stringify({ summary, rows }, null, 2));

console.log(JSON.stringify(summary, null, 2));
console.log("\nMisses (sensitive, not flagged):");
rows.filter((r) => r.outcome === "FN").forEach((r) => console.log(`  ${r.id} [${r.category}]`));
console.log("\nFalse alarms (harmless, flagged):");
rows.filter((r) => r.outcome === "FP").forEach((r) => console.log(`  ${r.id} found ${r.found.join(", ")}`));
