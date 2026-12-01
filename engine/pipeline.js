(function () {
/*
 * Safe to Paste: the full pipeline the extension will call.
 *
 *   analyze(text)  runs rules + local LLM and returns one list of items to
 *                  show the user, each marked as redact-by-default or not.
 *   redactItems()  turns the items the user kept selected into placeholders.
 *   restore()      puts real values back into the AI's reply.
 *
 * Flow inside analyze():
 *   1. Rules scan the text (instant).
 *   2. SPEED FIX: hard secrets the rules found (keys, SSNs, cards, private keys)
 *      are swapped for short tags BEFORE the text goes to the LLM, so the model
 *      never has to copy a 400 character key back out. Soft items (emails,
 *      phones, IPs) are left in so the LLM can still judge them for the veto.
 *   3. The LLM reads the text and returns extra findings with their type.
 *   4. Hybrid + veto decides whether to warn at all.
 *   5. Findings are merged into one list for the popup.
 */

// Node loads the other engine files with require; the extension loads them first as globals
const inNode = typeof module !== "undefined" && module.exports;
const detector = inNode ? require("./detector.js") : globalThis.SafeToPaste;
const { checkWithLLM, hybridDecision, SOFT_TYPES } = inNode ? require("./llm.js") : globalThis.STP_LLM;

// What to do with each kind of LLM finding
//   placeholder + selected: short names and identities, safe to swap automatically
//   selected false:         whole sentences of meaning, user decides
const LLM_POLICY = {
  CLIENT_OR_PROJECT:     { type: "CLIENT", selected: true },
  CREDENTIAL:            { type: "CREDENTIAL", selected: true },
  PERSONAL_DATA:         { type: "PERSONAL", selected: true, maxWords: 6 },
  CONFIDENTIAL_BUSINESS: { type: "CONFIDENTIAL", selected: false },
  SECURITY_WEAKNESS:     { type: "SECURITY", selected: false },
  PROPRIETARY_CODE:      { type: "PROPRIETARY", selected: false },
};

/** Text sent to the LLM, with hard secrets already replaced by tags. */
function buildLlmInput(text, ruleFindings) {
  const hard = ruleFindings.filter((f) => f.action === "remove" || f.action === "mask");
  return detector.applyRedaction(text, hard).text;
}

// Edit distance: how many single letter changes turn a into b ("Fabrikm" -> "Fabrikam" = 1)
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

/**
 * Does an LLM suggested name look like one of the organization's known names?
 * "North Wind Traders" ~ Northwind (contains it), "Fabrikm" ~ Fabrikam (1 typo).
 * Only these are redacted automatically; other suggestions are left for the user,
 * so a phrase like "apartment viewing" is never silently replaced.
 */
const GENERIC = new Set(["project", "client", "team", "group", "inc", "corp", "company", "deal", "account"]);
function matchesKnownTerm(value, keywords) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const words = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !GENERIC.has(w));
  const v = norm(value);
  const candidates = [v, ...words(value)];
  // Allowed typos: 1 for names of 5 to 7 letters, 2 for 8 or more
  const close = (x, t) => x === t ||
    (t.length >= 5 && Math.abs(x.length - t.length) <= 2 && editDistance(x, t) <= (t.length >= 8 ? 2 : 1));
  return (keywords || []).some((k) => {
    const full = norm(k.term);
    if (full.length >= 5 && v.includes(full)) return true;            // "North Wind Traders" contains northwind
    const targets = [full, ...words(k.term)];                         // "Project Falcon" -> also "falcon"
    return candidates.some((x) => targets.some((t) => close(x, t)));
  });
}

/** Find every place a phrase appears (case insensitive). */
function allOccurrences(text, phrase) {
  const out = [];
  const lower = text.toLowerCase();
  const p = phrase.toLowerCase();
  let i = lower.indexOf(p);
  while (i !== -1) {
    out.push(i);
    i = lower.indexOf(p, i + p.length);
  }
  return out;
}

/**
 * analyze(text, options) returns:
 * {
 *   flagged:  should we show a warning at all
 *   items:    [{ id, type, value, start, end, source: "rule"|"llm", selected, note }]
 *   reason:   the LLM's one line explanation
 *   llmUsed:  false if Ollama was unreachable (rules only mode)
 *   ms:       { rules, llm }
 * }
 * options: { keywords, model, promptVersion, threshold, preRedact (default true) }
 */
async function analyze(text, options = {}) {
  const t0 = Date.now();
  const ruleFindings = detector.scan(text, options);
  const rulesMs = Date.now() - t0;

  const llmInput = options.preRedact === false ? text : buildLlmInput(text, ruleFindings);
  const llm = await checkWithLLM(llmInput, options);
  const decision = hybridDecision(ruleFindings, llm, options.threshold ?? 0.5, { veto: true });

  const items = [];

  // Rule items: selected unless the LLM vetoed them as harmless
  for (const f of ruleFindings) {
    items.push({ ...f, source: "rule", selected: !decision.vetoed,
      note: decision.vetoed && SOFT_TYPES.has(f.type) ? "Looks harmless in context" : "" });
  }

  // LLM items: locate each phrase in the ORIGINAL text, skip tags and overlaps
  if (!llm.error) {
    for (const s of llm.spans) {
      if (/^\[[A-Z_]+_\d+\]$/.test(s.value)) continue; // one of our own tags
      const policy = LLM_POLICY[s.type] || { type: "CONFIDENTIAL", selected: false };
      const words = s.value.trim().split(/\s+/).length;
      let selected = policy.selected && (!policy.maxWords || words <= policy.maxWords);
      let note = selected ? "" : "Confidential meaning, your choice";
      if (policy.type === "CLIENT" && !matchesKnownTerm(s.value, options.keywords)) {
        selected = false;
        note = "Possible client or project name, your choice";
      }
      for (const start of allOccurrences(text, s.value)) {
        const end = start + s.value.length;
        // The AI found a longer name around a pattern match ("North Wind Traders"
        // around "North Wind"): keep the longer one so nothing is left visible
        const inside = items.filter((it) => it.source === "rule" && it.start >= start && it.end <= end &&
          (it.end - it.start) < (end - start) && (it.type === "CLIENT" || it.type === "PROJECT") && policy.type === it.type);
        if (inside.length && selected) for (const it of inside) items.splice(items.indexOf(it), 1);
        if (items.some((it) => start < it.end && it.start < end)) continue;
        items.push({ type: policy.type, value: text.slice(start, end), start, end,
          action: selected ? "placeholder" : "warn", source: "llm", selected, note });
      }
    }
  }

  items.sort((a, b) => a.start - b.start);
  items.forEach((it, i) => (it.id = i));

  return {
    flagged: decision.flagged,
    items,
    reason: llm.reason,
    llmFlag: decision.llmFlag, // did the local AI itself think it was sensitive
    llmUsed: !llm.error,
    ms: { rules: rulesMs, llm: llm.ms },
  };
}

/** Redact only the items whose ids are selected. Returns { text, mapping }. */
function redactItems(text, items, selectedIds, existingMapping = {}) {
  const chosen = items.filter((it) => selectedIds.includes(it.id));
  return detector.applyRedaction(text, chosen, existingMapping);
}

const STP_Pipeline = { analyze, redactItems, restore: detector.restore, buildLlmInput, matchesKnownTerm };
if (inNode) module.exports = STP_Pipeline;
else globalThis.STP_Pipeline = STP_Pipeline;

})();
