/*
 * Safe to Paste: content script (runs on chatgpt.com and claude.ai).
 *
 * 1. Catches every paste into the chat box BEFORE the website sees it.
 * 2. Runs the pattern rules instantly, and asks the background worker to
 *    run the local LLM (Ollama) for context.
 * 3. If something sensitive is found, shows a warning with each item ticked
 *    or unticked, and a live preview of what will be sent.
 * 4. Inserts the redacted (or original) text into the chat box.
 * 5. Also checks typed messages when the user presses Enter or clicks Send.
 * 6. Shows a "Show real names" button that puts real values back into the
 *    AI's replies on screen. The real values never go to the website.
 */

(function () {
  if (window.__safeToPasteLoaded) return;
  window.__safeToPasteLoaded = true;

  let settings = { keywords: [] };
  let mapping = {};          // placeholder -> real value, for this tab
  let bypassNext = false;    // lets our own synthetic paste through
  let busy = false;

  // If the extension is reloaded or updated, this copy running in the page goes
  // stale and can no longer reach the local AI. Say so loudly instead of quietly
  // running old code.
  let staleShown = false;
  function extensionAlive() {
    try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; }
  }
  function showStaleBanner() {
    if (staleShown) return;
    staleShown = true;
    const b = document.createElement("div");
    b.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#b42318;color:#fff;" +
      "font:600 14px system-ui,sans-serif;padding:10px 16px;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.3)";
    b.textContent = "⚠️ Safe to Paste was updated or restarted. Refresh this page (F5) to stay protected.";
    (document.body || document.documentElement).appendChild(b);
  }
  const send = (msg) => new Promise((resolve) => {
    if (!extensionAlive()) { showStaleBanner(); return resolve(null); }
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        const err = chrome.runtime.lastError;
        if (err && /context invalidated/i.test(err.message || "")) showStaleBanner();
        resolve(err ? null : resp);
      });
    } catch (e) { showStaleBanner(); resolve(null); } // extension was reloaded: fall back to rules only
  });

  // ---------------------------------------------------------------- per conversation
  // ChatGPT and Claude switch chats without reloading the page, so watch the address.
  // A brand new chat lives at "/" (ChatGPT) or "/new" (Claude) until the first
  // message is sent, then moves to /c/<id> or /chat/<id>.
  const isNewChat = (path) => path === "/" || path === "/new" || /\/new$/.test(path);
  let conv = location.pathname;
  let lastSendAt = 0; // a new chat only gets its real address after a message is sent

  async function onConversationChange() {
    const next = location.pathname;
    if (next === conv) return;
    const prev = conv;
    conv = next;
    const justSent = Date.now() - lastSendAt < 60000;
    if (isNewChat(prev) && !isNewChat(next) && justSent && Object.keys(mapping).length) {
      // first message sent: carry the placeholders over to the real conversation
      mapping = (await send({ type: "moveMapping", from: prev, to: next })) || mapping;
    } else if (isNewChat(next)) {
      // a new chat page always starts empty
      await send({ type: "clearMapping", conv: next });
      mapping = {};
      approvedValues.clear();
      approvedSend = null;
    } else {
      // switched to another chat (or a fresh one): load that chat's placeholders
      mapping = (await send({ type: "getMapping", conv: next })) || {};
      approvedValues.clear();
      approvedSend = null;
    }
    updateRestoreButton();
  }
  setInterval(onConversationChange, 400);

  // Coming back to the tab after a while: warm the model up again
  let lastWarm = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastWarm > 10 * 60 * 1000) {
      lastWarm = Date.now();
      send({ type: "warmup" });
    }
  });

  (async () => {
    settings = (await send({ type: "settings" })) || settings;
    send({ type: "warmup" }); // get the local AI ready before the first paste
    mapping = (await send({ type: "getMapping", conv })) || {};
    updateRestoreButton();
  })();

  // ---------------------------------------------------------------- helpers
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const SECRET_TYPES = /^(PRIVATE_KEY|AWS_ACCESS_KEY|GITHUB_TOKEN|SLACK_TOKEN|STRIPE_KEY|AI_API_KEY|JWT|CONNECTION_STRING|PASSWORD|CREDENTIAL|SSN|CREDIT_CARD)$/;
  const LABELS = {
    CLIENT: "Client", PROJECT: "Project", EMAIL: "Email", PHONE: "Phone", SSN: "SSN",
    CREDIT_CARD: "Card number", PASSWORD: "Password", CONNECTION_STRING: "DB password",
    AWS_ACCESS_KEY: "AWS key", GITHUB_TOKEN: "GitHub token", SLACK_TOKEN: "Slack token",
    STRIPE_KEY: "Stripe key", AI_API_KEY: "API key", JWT: "Login token", PRIVATE_KEY: "Private key",
    INTERNAL_IP: "Internal IP", PERSONAL: "Personal info", CREDENTIAL: "Credential",
    CONFIDENTIAL: "Confidential", SECURITY: "Security issue", PROPRIETARY: "Proprietary",
  };
  const label = (t) => LABELS[t] || t.replace(/_/g, " ").toLowerCase();
  // Don't show full secrets on screen (screen sharing, shoulder surfing)
  const shown = (it) => SECRET_TYPES.test(it.type) && it.value.length > 6
    ? esc(it.value.slice(0, 4)) + "•".repeat(Math.min(12, it.value.length - 4)) : esc(it.value);

  function findEditable(node) {
    const el = node && node.nodeType === 1 ? node : node && node.parentElement;
    return el && el.closest('textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]');
  }

  let savedRange = null;
  function saveSelection() {
    const sel = window.getSelection();
    savedRange = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  }
  function restoreSelection(el) {
    el.focus();
    if (savedRange && el.isContentEditable) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }
    // Rich editors (ProseMirror) keep their own cursor; tell them it moved
    if (el.isContentEditable) document.dispatchEvent(new Event("selectionchange"));
  }

  // Put text into the chat box the way a real paste would
  function insertText(el, text) {
    restoreSelection(el);
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    bypassNext = true;
    el.dispatchEvent(ev);
    bypassNext = false;
    // Rich editors (ChatGPT, Claude) handle the paste event themselves.
    // Plain text boxes don't, so type the text in directly.
    if (!ev.defaultPrevented) document.execCommand("insertText", false, text);
  }

  function log(event) { send({ type: "log", event: { ts: Date.now(), site: location.hostname, ...event } }); }

  // ---------------------------------------------------------------- UI shell
  const host = document.createElement("div");
  host.id = "safe-to-paste-root";
  host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host, * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    .overlay { position: fixed; inset: 0; background: rgba(15, 20, 30, .45); display: flex; align-items: center; justify-content: center; }
    .modal { width: min(700px, 94vw); max-height: 88vh; overflow: auto; background: #fff; color: #1b1f24; border-radius: 14px;
      box-shadow: 0 20px 60px rgba(0,0,0,.3); padding: 20px 22px; font-size: 14px; line-height: 1.45; }
    h2 { margin: 0 0 2px; font-size: 17px; display: flex; gap: 8px; align-items: center; }
    .sub { color: #5b6470; font-size: 12.5px; margin-bottom: 12px; }
    .reason { background: #fff6e5; border: 1px solid #f3d9a4; color: #6b4a00; border-radius: 8px; padding: 8px 10px; margin: 10px 0; font-size: 13px; }
    .reason.muted { background: #f3f4f6; border-color: #e3e5e8; color: #4b5563; }
    .sec { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; margin: 14px 0 6px; }
    .preview { background: #f7f7f5; border-radius: 8px; padding: 10px; white-space: pre-wrap; word-break: break-word; max-height: 140px; overflow: auto; font-size: 13px; }
    mark { border-radius: 3px; padding: 0 2px; }
    mark.on { background: #ffd8d8; color: #8a1111; }
    mark.off { background: #fff1c2; color: #6b5200; }
    .items { display: flex; flex-direction: column; gap: 6px; }
    .item { display: grid; grid-template-columns: 22px 104px 1fr auto 56px; gap: 8px; align-items: center; border: 1px solid #e6e8eb; border-radius: 8px; padding: 7px 9px; cursor: pointer; }
    .ph-pick { font: 12px ui-monospace, Consolas, monospace; padding: 4px 6px; border: 1px solid #c9d6c9; border-radius: 6px; background: #eef6ee; color: #1d5a1d; max-width: 230px; cursor: pointer; }
    .ph-off { font-size: 11.5px; color: #9ca3af; }
    .src { text-align: right; }
    .item:hover { background: #fafafa; }
    .badge { font-size: 11.5px; font-weight: 600; background: #eef2ff; color: #3730a3; border-radius: 999px; padding: 2px 8px; justify-self: start; }
    .val { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }
    .src { font-size: 11px; color: #6b7280; }
    .note { grid-column: 2 / -1; font-size: 11.5px; color: #8a6d00; margin-top: -2px; }
    .out { background: #eef6ee; border-radius: 8px; padding: 10px; white-space: pre-wrap; word-break: break-word; max-height: 140px; overflow: auto; font-size: 13px; }
    .ph { background: #d6ecd6; color: #1d5a1d; border-radius: 3px; padding: 0 2px; font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
    .btns { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; flex-wrap: wrap; }
    button { font-size: 14px; border-radius: 8px; padding: 9px 14px; cursor: pointer; border: 1px solid #d0d4d9; background: #fff; color: #1b1f24; }
    button.primary { background: #1f5fbf; border-color: #1f5fbf; color: #fff; font-weight: 600; }
    button:focus-visible { outline: 3px solid #93c5fd; outline-offset: 1px; }
    .loading { display: flex; gap: 8px; align-items: center; color: #4b5563; font-size: 13px; margin: 8px 0; }
    .spin { width: 14px; height: 14px; border: 2px solid #c7d2fe; border-top-color: #1f5fbf; border-radius: 50%; animation: s 0.8s linear infinite; }
    @keyframes s { to { transform: rotate(360deg); } }
    .toast { position: fixed; bottom: 22px; left: 50%; transform: translateX(-50%); background: #1b1f24; color: #fff; padding: 9px 14px; border-radius: 999px; font-size: 13px; display: flex; gap: 8px; align-items: center; box-shadow: 0 6px 20px rgba(0,0,0,.25); }
    .restore { position: fixed; right: 18px; bottom: 90px; background: #1f5fbf; color: #fff; border: 0; border-radius: 999px; padding: 9px 14px; font-size: 13px; box-shadow: 0 6px 20px rgba(0,0,0,.2); }
  </style><div id="layer"></div><div id="toast"></div><div id="restore"></div>`;
  (document.body || document.documentElement).appendChild(host);
  const layer = root.getElementById("layer");
  const toastBox = root.getElementById("toast");
  const restoreBox = root.getElementById("restore");

  let toastTimer = null;
  function toast(html, ms = 0) {
    clearTimeout(toastTimer);
    toastBox.innerHTML = html ? `<div class="toast">${html}</div>` : "";
    if (html && ms) toastTimer = setTimeout(() => (toastBox.innerHTML = ""), ms);
  }

  // ---------------------------------------------------------------- modal
  function openModal(state) {
    // state: { text, items, loading, reason, llmUsed, timedOut, onDecide }
    const selected = new Set(state.items.filter((i) => i.selected).map((i) => i.id));
    const defaults = new Set(selected);
    // Placeholders the user picked in a dropdown, per value (so every "Contoso" in
    // the paste gets the same pick): "CLIENT|contoso" -> "[CLIENT_3]"
    const picks = new Map();
    const pickKey = (it) => `${it.type}|${it.value.toLowerCase()}`;

    function render() {
      const items = state.items;
      // Original text with highlights
      let pv = "", cur = 0;
      for (const it of items) {
        if (it.start < cur) continue;
        pv += esc(state.text.slice(cur, it.start)) +
          `<mark class="${selected.has(it.id) ? "on" : "off"}">${SECRET_TYPES.test(it.type) ? shown(it) : esc(it.value)}</mark>`;
        cur = it.end;
      }
      pv += esc(state.text.slice(cur));

      // What will be sent (with the user's dropdown picks)
      const chosen = items.filter((i) => selected.has(i.id))
        .map((i) => (picks.has(pickKey(i)) ? { ...i, placeholder: picks.get(pickKey(i)) } : i));
      const red = SafeToPaste.applyRedaction(state.text, chosen, mapping);
      const out = esc(red.text).replace(/\[[A-Z_]+_\d+\]/g, (m) => `<span class="ph">${m}</span>`);
      const assigned = {}; // item id -> placeholder it will get
      for (const it of chosen) {
        const a = red.assignments.find((x) => x.start === it.start && x.end === it.end);
        if (a) assigned[it.id] = a.placeholder;
      }

      // Dropdown options for one item: numbers 1 .. (highest in use + 1) for its type,
      // each labeled with what it already stands for
      const valueLabel = (type, v) => (SECRET_TYPES.test(type) ? "a hidden value" : `"${v}"`);
      function optionsFor(it) {
        const cur = assigned[it.id];
        const taken = {}; // number -> value it stands for (this chat + this paste)
        for (const [ph, v] of Object.entries(mapping)) {
          const m = ph.match(/^\[([A-Z_]+)_(\d+)\]$/);
          if (m && m[1] === it.type) taken[m[2]] = String(v);
        }
        for (const o of chosen) {
          const m = (assigned[o.id] || "").match(/^\[([A-Z_]+)_(\d+)\]$/);
          if (m && m[1] === it.type && o.value.toLowerCase() !== it.value.toLowerCase()) taken[m[2]] = o.value;
        }
        const nums = Object.keys(taken).map(Number);
        const curN = Number((cur || "").replace(/\D+/g, "")) || 1;
        const max = Math.max(curN, ...nums, 0);
        let html = "";
        for (let n = 1; n <= max + 1; n++) {
          const ph = `[${it.type}_${n}]`;
          const v = taken[n];
          const note = v === undefined ? "new"
            : v.toLowerCase() === it.value.toLowerCase() ? "same as before"
            : `already ${valueLabel(it.type, v)}`;
          html += `<option value="${ph}" ${ph === cur ? "selected" : ""}>${ph}  ·  ${esc(note)}</option>`;
        }
        return html;
      }

      let reason;
      if (state.loading) reason = `<div class="loading"><div class="spin"></div>Local AI is checking for confidential context…</div>`;
      else if (state.llmUsed && state.llmFlag === false) reason = `<div class="reason muted">Local AI found nothing else confidential. The pattern check found the items below.</div>`;
      else if (state.llmUsed && state.reason) reason = `<div class="reason">Local AI: ${esc(state.reason)}</div>`;
      else if (state.timedOut) reason = `<div class="reason muted">Local AI took too long, so only the pattern check ran.</div>`;
      else if (!state.llmUsed) reason = `<div class="reason muted">Local AI not available, so only the pattern check ran. Open the extension menu to fix it.</div>`;
      else reason = "";

      layer.innerHTML = `<div class="overlay" id="ov"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="t">
        <h2 id="t">🛡️ Sensitive data found before pasting</h2>
        <div class="sub">Checked on your computer. Nothing has been sent anywhere yet.</div>
        ${reason}
        <div class="sec">Your paste</div><div class="preview">${pv}</div>
        <div class="sec">Hide these (${chosen.length} of ${items.length} selected)</div>
        <div class="items">${items.map((it) => `
          <label class="item" data-id="${it.id}">
            <input type="checkbox" ${selected.has(it.id) ? "checked" : ""} data-id="${it.id}">
            <span class="badge">${esc(label(it.type))}</span>
            <span class="val" title="${SECRET_TYPES.test(it.type) ? "" : esc(it.value)}">${shown(it)}</span>
            ${selected.has(it.id)
              ? `<select class="ph-pick" data-id="${it.id}" title="Choose the placeholder">${optionsFor(it)}</select>`
              : `<span class="ph-off">not hidden</span>`}
            <span class="src">${it.source === "llm" ? "Local AI" : "Pattern"}</span>
            ${it.note ? `<span class="note">${esc(it.note)}</span>` : ""}
          </label>`).join("") || `<div class="src">Nothing found by the pattern check.</div>`}</div>
        <div class="sec">What the AI will receive</div><div class="out">${out}</div>
        <div class="btns">
          <button id="cancel">Cancel</button>
          <button id="orig">Paste original</button>
          <button id="red" class="primary">${chosen.length ? `Hide ${chosen.length} and paste` : "Paste"}</button>
        </div></div></div>`;

      layer.querySelectorAll("select.ph-pick").forEach((sel) => {
        // a click on the dropdown must not toggle the tick box of its row
        sel.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
        sel.addEventListener("mousedown", (e) => e.stopPropagation());
        sel.addEventListener("change", () => {
          const it = state.items.find((x) => x.id === Number(sel.dataset.id));
          picks.set(pickKey(it), sel.value);
          render();
        });
      });
      layer.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.addEventListener("change", () => {
        const id = Number(cb.dataset.id);
        cb.checked ? selected.add(id) : selected.delete(id);
        render();
      }));
      const decide = (decision) => {
        const ids = [...selected];
        const unticked = [...defaults].filter((id) => !selected.has(id)).length;
        const ticked = ids.filter((id) => !defaults.has(id)).length;
        const chosenPicks = {}; // item id -> placeholder the user picked
        for (const it of state.items) if (selected.has(it.id) && picks.has(pickKey(it))) chosenPicks[it.id] = picks.get(pickKey(it));
        close();
        state.onDecide(decision, ids, { unticked, ticked, shown: state.items.length, picks: chosenPicks });
      };
      root.getElementById("cancel").onclick = () => decide("cancel");
      root.getElementById("orig").onclick = () => decide("original");
      root.getElementById("red").onclick = () => decide(selected.size ? "redacted" : "original");
      root.getElementById("ov").onclick = (e) => { if (e.target.id === "ov") decide("cancel"); };
      root.getElementById("red").focus();
    }

    function onKey(e) {
      if (!layer.innerHTML) return;
      if (e.key === "Escape") { e.preventDefault(); root.getElementById("cancel").click(); }
    }
    function close() { layer.innerHTML = ""; window.removeEventListener("keydown", onKey, true); }
    window.addEventListener("keydown", onKey, true);

    render();
    return {
      update(next) {
        Object.assign(state, next);
        // keep the user's choices for items that still exist, add defaults for new ones
        const keep = new Set([...selected]);
        selected.clear(); defaults.clear();
        for (const it of state.items) {
          if (it.selected) defaults.add(it.id);
          if (it.selected || (next.preserve && keep.has(it.id))) selected.add(it.id);
        }
        render();
      },
      isOpen: () => !!layer.innerHTML,
    };
  }

  // ---------------------------------------------------------------- shared check
  // Values the user already saw and chose to keep (pasted original, or left unticked).
  // They are not flagged again in this tab, so there are no double warnings.
  const approvedValues = new Set();
  const norm = (s) => String(s).replace(/\s+/g, " ").trim().toLowerCase();
  const hasOurPlaceholders = (text) => Object.keys(mapping).some((ph) => text.includes(ph));

  // Values the user chose to keep in the CURRENT message. Cleared as soon as that
  // message is sent, so a later message mentioning them is warned about again.
  function rememberApproved(items, selectedIds) {
    for (const it of items) if (!selectedIds.includes(it.id)) approvedValues.add(norm(it.value));
  }

  function dropApproved(items) {
    const kept = items.filter((it) => !approvedValues.has(norm(it.value)));
    kept.forEach((it, i) => (it.id = i));
    return kept;
  }

  /**
   * runCheck(text, kind) runs the instant rules, then the local AI, shows the
   * warning if needed, and resolves with what the user decided:
   *   { decision: "auto_safe" | "redacted" | "original" | "cancel", text, count, note }
   * kind is "paste" or "send" (only used for the log).
   */
  function runCheck(text, kind) {
    return new Promise(async (resolve) => {
      const t0 = performance.now();
      const ruleItems = dropApproved(SafeToPaste.scan(text, { keywords: settings.keywords || [] })
        .map((f) => ({ ...f, source: "rule", selected: true, note: "" })));

      let modal = null, modalOpenedAt = 0, decided = false, analysis = null;

      const finish = async (decision, ids = [], extra = {}) => {
        if (decided) return;
        decided = true;
        toast("");
        const items = (analysis && analysis.items) || ruleItems;
        let out = text;
        if (decision === "redacted") {
          // apply the placeholders the user picked in the dropdowns
          const picks = extra.picks || {};
          const withPicks = items.map((i) => (picks[i.id] ? { ...i, placeholder: picks[i.id] } : i));
          const red = await send({ type: "redact", text, items: withPicks, selectedIds: ids, conv });
          if (red) { mapping = red.mapping; out = red.text; }
          else {
            // background unavailable: redact here (mapping kept in this tab's memory only)
            const local = SafeToPaste.applyRedaction(text, withPicks.filter((i) => ids.includes(i.id)), mapping);
            mapping = local.mapping; out = local.text;
          }
          rememberApproved(items, ids);
          updateRestoreButton();
        } else if (decision === "original") {
          rememberApproved(items, []);
        }
        log({
          kind, decision, chars: text.length,
          placeholdersChanged: Object.keys(extra.picks || {}).length,
          ruleItems: ruleItems.length,
          llmItems: analysis ? analysis.items.filter((i) => i.source === "llm").length : 0,
          llmUsed: analysis ? analysis.llmUsed : false,
          flagged: analysis ? analysis.flagged : ruleItems.length > 0,
          itemsShown: extra.shown != null ? extra.shown : 0,
          itemsSelected: ids.length,
          untickedByUser: extra.unticked || 0,
          tickedByUser: extra.ticked || 0,
          analysisMs: analysis ? Math.round(analysis.clientMs) : null,
          msToDecision: modalOpenedAt ? Math.round(performance.now() - modalOpenedAt) : 0,
        });
        resolve({ decision, text: out, count: ids.length, note: extra.note || "" });
      };

      // Rules found something: open the warning right away, AI result fills in after
      if (ruleItems.length) {
        modalOpenedAt = performance.now();
        modal = openModal({ text, items: ruleItems, loading: true, onDecide: finish });
      } else {
        toast(`<div class="spin"></div>Checking with local AI…`);
      }

      const resp = await send({ type: "analyze", text });
      if (decided) return; // user already chose while the AI was thinking
      analysis = resp
        ? { ...resp, clientMs: performance.now() - t0 }
        : { flagged: ruleItems.length > 0, items: ruleItems, llmUsed: false, reason: "", clientMs: performance.now() - t0 };

      // Don't warn twice about things the user already approved in this tab
      const before = analysis.items.length;
      analysis.items = dropApproved(analysis.items);
      if (!analysis.items.length && (before > 0 || hasOurPlaceholders(text))) analysis.flagged = false;

      if (!analysis.flagged) {
        // Nothing sensitive (or the AI cleared a harmless email or phone number)
        const vetoed = analysis.items.some((i) => !i.selected);
        layer.innerHTML = "";
        return finish("auto_safe", [], { note: vetoed ? "✓ Checked: the details found look harmless in context." : "", shown: 0 });
      }

      if (modal && modal.isOpen()) {
        modal.update({ items: analysis.items, loading: false, reason: analysis.reason,
          llmUsed: analysis.llmUsed, llmFlag: analysis.llmFlag, timedOut: analysis.timedOut });
      } else {
        toast("");
        modalOpenedAt = performance.now();
        modal = openModal({ text, items: analysis.items, loading: false, reason: analysis.reason,
          llmUsed: analysis.llmUsed, llmFlag: analysis.llmFlag, timedOut: analysis.timedOut, onDecide: finish });
      }
    });
  }

  // ---------------------------------------------------------------- paste flow
  async function handlePaste(text, el) {
    busy = true;
    try {
      const r = await runCheck(text, "paste");
      if (r.decision === "cancel") { el.focus(); return; }
      insertText(el, r.text);
      if (r.decision === "redacted") toast(`🛡️ ${r.count} item${r.count === 1 ? "" : "s"} hidden. Real values stay on your computer.`, 4000);
      else if (r.note) toast(r.note, 2500);
    } finally {
      busy = false;
    }
  }

  window.addEventListener("paste", (e) => {
    if (bypassNext) return;                 // our own insert
    if (!extensionAlive()) showStaleBanner();
    const el = findEditable(e.target);
    if (!el || el.closest("#safe-to-paste-root")) return;
    const text = e.clipboardData && e.clipboardData.getData("text/plain");
    if (!text || text.trim().length < 8) return;  // tiny pastes go straight through
    e.preventDefault();
    e.stopImmediatePropagation();
    if (busy) return;                        // already checking something
    busy = true;
    // Wait a moment before opening the warning (which takes focus), so a rich
    // editor can finish updating its own cursor position first.
    setTimeout(() => {
      saveSelection();
      handlePaste(text, el).catch((err) => {
        busy = false;
        console.warn("[Safe to Paste] check failed, pasting original", err);
        toast("");
        insertText(el, text);
      });
    }, 30);
  }, true);

  // ---------------------------------------------------------------- send flow (typed text)
  // Pressing Enter or clicking Send checks the whole message first, so typed
  // text is covered too, not just pastes.
  const SEND_BUTTONS = 'button[data-testid="send-button"], #composer-submit-button, ' +
    'button[aria-label="Send message"], button[aria-label="Send Message"], button[aria-label="Send prompt"]';
  let sendBypass = false;       // lets our own re-send through
  let approvedSend = null;      // message text the user already cleared

  const composerText = (el) => (el.tagName === "TEXTAREA" ? el.value : el.innerText);
  // Clicking Send moves focus to the button, so remember the last chat box typed in
  let lastEditable = null;
  window.addEventListener("focusin", (e) => {
    const el = findEditable(e.target);
    if (el && !el.closest("#safe-to-paste-root")) lastEditable = el;
  }, true);
  const findComposer = () => {
    const active = findEditable(document.activeElement);
    if (active) return active;
    if (lastEditable && document.contains(lastEditable)) return lastEditable;
    return document.querySelector('#prompt-textarea, div.ProseMirror[contenteditable="true"], textarea');
  };

  const tick = (ms) => new Promise((r) => setTimeout(r, ms));
  const sameText = (el, text) => norm(composerText(el)) === norm(text);

  // Select everything in the chat box in a way rich editors notice.
  // ChatGPT and Claude use ProseMirror, which keeps its own copy of the cursor
  // and only updates it when it hears about a change. So: select on screen,
  // send it Ctrl+A (Cmd+A on Mac), tell it the selection changed, and wait a moment.
  async function selectAllIn(el) {
    el.focus();
    if (el.tagName === "TEXTAREA") { el.select(); return; }
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", keyCode: 65, which: 65,
      ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true }));
    document.dispatchEvent(new Event("selectionchange"));
    await tick(60);
  }

  /**
   * Replace everything in the chat box with new text, then CHECK that it worked.
   * Returns true if the box now holds exactly the new text.
   * A security tool must never fail silently, so if both methods fail we put the
   * safe text on the clipboard and tell the user how to finish by hand.
   */
  async function replaceComposer(el, text) {
    // Method 1: select all, then paste over it
    await selectAllIn(el);
    savedRange = null; // keep the selection we just made
    insertText(el, text);
    await tick(80);
    if (sameText(el, text)) return true;

    // Method 2: select all, delete, then paste into the empty box
    await selectAllIn(el);
    document.execCommand("delete");
    await tick(60);
    if (composerText(el).trim()) {
      // still not empty: remove the contents directly
      if (el.tagName === "TEXTAREA") el.value = "";
      else el.innerHTML = "<p><br></p>";
      el.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await tick(60);
    }
    el.focus();
    insertText(el, text);
    await tick(80);
    if (sameText(el, text)) return true;

    // Last resort: hand it to the user
    try { await navigator.clipboard.writeText(text); } catch (e) { /* clipboard not allowed */ }
    return false;
  }

  // Send the message the way the user tried to
  function triggerSend(el, via) {
    sendBypass = true;
    try {
      if (via === "enter") {
        const ev = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        if (ev.defaultPrevented) return; // the site handled Enter
      }
      const btn = document.querySelector(SEND_BUTTONS);
      if (btn && !btn.disabled) btn.click();
    } finally {
      sendBypass = false;
    }
  }

  async function guardSend(e, el, via) {
    lastSendAt = Date.now();
    const text = composerText(el);
    if (!text || text.trim().length < 3) return;          // empty box: let the site handle it
    if (approvedSend && norm(text) === approvedSend) {     // already cleared, send it
      approvedSend = null;
      approvedValues.clear(); // "Paste original" choices last for one message only
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (busy) return;
    busy = true;
    try {
      const r = await runCheck(text, "send");
      if (r.decision === "cancel") { el.focus(); return; }
      if (r.decision === "redacted") {
        // Swap in the redacted message and let the user look before sending
        const ok = await replaceComposer(el, r.text);
        approvedSend = norm(r.text);
        if (ok) toast(`🛡️ ${r.count} item${r.count === 1 ? "" : "s"} hidden. Check the message, then press Enter to send.`, 5000);
        else {
          const k = /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";
          toast(`⚠️ Couldn't replace the text automatically. The safe version is copied: press ${k}+A, then ${k}+V, then Enter.`, 9000);
        }
        log({ kind: "send", decision: ok ? "replace_ok" : "replace_failed" });
        return;
      }
      approvedSend = norm(text);
      if (r.note) toast(r.note, 2500);
      triggerSend(el, via);
      approvedValues.clear(); // message sent: the next one is checked from scratch
    } catch (err) {
      console.warn("[Safe to Paste] send check failed", err);
      toast("Check failed. Press Enter again to send without checking.", 4000);
      approvedSend = norm(text);
    } finally {
      busy = false;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (sendBypass || settings.checkOnSend === false) return;
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;   // Shift+Enter is a new line
    if (layer.innerHTML) return;                                     // our warning is open
    const el = findEditable(e.target);
    if (!el || el.closest("#safe-to-paste-root")) return;
    guardSend(e, el, "enter");
  }, true);

  window.addEventListener("click", (e) => {
    if (sendBypass || settings.checkOnSend === false) return;
    const btn = e.target && e.target.closest && e.target.closest(SEND_BUTTONS);
    if (!btn) return;
    const el = findComposer();
    if (!el) return;
    guardSend(e, el, "button");
  }, true);

  // ---------------------------------------------------------------- restore
  function restorable() {
    return Object.keys(mapping).filter((ph) => !SafeToPaste.NEVER_RESTORE.test(ph));
  }

  // Text nodes we changed, so "Hide real names" can put the placeholders back
  let restoredNodes = []; // [{ node, hidden: text with placeholders, shown: text with real values }]
  const namesShown = () => restoredNodes.some((r) => r.node.isConnected && r.node.nodeValue === r.shown);

  // Are there placeholders on screen that could still be shown as real names?
  function pendingPlaceholders() {
    const phs = restorable();
    if (!phs.length) return false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!phs.some((ph) => n.nodeValue.includes(ph))) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p || p.closest("#safe-to-paste-root") || findEditable(p)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    return !!walker.nextNode();
  }

  // "Hide" only when names are showing and nothing is left to reveal
  const shouldOfferHide = () => namesShown() && !pendingPlaceholders();

  let lastButton = "";
  function updateRestoreButton() {
    const n = restorable().length;
    const html = !n ? ""
      : shouldOfferHide()
        ? `<button class="restore" id="rb">🙈 Hide real names</button>`
        : `<button class="restore" id="rb">↺ Show real names (${n})</button>`;
    if (html === lastButton && restoreBox.innerHTML) return;
    lastButton = html;
    restoreBox.innerHTML = html;
    const b = root.getElementById("rb");
    if (b) b.onclick = () => (shouldOfferHide() ? hideNames() : restorePage());
  }
  // keep the label right as new AI replies (with placeholders) arrive
  setInterval(() => { if (Object.keys(mapping).length) updateRestoreButton(); }, 1500);

  // Swap placeholders back to real values in the AI's replies, on this screen only
  function restorePage() {
    const re = /\[[A-Z_]+_\d+\]/;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!re.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p || p.closest("#safe-to-paste-root") || findEditable(p)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    restoredNodes = restoredNodes.filter((r) => r.node.isConnected && r.node.nodeValue === r.shown);
    let count = 0;
    for (const n of nodes) {
      const hidden = n.nodeValue;
      const shown = SafeToPaste.restore(hidden, mapping);
      if (shown !== hidden) { n.nodeValue = shown; restoredNodes.push({ node: n, hidden, shown }); count++; }
    }
    toast(count ? `↺ Real names shown on your screen only. The AI still only has placeholders.`
      : `No placeholders found on the page yet.`, 3500);
    log({ decision: "restore", restoredNodes: count });
    updateRestoreButton();
  }

  // Put the placeholders back on screen (for screen sharing or presenting)
  function hideNames() {
    let count = 0;
    for (const r of restoredNodes) {
      if (r.node.isConnected && r.node.nodeValue === r.shown) { r.node.nodeValue = r.hidden; count++; }
    }
    restoredNodes = [];
    toast(count ? "🙈 Real names hidden again." : "Nothing to hide.", 2500);
    log({ decision: "hide_again", hiddenNodes: count });
    updateRestoreButton();
  }
})();
