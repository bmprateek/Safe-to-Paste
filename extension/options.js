const $ = (id) => document.getElementById(id);

async function load() {
  const s = await stpGetSettings();
  $("kw").value = s.keywords.map((k) => `${k.term} | ${k.type}`).join("\n");
  $("llm").checked = s.useLLM;
  $("model").value = s.model;
  $("thr").value = s.threshold;
  $("log").checked = s.logDecisions;
  $("send").checked = s.checkOnSend;
  await showSummary();
}

function parseKeywords(text) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [term, type] = l.split("|").map((x) => x.trim());
    return { term, type: (type || "CLIENT").toUpperCase().replace(/[^A-Z_]/g, "") || "CLIENT" };
  }).filter((k) => k.term && k.term.length >= 2);
}

$("save").onclick = async () => {
  const settings = {
    ...(await stpGetSettings()),
    keywords: parseKeywords($("kw").value),
    useLLM: $("llm").checked,
    model: $("model").value.trim() || STP_DEFAULTS.model,
    threshold: Math.min(1, Math.max(0, parseFloat($("thr").value) || 0.5)),
    logDecisions: $("log").checked,
    checkOnSend: $("send").checked,
  };
  await chrome.storage.local.set({ settings });
  $("saved").textContent = "Saved. Reload any open ChatGPT or Claude tabs.";
  setTimeout(() => ($("saved").textContent = ""), 4000);
};

$("test").onclick = async () => {
  $("stmsg").style.color = "#6b7280";
  $("stmsg").textContent = "Testing…";
  // Save the model name first so the test uses it
  const s = await stpGetSettings();
  await chrome.storage.local.set({ settings: { ...s, model: $("model").value.trim() || s.model } });
  chrome.runtime.sendMessage({ type: "status" }, (r) => {
    $("stmsg").style.color = r && r.ok ? "#16a34a" : "#dc2626";
    $("stmsg").textContent = r ? r.detail : "No answer from background.";
  });
};

async function showSummary() {
  const { events = [] } = await chrome.storage.local.get("events");
  const pastes = events.filter((e) => !["restore", "hide_again", "replace_ok", "replace_failed"].includes(e.decision));
  const typed = pastes.filter((e) => e.kind === "send");
  const count = (d) => pastes.filter((e) => e.decision === d).length;
  const warned = pastes.filter((e) => e.decision !== "auto_safe");
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : "n/a");
  const rows = [
    ["Checks run (pastes + sends)", pastes.length],
    ["Of which typed messages checked on Send", typed.length],
    ["Passed silently (nothing sensitive)", count("auto_safe")],
    ["Warnings shown", warned.length],
    ["Hidden and pasted", count("redacted")],
    ["Pasted original anyway", count("original")],
    ["Cancelled", count("cancel")],
    ["Times the user changed a tick box", warned.filter((e) => e.untickedByUser || e.tickedByUser).length],
    ["Average check time (ms)", avg(pastes.map((e) => e.analysisMs).filter((x) => x != null))],
    ["Average decision time on warnings (ms)", avg(warned.map((e) => e.msToDecision).filter(Boolean))],
    ["Restore button clicks", events.filter((e) => e.decision === "restore").length],
    ["Typed message replaced automatically", events.filter((e) => e.decision === "replace_ok").length],
    ["Typed message replace failed (user finished by hand)", events.filter((e) => e.decision === "replace_failed").length],
  ];
  $("summary").innerHTML = rows.map(([a, b]) => `<tr><td>${a}</td><td><b>${b}</b></td></tr>`).join("");
}

$("export").onclick = async () => {
  const { events = [] } = await chrome.storage.local.get("events");
  const blob = new Blob([JSON.stringify(events, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `safe-to-paste-log-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
};

$("clear").onclick = async () => {
  if (!confirm("Clear the usage log on this computer?")) return;
  await chrome.storage.local.set({ events: [] });
  showSummary();
};

load();
