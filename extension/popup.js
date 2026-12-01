(async () => {
  document.getElementById("opts").onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

  const { events = [] } = await chrome.storage.local.get("events");
  const pastes = events.filter((e) => !["restore", "hide_again", "replace_ok", "replace_failed"].includes(e.decision));
  document.getElementById("s1").textContent = pastes.length;
  document.getElementById("s2").textContent = pastes.filter((e) => e.decision !== "auto_safe").length;
  document.getElementById("s3").textContent = pastes.filter((e) => e.decision === "redacted").length;
  document.getElementById("s4").textContent = pastes.reduce((n, e) => n + (e.decision === "redacted" ? e.itemsSelected : 0), 0);

  const settings = await stpGetSettings();
  const box = document.getElementById("status");
  const st = document.getElementById("st");
  if (!settings.useLLM) {
    st.innerHTML = "Pattern check only (local AI turned off in settings).";
    return;
  }
  chrome.runtime.sendMessage({ type: "status" }, (s) => {
    if (!s) { box.className = "status bad"; st.textContent = "Could not reach the extension background."; return; }
    box.className = "status " + (s.ok ? "ok" : "bad");
    const mac = /Mac/.test(navigator.platform);
    const shell = mac ? "Terminal" : "PowerShell";
    let fix = "";
    if (s.problem === "offline") fix = mac
      ? "Open the Ollama app (Applications). Until then, only the pattern check runs."
      : "Open the Ollama app (Start menu). Until then, only the pattern check runs.";
    if (s.problem === "blocked") fix = mac
      ? 'Quit Ollama (menu bar llama icon &gt; Quit), then in Terminal run and keep open:<br><code>OLLAMA_ORIGINS="chrome-extension://*" ollama serve</code><br>Or run <code>bash setup/setup-mac.sh</code> from the project folder.'
      : 'Quit Ollama (tray llama icon &gt; Quit), then in PowerShell run and keep open:<br><code>$env:OLLAMA_ORIGINS="chrome-extension://*"; ollama serve</code><br>Or run the setup script from the project folder.';
    if (s.problem === "model") fix = `In ${shell}: <code>ollama pull ${settings.model}</code>`;
    st.innerHTML = (s.ok ? "Local AI connected. " : "Local AI unavailable. ") +
      (s.ok ? `<span style="color:#6b7280">${settings.model}</span>` : "") +
      (fix ? `<div class="fix">${s.problem === "offline" ? "" : s.detail + "<br>"}${fix}</div>` : "");
  });
})();
