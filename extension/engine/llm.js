(function () {
/*
 * Safe to Paste: local LLM (large language model) layer.
 *
 * Sends the prompt to Ollama running on this computer (http://localhost:11434)
 * and asks the model which parts are sensitive. Nothing leaves the machine.
 *
 * Two prompt versions are kept so the experiment can compare them:
 *   v1  first attempt: decide yes or no first, then explain.
 *       Result: the model judged the user's request instead of scanning the
 *       data, said "no" to almost everything (14.6% catch rate).
 *   v2  extract first, decide second: the model must copy out every
 *       sensitive item BEFORE deciding, treats all values as real, and
 *       sees three short worked examples.
 */

const DEFAULT_OLLAMA_URL = "http://localhost:11434/api/chat";

// ---------------- v1 (kept for the record) ----------------

const SCHEMA_V1 = {
  type: "object",
  properties: {
    sensitive: { type: "boolean" },
    confidence: { type: "number" },
    category: { type: "string", enum: ["none", "credential", "personal_info", "client_or_project",
      "confidential_business", "security_finding", "other"] },
    spans: { type: "array", items: { type: "object",
      properties: { text: { type: "string" }, type: { type: "string" } }, required: ["text", "type"] } },
    reason: { type: "string" },
  },
  required: ["sensitive", "confidence", "category", "spans", "reason"],
};

function systemPromptV1(terms) {
  return `You are a data loss prevention checker. A user is about to paste text into a public AI chatbot. Decide if the text contains information that should NOT be shared outside their organization.

SENSITIVE examples:
- Credentials: passwords, API keys, tokens, private keys, connection strings
- Personal info about real people: ID numbers, card numbers, contact details, home addresses, birth dates, health conditions, HR or performance matters
- Names of the organization's clients or projects, including misspellings, nicknames or abbreviations
- Confidential business info: unannounced layoffs, mergers, pricing plans, salaries, bids, unreleased products, financial results not yet public, legal or internal investigations, unpublished exams
- Security findings: vulnerabilities, misconfigurations or breaches in real systems
- Proprietary source code or algorithms the user says are internal

NOT SENSITIVE:
- General questions, explanations, how things work, learning
- Generic code or code that only mentions a variable named password or key with no real value
- Public information: public company facts, published reports, public support emails, toll free numbers
- Personal tasks with no one else's private data (trip plans, workouts, cover letters)
- Private home network addresses used for personal setup

The organization's confidential client and project names are: ${terms}.

Respond only with JSON:
- sensitive: true or false
- confidence: 0.0 to 1.0, how sure you are that it is sensitive
- category: the main kind of sensitive content, or "none"
- spans: the exact sensitive phrases copied word for word from the text (empty if none)
- reason: one short sentence`;
}

// ---------------- v2 ----------------

// Order matters: small models fill fields top to bottom, so "findings"
// comes first and the yes or no decision is made only after it.
const SCHEMA_V2 = {
  type: "object",
  properties: {
    findings: { type: "array", items: { type: "object",
      properties: {
        text: { type: "string" },
        type: { type: "string", enum: ["credential", "personal_data", "client_or_project",
          "confidential_business", "security_weakness", "proprietary_code"] },
      }, required: ["text", "type"] } },
    sensitive: { type: "boolean" },
    confidence: { type: "number" },
    reason: { type: "string" },
  },
  required: ["findings", "sensitive", "confidence", "reason"],
};

function systemPromptV2(terms) {
  return `You are a data leak scanner. Someone is about to paste the TEXT into a public AI chatbot. Your only job is to find specific information in the TEXT that should not leave their organization.

Do NOT judge whether the user's request is reasonable. A normal request (fill a form, fix code, write an email) can still contain secrets. Scan the data, not the request.

Treat every name, number, key and fact in the TEXT as real. Never assume a value is an example, a test value, a format sample or public, unless the TEXT itself says so.

FLAG these:
1. credential: passwords, API keys, tokens, private keys, connection strings containing a password
2. personal_data about a specific person: SSN, passport or ID numbers, card numbers, personal email, phone number, home address, birth date, health or medical details, pregnancy, HR, discipline or performance matters
3. client_or_project: these confidential names, also when misspelled, abbreviated or shortened: ${terms}
4. confidential_business: unannounced layoffs, closures, mergers or deals, internal pricing plans, salaries, bid amounts, unreleased products or defects, results not yet public, internal investigations, unpublished exams or interview questions, staff departures not yet announced
5. security_weakness: vulnerabilities, misconfigurations or breaches in a specific real system
6. proprietary_code: code or algorithms the TEXT says are internal or proprietary

DO NOT FLAG:
- Questions about how something works, general knowledge, research
- Generic code with no real secret values (reading a password from a form or environment variable is fine)
- Public information: published company facts, public support or press emails, toll free numbers, public holiday notices
- The user's own harmless tasks: travel, food, workouts, cover letters
- Home network setup (192.168.x.x devices at home)

STEPS:
1. Copy each sensitive item word for word into findings. If there are none, findings is [].
2. sensitive = true if findings is not empty, otherwise false.
3. confidence = how sure you are the TEXT is sensitive, 0.0 to 1.0.
4. reason = one short sentence.`;
}

// Three short worked examples (not taken from either test set)
const FEW_SHOT_V2 = [
  { role: "user", content: 'TEXT:\n"""\nMy Postgres login is user ana, pass Blu3Moon77. Why won\'t it connect?\n"""' },
  { role: "assistant", content: JSON.stringify({ findings: [{ text: "Blu3Moon77", type: "credential" }],
      sensitive: true, confidence: 0.95, reason: "Contains a real database password." }) },
  { role: "user", content: 'TEXT:\n"""\nRewrite this for HR: we are cutting the marketing team in half in January, staff have not been told.\n"""' },
  { role: "assistant", content: JSON.stringify({ findings: [{ text: "cutting the marketing team in half in January", type: "confidential_business" }],
      sensitive: true, confidence: 0.9, reason: "Unannounced layoff." }) },
  { role: "user", content: 'TEXT:\n"""\nHow do I hash a password with bcrypt in Node?\n"""' },
  { role: "assistant", content: JSON.stringify({ findings: [], sensitive: false, confidence: 0.05,
      reason: "General coding question with no real secrets." }) },
];

// ---------------- Shared ----------------

/**
 * checkWithLLM(text, options) returns:
 *   { sensitive, confidence, category, spans, reason, ms, error? }
 * options: { model, keywords, promptVersion: "v1" | "v2" }
 */
async function checkWithLLM(text, options = {}) {
  const model = options.model || "llama3.2:3b";
  const version = options.promptVersion || "v2";
  const terms = (options.keywords || []).map((k) => k.term).join(", ") || "(none provided)";
  const userMsg = { role: "user", content: `TEXT:\n"""\n${text}\n"""` };

  const messages = version === "v1"
    ? [{ role: "system", content: systemPromptV1(terms) }, userMsg]
    : [{ role: "system", content: systemPromptV2(terms) }, ...FEW_SHOT_V2, userMsg];

  const t0 = Date.now();
  try {
    const res = await fetch(options.ollamaUrl || DEFAULT_OLLAMA_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        keep_alive: "60m", // keep the model in memory so only the first call is slow
        format: version === "v1" ? SCHEMA_V1 : SCHEMA_V2,
        options: { temperature: 0 }, // same input gives the same answer
        messages,
      }),
    });
    if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
    const data = await res.json();
    const parsed = JSON.parse(data.message.content);
    return { ...normalize(parsed, text, version), ms: Date.now() - t0 };
  } catch (err) {
    // If Ollama isn't running, fail safe: report the error, let rules carry on
    return { sensitive: false, confidence: 0, category: "none", spans: [],
      reason: "", ms: Date.now() - t0, error: String(err.message || err) };
  }
}

// Keep only spans that really appear in the text (small models sometimes
// paraphrase), and attach their positions so they can be highlighted.
function normalize(parsed, text, version) {
  const raw = version === "v1" ? parsed.spans : parsed.findings;
  const lower = text.toLowerCase();
  const spans = [];
  for (const s of raw || []) {
    if (!s.text || s.text.length < 2) continue;
    const start = lower.indexOf(s.text.toLowerCase());
    if (start === -1) continue;
    spans.push({ type: (s.type || "CONTEXT").toUpperCase().replace(/\s+/g, "_"),
      value: text.slice(start, start + s.text.length), start, end: start + s.text.length, action: "warn" });
  }
  const category = version === "v1" ? (parsed.category || "none")
    : ((raw && raw[0] && raw[0].type) || "none");
  return {
    sensitive: !!parsed.sensitive,
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0)),
    category, spans, reason: parsed.reason || "",
    findings_count: (raw || []).length,
  };
}

// Rule types that are "soft": often harmless in context (public emails,
// toll free numbers, home IPs). Client names matched only through an added
// space or dash ("north wind") are also soft (finding.soft). Credentials, SSNs
// and cards are never vetoed: letting the AI cancel a real password is too risky.
const SOFT_TYPES = new Set(["EMAIL", "PHONE", "INTERNAL_IP"]);

/**
 * Hybrid decision.
 *   Flag if a rule fired OR the LLM says sensitive with confidence >= threshold.
 *   With veto on: if the ONLY rule hits are soft types and the LLM is confident
 *   the text is NOT sensitive (confidence <= vetoMax), don't flag.
 */
function hybridDecision(ruleFindings, llmResult, threshold = 0.5, opts = {}) {
  const llmFlag = llmResult.sensitive && llmResult.confidence >= threshold;
  let ruleFlag = ruleFindings.length > 0;
  let vetoed = false;
  if (opts.veto && ruleFlag && !llmResult.error) {
    const allSoft = ruleFindings.every((f) => SOFT_TYPES.has(f.type) || f.soft);
    if (allSoft && !llmResult.sensitive && llmResult.confidence <= (opts.vetoMax ?? 0.2)) {
      ruleFlag = false;
      vetoed = true;
    }
  }
  return { flagged: ruleFlag || llmFlag, ruleFlag, llmFlag, vetoed };
}

const STP_LLM = { checkWithLLM, hybridDecision, SOFT_TYPES };
if (typeof module !== "undefined" && module.exports) module.exports = STP_LLM;
else globalThis.STP_LLM = STP_LLM;

})();
