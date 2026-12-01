// Shared default settings (loaded by background, popup and options pages)
const STP_DEFAULTS = {
  keywords: [
    { term: "Northwind", type: "CLIENT" },
    { term: "Contoso", type: "CLIENT" },
    { term: "Fabrikam", type: "CLIENT" },
    { term: "Project Falcon", type: "PROJECT" },
    { term: "Halcyon", type: "PROJECT" },
  ],
  useLLM: true,
  model: "llama3.2:3b",
  threshold: 0.5,
  llmTimeoutMs: 12000,
  logDecisions: true,
  checkOnSend: true,
};

async function stpGetSettings() {
  const stored = await chrome.storage.local.get("settings");
  return { ...STP_DEFAULTS, ...(stored.settings || {}) };
}
