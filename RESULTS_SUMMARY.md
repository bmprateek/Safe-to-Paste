# Safe to Paste: Experiment Results

All detection runs use the same labeled test sets, all with fake data. Model: Llama 3.2 3B running locally through Ollama. Nothing leaves the machine.

## Test sets

| Set | Prompts | Sensitive | Harmless | Used for |
|---|---|---|---|---|
| Main | 70 | 48 | 22 | Development and tuning |
| Holdout | 31 | 21 | 10 | Final score only, never tuned on |

Categories: secrets, personal data (PII, personally identifiable information), client and project names, contextual (confidential meaning with no fixed pattern), and harmless prompts (including tricky ones that mention passwords or SSN formats).

Metrics:
- **Catch rate:** share of sensitive prompts we warned about (higher is better)
- **False alarm rate:** share of harmless prompts we wrongly warned about (lower is better)
- **Precision:** share of our warnings that were correct

## Headline

| | Catch rate | False alarms |
|---|---|---|
| Baseline (rules only), main set | 54.2% | 18.2% |
| **Final (hybrid + veto), main set** | **95.8%** | **13.6%** |
| **Final (hybrid + veto), holdout set** | **90.5%** | **10.0%** |

Contextual leaks (layoffs, salaries, unreleased products, breaches): **0 of 14 caught by rules, 12 of 14 by the final system.** On the holdout set: 0 of 7 vs 6 of 7.

## Iteration story (main set)

| Version | What changed | Catch | False alarms | Precision |
|---|---|---|---|---|
| v0 Rules only | Regex patterns + client keyword list | 54.2% | 18.2% | 86.7% |
| v1 LLM only, first prompt | Model decides yes or no first, then explains | 14.6% | 0.0% | 100% |
| v2 LLM only, improved prompt | Extract items first, decide second; scan data not request; treat values as real; 3 examples | 95.8% | 9.1% | 95.8% |
| v2 Rules + LLM | Warn if either says sensitive | 95.8% | 27.3% | 88.5% |
| **v2 Hybrid + veto (final)** | LLM may cancel soft rule alarms (email, phone, home IP) when confident; never passwords, keys, SSNs or cards | **95.8%** | **13.6%** | **93.9%** |

### Why v1 failed (key learning)
The first prompt caught only 15%. It said "no sensitive information" even for an SSN, a credit card and AWS keys. Reading its answers showed three causes:
1. It judged whether the **request** was reasonable ("help me fill a W-4") instead of scanning the **data** inside it.
2. It had to answer yes or no before listing evidence, so it committed to "no" too early.
3. It assumed values were examples or public.

Same model, rewritten instructions: 15% became 96%.

## By category (main set)

| Category | Rules only | Final (hybrid + veto) |
|---|---|---|
| Secrets | 11/12 | 12/12 |
| Personal data | 10/14 | 14/14 |
| Client and project names | 5/8 | 8/8 |
| Contextual | 0/14 | 12/14 |
| Harmless, wrongly flagged | 4/22 | 3/22 |

## Holdout set (unseen prompts, final score)

| Version | Catch | False alarms | Precision |
|---|---|---|---|
| Rules only | 38.1% | 20.0% | 80.0% |
| LLM only (v2) | 90.5% | 10.0% | 95.0% |
| Rules + LLM | 90.5% | 30.0% | 86.4% |
| **Hybrid + veto (final)** | **90.5%** | **10.0%** | **95.0%** |

The final system held up on prompts it was never tuned on (95.8% main vs 90.5% holdout). Rules alone dropped further on new wording (54.2% vs 38.1%), which shows pattern rules generalize worse than the model.

## Speed

| Setup | Average | Median | Slowest 5% (p95) |
|---|---|---|---|
| Rules | under 0.1 ms | | |
| LLM, full text | 1,820 ms | 403 ms | 6,676 ms |
| **LLM, hard secrets pre-redacted (final)** | **405 ms** | **372 ms** | **772 ms** |

Slow cases were prompts where the model copied long items (a whole SSH key) back out. Swapping keys, SSNs and cards for short tags **before** the LLM sees them made the slowest cases about 8.6x faster with no loss in catch rate. It is also safer: the model never sees the real secret.

Note: with pre-redaction, main set false alarms read 18.2% instead of 13.6%. The difference is a single prompt (B19, a toll free number) whose input was identical in both runs. The model answered differently on the same input, which is run to run variation in the model, not an effect of the change.

## Remaining errors (honest limits)

Missed (final system):
- A confidential bid amount and an unpublished exam (model called them "public")
- An unknown misspelled client name not in the keyword list (holdout)
- Unpublished interview questions (holdout)

False alarms:
- Questions that mention sensitive topics without containing data ("what format is an SSN", "how do I store API keys")
- Code that reads a password from a form (`password = request.form.get(...)`); kept on purpose, since passwords are never vetoed

## Design decisions backed by the data

1. **Hybrid, not LLM only:** rules are instant, give exact positions for redaction, and keep working if the model is unavailable or the device is weak (graceful fallback to rules only).
2. **Veto only for soft types:** it removed rule false alarms (public support email, toll free number, home router IP) without ever cancelling a real sensitive prompt. Credentials, SSNs and cards can never be vetoed.
3. **Redaction policy:** rule finds and known client names (including typos like "Fabrikm" or "North Wind Traders") are replaced automatically with typed placeholders ([CLIENT_1], [EMAIL_1]). Unknown names and confidential sentences are suggested, and the user decides, so meaning is never silently changed.
4. **Restore:** placeholders in the AI's reply are swapped back locally. Credentials are never restored.

## Still to come
- Answer usefulness test: blank [REDACTED] vs typed placeholders, rated 1 to 5 by testers using real ChatGPT answers
- User testing of the Chrome extension: time to complete, redaction accepted vs bypassed
