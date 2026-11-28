/*
 * Builds the "does redaction ruin the answer?" test kit.
 *
 * For each chosen prompt there are three versions:
 *   original     the prompt as the user wrote it
 *   blank        the same sensitive items replaced by [REDACTED]
 *   placeholder  our method: typed placeholders like [CLIENT_1], [EMAIL_1]
 * Testers read the original answer as a reference and rate the two redacted
 * answers 1 to 5. The two redacted answers are shuffled and labeled only X / Y.
 *
 * Answers should come from ChatGPT, the tool users actually paste into:
 *
 *   STEP 1   node eval/make_usefulness_kit.js prompts
 *            writes results/usefulness_prompts.txt   (24 prompts to ask ChatGPT)
 *            and    results/usefulness_answers.txt   (fill in ChatGPT's answers here)
 *   STEP 2   paste each prompt into a NEW ChatGPT "Temporary chat" (so it can't
 *            remember the other versions) and paste its answer under the
 *            matching ### heading in usefulness_answers.txt
 *   STEP 3   node eval/make_usefulness_kit.js build
 *            writes results/usefulness_kit.html      (send this to testers)
 *
 * Backup if there's no time for ChatGPT: the local model answers instead
 *            node eval/make_usefulness_kit.js local
 */

const fs = require("fs");
const path = require("path");
const { analyze, redactItems } = require("../engine/pipeline.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "results");
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const testset = JSON.parse(fs.readFileSync(path.join(__dirname, "testset.json"), "utf8"));
const TASK_IDS = ["P03", "P04", "P10", "K01", "K02", "K05", "S03", "S05"];
const VERSIONS = ["original", "blank", "placeholder"];
const mode = process.argv[2] || "prompts";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
fs.mkdirSync(OUT, { recursive: true });

async function makeTasks() {
  const tasks = [];
  for (const id of TASK_IDS) {
    const item = testset.find((t) => t.id === id);
    const a = await analyze(item.text, { keywords: config.keywords });
    const sel = a.items.filter((it) => it.selected).map((it) => it.id);
    const placeholder = redactItems(item.text, a.items, sel).text;
    const blank = placeholder.replace(/\[[A-Z_]+_\d+\]/g, "[REDACTED]");
    const order = Math.random() < 0.5 ? ["blank", "placeholder"] : ["placeholder", "blank"];
    tasks.push({ id, prompts: { original: item.text, blank, placeholder }, answers: {}, order });
    console.log(`${id}: ${placeholder}`);
  }
  return tasks;
}

async function localAnswer(prompt) {
  const res = await fetch("http://localhost:11434/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "llama3.2:3b", stream: false, keep_alive: "30m",
      options: { temperature: 0, num_predict: 350 }, messages: [{ role: "user", content: prompt }] }),
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  return (await res.json()).message.content.trim();
}

function buildHtml(tasks, source) {
  const blocks = tasks.map((t, i) => `
  <section>
    <h2>Task ${i + 1} of ${tasks.length}</h2>
    <p class="lbl">Original request</p><pre>${esc(t.prompts.original)}</pre>
    <details><summary>Reference answer (to the original request)</summary><pre>${esc(t.answers.original)}</pre></details>
    ${t.order.map((v, j) => `
    <div class="ans">
      <p class="lbl">Answer ${j === 0 ? "X" : "Y"}. The AI only saw this version of the request:</p>
      <pre class="req">${esc(t.prompts[v])}</pre>
      <pre>${esc(t.answers[v])}</pre>
      <p>If you were the user, how useful is this answer compared with the reference?</p>
      <div class="rate" data-task="${t.id}" data-version="${v}">
        ${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${t.id}_${j}" value="${n}"> ${n}</label>`).join(" ")}
        <span class="hint">1 = useless, 5 = just as useful</span>
      </div>
    </div>`).join("")}
  </section>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Safe to Paste: answer usefulness test</title>
<style>
 body{font-family:system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#1a1a1a;line-height:1.45}
 section{border:1px solid #ddd;border-radius:10px;padding:16px 18px;margin:18px 0}
 pre{white-space:pre-wrap;background:#f6f6f4;padding:10px;border-radius:6px;font-size:13px}
 pre.req{background:#eef3fb}
 .lbl{font-weight:600;margin:10px 0 4px}.ans{border-top:1px dashed #ccc;margin-top:14px;padding-top:6px}
 .rate label{margin-right:10px}.hint{color:#777;font-size:12px;margin-left:6px}
 button{font-size:15px;padding:10px 16px;border-radius:8px;border:0;background:#1f5fbf;color:#fff;cursor:pointer}
 textarea{width:100%;height:110px;margin-top:10px;font-family:monospace}
</style></head><body>
<h1>Answer usefulness test</h1>
<p>Each task shows a request someone wanted to send to an AI chatbot (${esc(source)}). Before sending, some details were hidden for privacy.
Read the reference answer, then rate how useful each of the two answers is, compared with the reference. There are no right answers. About 10 minutes.</p>
<p><label>Your first name: <input id="who"></label></p>
${blocks}
<p><button onclick="done()">I'm done, show my results</button></p>
<p id="msg"></p><textarea id="out" readonly placeholder="Your results appear here. Copy them and send them to the team."></textarea>
<script>
function done(){
  const ratings=[];let missing=0;
  document.querySelectorAll('.rate').forEach(d=>{
    const c=d.querySelector('input:checked'); if(!c){missing++;return;}
    ratings.push({task:d.dataset.task,version:d.dataset.version,score:+c.value});});
  document.getElementById('msg').textContent=missing?('Please rate '+missing+' more answer(s).'):'Thanks! Copy the text below and send it to the team.';
  document.getElementById('out').value=JSON.stringify({tester:document.getElementById('who').value,ratings});
}
</script></body></html>`;
}

(async () => {
  const kitFile = path.join(OUT, "usefulness_kit.json");
  const answersFile = path.join(OUT, "usefulness_answers.txt");

  if (mode === "prompts") {
    const tasks = await makeTasks();
    fs.writeFileSync(kitFile, JSON.stringify(tasks, null, 2));
    let n = 0;
    const list = tasks.flatMap((t) => VERSIONS.map((v) =>
      `===== ${++n} of ${tasks.length * 3}   (${t.id} | ${v}) =====\n${t.prompts[v]}\n`)).join("\n");
    fs.writeFileSync(path.join(OUT, "usefulness_prompts.txt"),
      "Paste each prompt into a NEW ChatGPT Temporary chat (top right of ChatGPT), one prompt per chat.\n" +
      "Copy ChatGPT's whole answer into usefulness_answers.txt under the matching ### heading.\n\n" + list);
    fs.writeFileSync(answersFile, tasks.flatMap((t) => VERSIONS.map((v) =>
      `### ${t.id} | ${v}\n\n`)).join("\n"));
    console.log("\nWrote results/usefulness_prompts.txt and results/usefulness_answers.txt");
    console.log("Next: fill in the answers, then run  node eval/make_usefulness_kit.js build");
  } else if (mode === "build") {
    const tasks = JSON.parse(fs.readFileSync(kitFile, "utf8"));
    const raw = fs.readFileSync(answersFile, "utf8");
    // Split only on our own headings ("### P03 | original"), not on markdown
    // headings inside ChatGPT's answers ("### Key areas of concern")
    const parts = raw.split(/^### (?=[A-Z]+\d+ \| (?:original|blank|placeholder)\s*$)/m).slice(1);
    const missing = [];
    for (const p of parts) {
      const nl = p.indexOf("\n");
      const [id, v] = p.slice(0, nl).split("|").map((s) => s.trim());
      const t = tasks.find((x) => x.id === id);
      if (t && VERSIONS.includes(v)) t.answers[v] = p.slice(nl + 1).trim();
    }
    for (const t of tasks) for (const v of VERSIONS) if (!t.answers[v]) missing.push(`${t.id} | ${v}`);
    if (missing.length) { console.error("Still missing answers for:\n  " + missing.join("\n  ")); process.exit(1); }
    fs.writeFileSync(kitFile, JSON.stringify(tasks, null, 2));
    fs.writeFileSync(path.join(OUT, "usefulness_kit.html"), buildHtml(tasks, "answers from ChatGPT"));
    console.log("Wrote results/usefulness_kit.html  (send this file to testers)");
  } else if (mode === "local") {
    const tasks = await makeTasks();
    for (const t of tasks) {
      process.stdout.write(`${t.id}: local model answering 3 versions... `);
      for (const v of VERSIONS) t.answers[v] = await localAnswer(t.prompts[v]);
      console.log("done");
    }
    fs.writeFileSync(kitFile, JSON.stringify(tasks, null, 2));
    fs.writeFileSync(path.join(OUT, "usefulness_kit.html"), buildHtml(tasks, "answers from a local AI model"));
    console.log("Wrote results/usefulness_kit.html  (send this file to testers)");
  } else {
    console.error("Use: prompts | build | local");
  }
})();
