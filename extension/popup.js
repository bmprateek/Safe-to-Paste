(async () => {
  document.getElementById("opts").onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

  const { events = [] } = await chrome.storage.local.get("events");
  const pastes = events.filter((e) => !["restore", "replace_ok", "replace_failed"].includes(e.decision));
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
    let fix = "";
    if (s.problem === "offline") fix = "Open the Ollama app (llama icon in the system tray). Until then, only the pattern check runs.";
    if (s.problem === "blocked") fix = 'In PowerShell: <code>setx OLLAMA_ORIGINS "chrome-extension://*"</code>, then quit and reopen Ollama.';
    if (s.problem === "model") fix = `In PowerShell: <code>ollama pull ${settings.model}</code>`;
    st.innerHTML = (s.ok ? "Local AI connected. " : "Local AI unavailable. ") +
      (s.ok ? `<span style="color:#6b7280">${settings.model}</span>` : "") +
      (fix ? `<div class="fix">${s.problem === "offline" ? "" : s.detail + "<br>"}${fix}</div>` : "");
  });
})();
