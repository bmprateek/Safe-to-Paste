/*
 * Background service worker.
 * Runs the full pipeline (rules + local LLM through Ollama) because only the
 * extension itself is allowed to call http://localhost:11434. The chat website
 * never sees the text we analyze or the mapping of real values.
 */

importScripts("settings.js", "engine/detector.js", "engine/llm.js", "engine/pipeline.js");

// Quick check: is Ollama running, is the model there, are extensions allowed?
async function ollamaStatus(model) {
  try {
    const res = await fetch("http://localhost:11434/api/tags");
    if (res.status === 403) return { ok: false, problem: "blocked",
      detail: "Ollama is running but blocks extensions. Set OLLAMA_ORIGINS (see setup steps)." };
    if (!res.ok) return { ok: false, problem: "error", detail: `Ollama returned HTTP ${res.status}` };
    const data = await res.json();
    const names = (data.models || []).map((m) => m.name);
    if (!names.includes(model)) return { ok: false, problem: "model",
      detail: `Model ${model} not found. Run: ollama pull ${model}` };
    // The tags endpoint ignores origin rules, so try a tiny real request too
    const chat = await fetch("http://localhost:11434/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: false, keep_alive: "30m",
        messages: [{ role: "user", content: "hi" }], options: { num_predict: 1 } }),
    });
    if (chat.status === 403) return { ok: false, problem: "blocked",
      detail: "Ollama blocks extensions. Set OLLAMA_ORIGINS (see setup steps)." };
    return { ok: chat.ok, problem: chat.ok ? null : "error", detail: chat.ok ? `Connected, ${model} ready` : `HTTP ${chat.status}` };
  } catch (e) {
    return { ok: false, problem: "offline", detail: "Ollama is not running. Start the Ollama app." };
  }
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), ms))]);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const settings = await stpGetSettings();

    if (msg.type === "settings") return sendResponse(settings);

    if (msg.type === "analyze") {
      const opts = { keywords: settings.keywords, model: settings.model, threshold: settings.threshold };
      if (!settings.useLLM) {
        // Rules only mode: same item list, no LLM call
        const findings = SafeToPaste.scan(msg.text, opts);
        const items = findings.map((f, i) => ({ ...f, id: i, source: "rule", selected: true, note: "" }));
        return sendResponse({ flagged: items.length > 0, items, reason: "", llmUsed: false, ms: { rules: 0, llm: 0 } });
      }
      // at least 12 s: older saved settings may still hold the old 8 s value
      const timeoutMs = Math.max(settings.llmTimeoutMs || 0, 12000);
      const result = await withTimeout(STP_Pipeline.analyze(msg.text, opts), timeoutMs);
      if (result.timeout) {
        const findings = SafeToPaste.scan(msg.text, opts);
        const items = findings.map((f, i) => ({ ...f, id: i, source: "rule", selected: true, note: "" }));
        return sendResponse({ flagged: items.length > 0, items, reason: "", llmUsed: false, timedOut: true,
          ms: { rules: 0, llm: timeoutMs } });
      }
      return sendResponse(result);
    }

    // Placeholders are kept per tab AND per conversation, so each chat starts at [CLIENT_1]
    const mapKey = (conv) => `map_${sender.tab ? sender.tab.id : "x"}_${conv || "/"}`;

    if (msg.type === "redact") {
      const tabKey = mapKey(msg.conv);
      const existing = (await chrome.storage.session.get(tabKey))[tabKey] || {};
      const red = STP_Pipeline.redactItems(msg.text, msg.items, msg.selectedIds, existing);
      await chrome.storage.session.set({ [tabKey]: red.mapping }); // memory only, cleared when Chrome closes
      return sendResponse({ text: red.text, mapping: red.mapping });
    }

    if (msg.type === "getMapping") {
      const tabKey = mapKey(msg.conv);
      return sendResponse((await chrome.storage.session.get(tabKey))[tabKey] || {});
    }

    // Opening a new chat page: start it empty
    if (msg.type === "clearMapping") {
      await chrome.storage.session.remove(mapKey(msg.conv));
      return sendResponse({});
    }

    // A new chat just got its real address after the first message: move its placeholders
    if (msg.type === "moveMapping") {
      const from = mapKey(msg.from), to = mapKey(msg.to);
      const got = await chrome.storage.session.get([from, to]);
      if (got[from] && !got[to]) await chrome.storage.session.set({ [to]: got[from] });
      await chrome.storage.session.remove(from);
      return sendResponse((await chrome.storage.session.get(to))[to] || {});
    }

    if (msg.type === "log") {
      if (!settings.logDecisions) return sendResponse(true);
      const { events = [] } = await chrome.storage.local.get("events");
      events.push(msg.event);
      await chrome.storage.local.set({ events: events.slice(-1000) });
      return sendResponse(true);
    }

    if (msg.type === "status") return sendResponse(await ollamaStatus(settings.model));

    // Load the model into memory ahead of time, so the first real check isn't slow
    // (the first answer after Ollama has been idle can take 5 to 30 seconds).
    if (msg.type === "warmup") {
      if (!settings.useLLM) return sendResponse(false);
      fetch("http://localhost:11434/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: settings.model, stream: false, keep_alive: "60m",
          messages: [{ role: "user", content: "hi" }], options: { num_predict: 1 } }),
      }).catch(() => {});
      return sendResponse(true);
    }
  })();
  return true; // keep the message channel open for the async reply
});

// Forget all of a tab's placeholders when the tab closes
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const all = await chrome.storage.session.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(`map_${tabId}_`));
  if (keys.length) await chrome.storage.session.remove(keys);
});
