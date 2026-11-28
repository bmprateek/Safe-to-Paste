/*
 * Compares four versions on a labeled test set:
 *   Rules only | LLM only | Rules + LLM (hybrid) | Hybrid + veto
 *
 * Usage (from the safe-to-paste folder, with Ollama running):
 *   node eval/run_compare.js                       defaults: v2 prompt, main test set
 *   node eval/run_compare.js --prompt=v1           the original prompt
 *   node eval/run_compare.js --set=holdout         the unseen holdout set
 *   node eval/run_compare.js --model=llama3.2:1b --threshold=0.6
 *   node eval/run_compare.js --preredact           speed fix: hard secrets hidden from the LLM
 *
 * The LLM is called once per prompt; those answers are reused for every
 * LLM based version, so the comparison is fair.
 */

const fs = require("fs");
const path = require("path");
const detector = require("../engine/detector.js");
const { checkWithLLM, hybridDecision } = require("../engine/llm.js");
const { buildLlmInput } = require("../engine/pipeline.js");

// ---- read --name=value arguments ----
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, "").split("=");
  return [k, v ?? "true"];
}));
const model = args.model || "llama3.2:3b";
const promptVersion = args.prompt || "v2";
const setName = args.set || "main";
const threshold = parseFloat(args.threshold || "0.5");
const preRedact = args.preredact === "true"; // speed fix: hide hard secrets from the LLM

const setFile = setName === "holdout" ? "holdout.json" : "testset.json";
const testset = JSON.parse(fs.readFileSync(path.join(__dirname, setFile), "utf8"));
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));

function score(rows, key) {
  let tp = 0, fn = 0, fp = 0, tn = 0;
  const byCat = {};
  for (const r of rows) {
    const flagged = r[key];
    if (r.sensitive) flagged ? tp++ : fn++; else flagged ? fp++ : tn++;
    const c = (byCat[r.category] ||= { n: 0, f: 0 });
    c.n++; if (flagged) c.f++;
  }
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + "%" : "n/a");
  return {
    catch_rate: pct(tp, tp + fn), false_alarm_rate: pct(fp, fp + tn),
    precision: pct(tp, tp + fp), TP: tp, FN: fn, FP: fp, TN: tn,
    by_category: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, `${v.f}/${v.n}`])),
  };
}

(async () => {
  const probe = await checkWithLLM("hello", { model, keywords: config.keywords, promptVersion });
  if (probe.error) {
    console.error(`Cannot reach Ollama: ${probe.error}`);
    console.error("Make sure Ollama is running (llama icon in the system tray) and the model is pulled:");
    console.error(`  ollama pull ${model}`);
    process.exit(1);
  }

  console.log(`Model: ${model}   Prompt: ${promptVersion}   Set: ${setName}   ` +
    `Threshold: ${threshold}   Pre-redact: ${preRedact}   Prompts: ${testset.length}\n`);
  const rows = [];
  for (const [i, item] of testset.entries()) {
    const rules = detector.scan(item.text, config);
    const llmInput = preRedact ? buildLlmInput(item.text, rules) : item.text;
    const llm = await checkWithLLM(llmInput, { model, keywords: config.keywords, promptVersion });
    const hyb = hybridDecision(rules, llm, threshold);
    const veto = hybridDecision(rules, llm, threshold, { veto: true });

    rows.push({
      id: item.id, category: item.category, sensitive: item.sensitive,
      rules_flag: rules.length > 0, llm_flag: hyb.llmFlag,
      hybrid_flag: hyb.flagged, veto_flag: veto.flagged, vetoed: veto.vetoed,
      rule_types: rules.map((f) => f.type),
      llm: { sensitive: llm.sensitive, confidence: llm.confidence, category: llm.category,
        reason: llm.reason, spans: llm.spans.map((s) => s.value), error: llm.error },
      llm_ms: llm.ms,
    });

    const m = (b) => (b ? "Y" : ".");
    process.stdout.write(`[${String(i + 1).padStart(2)}/${testset.length}] ${item.id.padEnd(4)} ` +
      `truth=${item.sensitive ? "S" : "-"}  rules=${m(rules.length > 0)} llm=${m(hyb.llmFlag)} ` +
      `hybrid=${m(hyb.flagged)} veto=${m(veto.flagged)}  ${llm.ms} ms` +
      `${llm.error ? "  ERROR " + llm.error : ""}\n`);
  }

  const times = rows.map((r) => r.llm_ms).sort((a, b) => a - b);
  const versions = [["Rules only", "rules_flag"], ["LLM only", "llm_flag"],
    ["Rules + LLM", "hybrid_flag"], ["Hybrid + veto", "veto_flag"]];
  const summary = {
    model, prompt: promptVersion, set: setName, threshold, preRedact, prompts: rows.length,
    ...Object.fromEntries(versions.map(([, k]) => [k.replace("_flag", ""), score(rows, k)])),
    llm_latency_ms: { avg: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
      median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * 0.95)] },
    llm_errors: rows.filter((r) => r.llm.error).length,
  };

  const label = `compare_${setName}_${promptVersion}_${model.replace(/[^a-z0-9]+/gi, "_")}_t${threshold}${preRedact ? "_pre" : ""}`;
  fs.mkdirSync(path.join(__dirname, "..", "results"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "..", "results", `${label}.json`),
    JSON.stringify({ summary, rows }, null, 2));

  console.log("\n================ RESULTS ================");
  console.log("Version         Catch rate   False alarms   Precision");
  for (const [name, k] of versions) {
    const s = summary[k.replace("_flag", "")];
    console.log(`${name.padEnd(15)} ${s.catch_rate.padEnd(12)} ${s.false_alarm_rate.padEnd(14)} ${s.precision}`);
  }
  console.log("\nBy category (flagged / total):");
  console.log("Category      Rules    LLM      Hybrid   Veto");
  for (const cat of Object.keys(summary.rules.by_category)) {
    console.log(`${cat.padEnd(13)} ${summary.rules.by_category[cat].padEnd(8)} ` +
      `${summary.llm.by_category[cat].padEnd(8)} ${summary.hybrid.by_category[cat].padEnd(8)} ` +
      `${summary.veto.by_category[cat]}`);
  }
  console.log(`\nLLM time per prompt: avg ${summary.llm_latency_ms.avg} ms, ` +
    `median ${summary.llm_latency_ms.median} ms, p95 ${summary.llm_latency_ms.p95} ms`);
  if (summary.llm_errors) console.log(`LLM errors: ${summary.llm_errors}`);

  console.log("\nHybrid + veto misses:");
  rows.filter((r) => r.sensitive && !r.veto_flag).forEach((r) =>
    console.log(`  ${r.id} [${r.category}]${r.vetoed ? "  (wrongly vetoed)" : ""}  llm="${r.llm.reason}"`));
  console.log("Hybrid + veto false alarms:");
  rows.filter((r) => !r.sensitive && r.veto_flag).forEach((r) =>
    console.log(`  ${r.id}  rules=${r.rule_types.join(",") || "-"}  llm="${r.llm.reason}"`));
  console.log(`\nFull details saved to results/${label}.json`);
})();
