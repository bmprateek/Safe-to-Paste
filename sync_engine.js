// Copies the engine into the extension folder (Chrome can only load files inside it).
// Run after changing anything in engine/:   node sync_engine.js
const fs = require("fs");
for (const f of ["detector.js", "llm.js", "pipeline.js"])
  fs.copyFileSync(`${__dirname}/engine/${f}`, `${__dirname}/extension/engine/${f}`);
console.log("Engine copied into extension/engine");
