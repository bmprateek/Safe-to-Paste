# 🛡️ Safe to Paste

**A Chrome extension that catches sensitive data before you paste it into AI chatbots, using an AI model that runs entirely on your own computer.**

People paste client names, passwords, API keys, personal details and confidential plans into ChatGPT and Claude every day. Big companies have Data Loss Prevention (DLP) tools to stop this; students, small teams and startups don't. Safe to Paste checks every paste and every message before it is sent, shows what it found, and swaps sensitive items for placeholders like `[CLIENT_1]` so the AI can still help.

- **Private by design:** detection runs on your machine (pattern rules plus a local AI model through Ollama). Nothing is sent anywhere to be checked.
- **Two layers:** pattern rules catch things with a fixed shape instantly (keys, SSNs, cards, emails). The local AI catches meaning (unannounced layoffs, salaries, unreleased products, misspelled client names).
- **You stay in control:** a warning shows each item with a tick box and a placeholder dropdown, plus a live preview of exactly what the AI will receive.
- **Restore:** a "Show real names" button puts real values back into the AI's reply, on your screen only. Passwords and keys are never shown again.
- **Works without the AI too:** if Ollama isn't running, the pattern rules still protect you.

Works with **Google Chrome** (also Edge and Brave) on **Windows and macOS**, on **chatgpt.com** and **claude.ai**.

---

## Requirements

| | Needed |
|---|---|
| Browser | Google Chrome (also Edge or Brave) |
| Windows | Windows 10 (22H2) or 11, any processor from the last ~10 years (AVX2) |
| Mac | macOS 14 Sonoma or newer; Apple M1 or newer is fast, Intel Macs are slower |
| Memory | 16 GB recommended; with 8 GB use the small model (see step 2) |
| Disk | About 2 GB free |

Can't run the local AI (older Mac, locked-down work laptop, Chromebook)? The extension still works with pattern rules only, which catch about half of sensitive prompts instead of over 90%. Note: the 96% result was measured with the 3B model; the small 1B model is faster but less accurate.

---

## Install (about 10 minutes)

### Step 1: Download this project

Go to **[github.com/bmprateek/Safe-to-Paste](https://github.com/bmprateek/Safe-to-Paste)**, click the green **Code** button, then **Download ZIP**. Unzip it somewhere easy to find, for example your Documents folder. You should end up with a folder called `Safe-to-Paste-main`.

(Or, if you use git: `git clone https://github.com/bmprateek/Safe-to-Paste.git`, which gives you a folder called `Safe-to-Paste`.)

### Step 2: Set up the local AI (Ollama)

This installs Ollama if needed, allows the extension to talk to it, and downloads the model (about 2 GB).

**Windows**
1. Open the unzipped `Safe-to-Paste-main` folder in File Explorer.
2. Click the address bar, type `powershell` and press Enter. A PowerShell window opens in that folder.
3. Paste this and press Enter:
   ```
   powershell -ExecutionPolicy Bypass -File .\setup\setup-windows.ps1
   ```
4. Wait until you see **All done**. Green **OK** lines mean each step worked.

**macOS**
1. If you don't have Ollama yet: download it from [ollama.com/download](https://ollama.com/download/mac), drag it into Applications, and open it once.
2. Open **Terminal** (press Cmd+Space, type `Terminal`, press Enter).
3. Type `cd ` (with a space), drag the unzipped `Safe-to-Paste-main` folder into the Terminal window, and press Enter.
4. Paste this and press Enter:
   ```
   bash setup/setup-mac.sh
   ```
5. Wait until you see **All done**.

> **Older or low-memory computer (8 GB RAM or less)?** Use the smaller model:
> Windows: `powershell -ExecutionPolicy Bypass -File .\setup\setup-windows.ps1 -Model llama3.2:1b`
> Mac: `MODEL=llama3.2:1b bash setup/setup-mac.sh`
> Then, in the extension's Settings (step 4), change **Model** to `llama3.2:1b`.

### Step 3: Load the extension in Chrome

1. In Chrome, go to `chrome://extensions`
2. Turn on **Developer mode** (switch at the top right)
3. Click **Load unpacked**
4. Select the **`extension`** folder inside `Safe-to-Paste-main` (not the main folder itself)
5. Click the puzzle piece icon in Chrome's toolbar and **pin** Safe to Paste

### Step 4: Check it's connected

Click the 🛡️ Safe to Paste icon.

| You see | Meaning |
|---|---|
| 🟢 **Local AI connected** | All set |
| 🔴 **Ollama is not running** | Open the Ollama app (Windows: Start menu; Mac: Applications) |
| 🔴 **blocks extensions** | Restart your computer once, or see Troubleshooting |
| 🔴 **Model not found** | Run the setup script again |

### Step 5: Try it

Open [chatgpt.com](https://chatgpt.com) (refresh the tab if it was already open) and paste:
```
North Wind Traders will miss their Q3 targets. Draft a note to Sarah Kim (sarah.kim@gmail.com) about it.
```
You should see the warning. See **[TESTING.md](TESTING.md)** for the full set of test prompts.

---

## How to use it

- **Paste or type as usual.** Pastes are checked right away; typed messages are checked when you press Enter or click Send.
- **The warning** lists each item found. Ticked items are hidden. Names are ticked by default; whole confidential sentences are shown unticked for you to decide.
- **Placeholder dropdown:** each hidden item gets a placeholder. The default is the number already used for that name in this chat, otherwise the lowest free number. You can change it; each option shows what that number already stands for.
- **Buttons:** *Hide and paste* (recommended), *Paste original*, or *Cancel* (Esc).
- **Typed messages:** after hiding, the message box shows the safe version. Check it, then press Enter again to send.
- **Show real names:** after the AI replies, click the blue button at the bottom right to see real names in the reply. This changes only your screen; the AI still only has placeholders.
- **Settings** (extension icon > Settings): your confidential client and project names, turning the local AI on or off, checking typed messages on Send, and the usage log.

### Your client and project names

Open Settings and list one per line, `Name | CLIENT` or `Name | PROJECT`. The examples (Northwind, Contoso, Fabrikam, Project Falcon, Halcyon) are fake names used by the test prompts. The local AI also catches misspellings and short forms of these.

---

## Troubleshooting

**"Ollama blocks extensions" after running setup**
An old Ollama process is still running with the old settings. Restart the computer, or start Ollama manually and keep the window open:
- Windows (PowerShell): `$env:OLLAMA_ORIGINS="chrome-extension://*"; ollama serve`
- Mac (Terminal): first stop every Ollama process with `pkill -i -f ollama` (quitting from the menu bar alone is not always enough; the app restarts its server with the old settings), then run `OLLAMA_ORIGINS="chrome-extension://*" ollama serve` and keep that window open

**"address already in use" on Mac**
Ollama is already running. Stop it fully with `pkill -i -f ollama`, wait a few seconds, then try again.

**Red banner "Safe to Paste was updated or restarted"**
The extension was reloaded while ChatGPT was open. Refresh the page (F5 / Cmd+R).

**Nothing happens when I paste**
Refresh the ChatGPT tab. Very short pastes (under 8 characters) are skipped on purpose.

**Slow warnings**
The first check after starting your computer loads the model (5 to 30 seconds). After that it should take about half a second. On slow machines use the 1B model (see step 2).

**Windows says scripts are disabled**
Use the exact command in step 2; `-ExecutionPolicy Bypass` allows just this one script to run.

---

## Known limits (MVP)

- Needs Ollama for the context-aware layer. Without it, pattern rules still run (54% of sensitive prompts caught vs 96% with the local AI, see results below).
- Small local models make mistakes: a few confidential prompts are missed, and questions that only *mention* sensitive topics are sometimes flagged.
- "Show real names" changes only what's on your screen; if the site redraws the page, click it again.
- Typed text is checked only when you press Enter or click Send, not while typing.
- Loaded as an unpacked developer extension; not yet in the Chrome Web Store.

**Roadmap:** company-wide deployment (IT pushes the extension and model centrally, or hosts one private model on the company network so laptops install nothing), a one-click installer for individuals, and an in-browser model option that needs no install.

---

## Results

We tested detection on a labeled set of 70 prompts (48 sensitive, 22 harmless, all fake data), then on 31 unseen holdout prompts that were never used for tuning.

| Version | Catch rate | False alarms |
|---|---|---|
| Rules only (baseline) | 54.2% | 18.2% |
| Local AI, first prompt (v1) | 14.6% | 0.0% |
| Local AI, improved prompt (v2) | 95.8% | 9.1% |
| **Final: rules + local AI + veto** | **95.8%** | **13.6%** |
| **Final, unseen holdout set** | **90.5%** | **10.0%** |

Confidential content with no fixed pattern (layoffs, salaries, unreleased products): **0 of 14 caught by rules, 12 of 14 by the final system.** Typical check time: about 0.4 seconds.

Full write-up: **[RESULTS_SUMMARY.md](RESULTS_SUMMARY.md)**.

### Reproduce the experiment

Requires Node.js 18+ and Ollama with the model pulled. From this folder:

```
node eval/run_eval.js                          # baseline, rules only
node eval/run_compare.js --prompt=v1           # first prompt
node eval/run_compare.js                       # improved prompt (v2), main set
node eval/run_compare.js --preredact           # with the speed fix
node eval/run_compare.js --set=holdout         # final score on unseen prompts
node eval/demo_pipeline.js                     # end to end demo: detect, redact, restore
```

Results are written to `results/`. The answer-usefulness study (blank `[REDACTED]` vs typed placeholders, rated by testers) is in `eval/make_usefulness_kit.js` and `eval/score_usefulness.js`.

---

## Project layout

```
extension/        Chrome extension (load this folder in Chrome)
  content.js      runs on chatgpt.com / claude.ai: catches paste and send, shows the warning
  background.js   calls the local AI (Ollama) on localhost
  engine/         copy of the detection engine used by the extension
engine/           detection engine: rules (detector.js), local AI (llm.js), full pipeline (pipeline.js)
eval/             test sets and experiment scripts
results/          experiment outputs
setup/            one-command Ollama setup for Windows and macOS
sync_engine.js    copies engine/ into extension/engine after changes
```

## Privacy

- Text is analyzed only on your computer (rules in the browser, AI through Ollama on `localhost`).
- Real values behind placeholders are kept in browser memory for the current session only and cleared when the tab or browser closes.
- The optional usage log stores counts, choices and timings, **never the text you paste**.
