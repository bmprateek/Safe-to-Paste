/*
 * End to end demo: detect -> choose -> redact -> (AI replies) -> restore.
 *
 * Usage (from the safe-to-paste folder, Ollama running):
 *   node eval/demo_pipeline.js
 *   node eval/demo_pipeline.js "your own text here"
 */

const fs = require("fs");
const path = require("path");
const { analyze, redactItems, restore } = require("../engine/pipeline.js");

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const text = process.argv[2] ||
  "North Wind Traders will miss their Q3 targets by 20 percent and haven't told investors. " +
  "Draft a note to Sarah Kim (sarah.kim@gmail.com) and use our API key sk-proj-a8F3kLm29QxP0vR7tN4wZ1yB6cD5eH for the integration.";

(async () => {
  console.log("ORIGINAL:\n  " + text + "\n");
  const result = await analyze(text, { keywords: config.keywords });

  console.log(`WARN USER: ${result.flagged ? "yes" : "no"}   ` +
    `(rules ${result.ms.rules} ms, LLM ${result.ms.llm} ms${result.llmUsed ? "" : ", LLM unavailable, rules only"})`);
  console.log(`LLM says: ${result.reason}\n`);

  console.log("ITEMS SHOWN IN THE POPUP ([x] = redacted by default):");
  for (const it of result.items) {
    console.log(`  [${it.selected ? "x" : " "}] ${it.type.padEnd(14)} ${it.source.padEnd(5)} "${it.value}"` +
      (it.note ? `   (${it.note})` : ""));
  }

  // Simulate the user accepting the defaults
  const selected = result.items.filter((it) => it.selected).map((it) => it.id);
  const red = redactItems(text, result.items, selected);
  console.log("\nSENT TO CHATGPT:\n  " + red.text);

  // Simulate an AI reply that uses the placeholders, then restore it
  const placeholders = Object.keys(red.mapping);
  const fakeReply = `Here is a draft. Dear ${placeholders.find((p) => p.startsWith("[PERSONAL")) || "colleague"}, ` +
    `regarding ${placeholders.find((p) => p.startsWith("[CLIENT")) || "the client"}...`;
  console.log("\nAI REPLY (as received):\n  " + fakeReply);
  console.log("\nAFTER RESTORE:\n  " + restore(fakeReply, red.mapping));
  console.log("\nMAPPING (kept only on this computer):", red.mapping);
})();
