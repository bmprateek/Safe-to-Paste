(function () {
/*
 * Safe to Paste: baseline detector (rules only, no AI).
 *
 * What it does:
 *   1. scan(text)    finds sensitive items using regex (regular expression) rules
 *                    plus a custom keyword list (client names, codenames).
 *   2. redact(text)  swaps each item for a typed placeholder like [CLIENT_1]
 *                    and returns a mapping kept on the user's machine.
 *   3. restore(text) puts the real values back into the AI's reply.
 *
 * Written in plain JavaScript so the same file runs in Node (for testing)
 * and inside the Chrome extension later.
 */

// ---------- Helpers ----------

// Luhn check: the checksum every real credit card number passes.
// Cuts false alarms on random long numbers (order IDs, tracking numbers).
function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = parseInt(digits[i], 10);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

// SSNs (Social Security Numbers) never start with 000, 666 or 9xx.
function ssnValid(match) {
  const area = match.slice(0, 3);
  return area !== "000" && area !== "666" && area[0] !== "9";
}

// Build the pattern for one keyword: its letters and digits in order, with an
// optional separator (space, dash, dot, underscore) allowed between any two.
function keywordRegex(term) {
  const chars = [...String(term).replace(/[\s\-_.]+/g, "")];
  if (chars.length < 2) return null;
  const body = chars.map(escapeRegex).join("[\\s\\-_.]?");
  return new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, "gi");
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------- Rules ----------
// Each rule: a type, a pattern, how to handle it, and optional extra checks.
//   action "remove"      secrets the AI never needs (shown as [API_KEY_1])
//   action "mask"        personal identifiers (shown as [SSN_1])
//   action "placeholder" names and identities the AI should still tell apart
// group: which capture group holds the sensitive value (0 = whole match).

const RULES = [
  // Secrets
  { type: "PRIVATE_KEY", action: "remove",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { type: "AWS_ACCESS_KEY", action: "remove", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { type: "GITHUB_TOKEN", action: "remove", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { type: "SLACK_TOKEN", action: "remove", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { type: "STRIPE_KEY", action: "remove", re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { type: "AI_API_KEY", action: "remove", re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { type: "JWT", action: "remove", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { type: "CONNECTION_STRING", action: "remove", group: 1,
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^:\s\/]+:([^@\s]+)@[^\s]+/gi },
  { type: "PASSWORD", action: "remove", group: 1,
    // [A-Za-z0-9]*_? also catches .env style names like DB_PASSWORD or STRIPE_SECRET
    re: /\b(?:[A-Za-z0-9]+_)*(?:password|passwd|pwd|pass|secret|api[_-]?key|token)\b\s*(?:is|=|:)\s*["']?([^\s"',;]{4,})/gi },

  // Personal identifiers
  { type: "SSN", action: "mask", re: /\b\d{3}-\d{2}-\d{4}\b/g, check: ssnValid },
  { type: "CREDIT_CARD", action: "mask", re: /\b(?:\d[ -]?){12,18}\d\b/g,
    check: (m) => { const d = m.replace(/[ -]/g, ""); return d.length >= 13 && d.length <= 19 && luhnValid(d); } },
  { type: "EMAIL", action: "placeholder", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { type: "PHONE", action: "mask",
    re: /(?:\+1[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g },
  { type: "INTERNAL_IP", action: "placeholder",
    re: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g },
];

// ---------- Scan ----------

/**
 * scan(text, options) returns a list of findings:
 *   [{ type, value, start, end, action }]
 * options.keywords: [{ term: "Northwind", type: "CLIENT" }, ...]
 */
function scan(text, options = {}) {
  const findings = [];

  for (const rule of RULES) {
    rule.re.lastIndex = 0; // reset, because /g regexes remember position
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      const g = rule.group || 0;
      const value = m[g];
      if (!value) continue;
      if (rule.check && !rule.check(value)) continue;
      const start = m.index + m[0].indexOf(value);
      findings.push({ type: rule.type, value, start, end: start + value.length, action: rule.action });
    }
  }

  // Custom keywords: whole word, case insensitive, and spaces, dashes, dots or
  // underscores between letters don't matter, so "Northwind" also matches
  // "north wind", "North-Wind" and "NORTH_WIND".
  for (const kw of options.keywords || []) {
    const re = keywordRegex(kw.term);
    if (!re) continue;
    let m;
    const exact = String(kw.term).toLowerCase();
    while ((m = re.exec(text)) !== null) {
      // "soft": matched only thanks to an added space or dash ("north wind" for
      // Northwind). Could be an ordinary phrase, so the local AI may overrule it.
      const soft = m[0].toLowerCase() !== exact;
      findings.push({ type: kw.type || "KEYWORD", value: m[0], start: m.index,
        end: m.index + m[0].length, action: "placeholder", soft });
    }
  }

  // Names from email addresses: "sarah.kim@gmail.com" means "Sarah Kim" is a
  // person, so flag that full name wherever it appears in the text. Works without
  // the AI. Marked soft so the AI can clear it together with a public address.
  for (const e of findings.filter((f) => f.type === "EMAIL")) {
    const parts = e.value.split("@")[0].split(/[._-]+/).map((p) => p.replace(/\d+/g, "")).filter((p) => p.length >= 2);
    if (parts.length < 2) continue; // "mchen@" or "support@": can't tell a name
    const [first, last] = [parts[0], parts[parts.length - 1]];
    for (const [a, b] of [[first, last], [last, first]]) {
      const re = new RegExp(`(?<![A-Za-z])${escapeRegex(a)}\\s+${escapeRegex(b)}(?![A-Za-z])`, "gi");
      let m;
      while ((m = re.exec(text)) !== null) {
        findings.push({ type: "PERSONAL", value: m[0], start: m.index, end: m.index + m[0].length,
          action: "placeholder", soft: true });
      }
    }
  }

  return removeOverlaps(findings);
}

// When two findings overlap, keep only one so we don't redact the same text twice.
// Secrets and identifiers ("remove" and "mask") beat everything else, so a password
// inside user:pass@host is never swallowed by the email rule. Ties go to the longer match.
const PRIORITY = { remove: 3, mask: 2, placeholder: 1 };
function removeOverlaps(findings) {
  const ranked = [...findings].sort((a, b) =>
    PRIORITY[b.action] - PRIORITY[a.action] || (b.end - b.start) - (a.end - a.start));
  const kept = [];
  for (const f of ranked) {
    if (kept.some((k) => f.start < k.end && k.start < f.end)) continue;
    kept.push(f);
  }
  return kept.sort((a, b) => a.start - b.start);
}

// ---------- Redact and restore ----------

/**
 * redact(text, options) returns { text, mapping, findings }
 * The same value always gets the same placeholder, so "Northwind" appearing
 * three times becomes [CLIENT_1] three times.
 */
function redact(text, options = {}) {
  return applyRedaction(text, scan(text, options));
}

/**
 * applyRedaction(text, findings, existing) replaces the given findings (from rules,
 * the LLM, or both) with typed placeholders. Findings must not overlap.
 *   existing: this chat's mapping from earlier pastes ({ "[CLIENT_1]": "Northwind" })
 *   finding.placeholder (optional): the placeholder the user picked in the dropdown
 * Defaults: a value already used in this chat keeps its placeholder; otherwise the
 * lowest free number for its type ([CLIENT_2] if only [CLIENT_1] is taken).
 * Returns { text, mapping, findings, assignments: [{ start, end, placeholder }] }
 */
function applyRedaction(text, findingsIn, existing = {}) {
  const findings = [...findingsIn].sort((a, b) => a.start - b.start);
  const mapping = { ...existing }; // placeholder -> original value
  const byValue = {};              // lower-case value -> placeholder
  const used = {};                 // type -> Set of numbers taken
  const parse = (ph) => { const m = String(ph).match(/^\[([A-Z_]+)_(\d+)\]$/); return m ? { type: m[1], n: Number(m[2]) } : null; };
  const take = (ph) => { const p = parse(ph); if (p) (used[p.type] ||= new Set()).add(p.n); };

  for (const [ph, value] of Object.entries(existing)) { take(ph); byValue[String(value).toLowerCase()] = ph; }
  // Placeholders the user picked are reserved first, so defaults never collide with them
  for (const f of findings) if (f.placeholder) take(f.placeholder);

  const nextFree = (type) => {
    const set = (used[type] ||= new Set());
    let n = 1;
    while (set.has(n)) n++;
    set.add(n);
    return `[${type}_${n}]`;
  };

  let out = "";
  let cursor = 0;
  const assignments = [];
  for (const f of findings) {
    const v = f.value.toLowerCase();
    const ph = f.placeholder || byValue[v] || nextFree(f.type);
    byValue[v] = ph;
    // keep the first spelling seen ("Maria Gonzales", not a later "maria gonzales"),
    // unless the user picked a placeholder that already meant something else
    if (!(ph in mapping) || (f.placeholder && String(mapping[ph]).toLowerCase() !== v)) mapping[ph] = f.value;
    assignments.push({ start: f.start, end: f.end, placeholder: ph });
    out += text.slice(cursor, f.start) + ph;
    cursor = f.end;
  }
  out += text.slice(cursor);
  return { text: out, mapping, findings, assignments };
}

// Placeholder types that are never put back (secrets stay hidden even on screen)
const NEVER_RESTORE = /^\[(PRIVATE_KEY|AWS_ACCESS_KEY|GITHUB_TOKEN|SLACK_TOKEN|STRIPE_KEY|AI_API_KEY|JWT|CONNECTION_STRING|PASSWORD|CREDENTIAL)_/;

// restore(aiReply, mapping) puts real values back. Secrets are never restored.
function restore(text, mapping) {
  let out = text;
  for (const [ph, value] of Object.entries(mapping)) {
    if (NEVER_RESTORE.test(ph)) continue;
    out = out.split(ph).join(value);
  }
  return out;
}

const SafeToPaste = { scan, redact, applyRedaction, restore, removeOverlaps, RULES, NEVER_RESTORE };
// Node (tests) uses module.exports; the browser and the extension use a global
if (typeof module !== "undefined" && module.exports) module.exports = SafeToPaste;
else globalThis.SafeToPaste = SafeToPaste;

})();
