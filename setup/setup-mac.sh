#!/bin/bash
# Safe to Paste: one-command setup for macOS
#
# What it does:
#   1. Checks that Ollama (the free app that runs the AI model on your Mac) is installed
#   2. Lets the Chrome extension talk to Ollama (OLLAMA_ORIGINS), now and after every restart
#   3. Restarts Ollama so the setting takes effect
#   4. Downloads the AI model (about 2 GB, only the first time)
#   5. Checks that everything works
#
# How to run (from the safe-to-paste folder, in Terminal):
#   bash setup/setup-mac.sh
# Smaller model for older or low-memory Macs:
#   MODEL=llama3.2:1b bash setup/setup-mac.sh

MODEL="${MODEL:-llama3.2:3b}"
ORIGINS="chrome-extension://*"

say()  { printf "\n\033[36m==> %s\033[0m\n" "$1"; }
ok()   { printf "    \033[32mOK: %s\033[0m\n" "$1"; }
warn() { printf "    \033[33m%s\033[0m\n" "$1"; }
fail() { printf "\n    \033[31mPROBLEM: %s\033[0m\n" "$1"; exit 1; }

echo "Safe to Paste setup (macOS). Model: $MODEL"

# ---------------------------------------------------------------- 1. Ollama installed?
say "Checking for Ollama"
if [ ! -d "/Applications/Ollama.app" ] && ! command -v ollama >/dev/null 2>&1; then
  warn "Ollama is not installed. Opening the download page."
  warn "Download it, drag Ollama into Applications, open it once, then run this script again."
  open "https://ollama.com/download/mac"
  exit 1
fi
OLLAMA_BIN="$(command -v ollama || true)"
if [ -z "$OLLAMA_BIN" ] && [ -x "/Applications/Ollama.app/Contents/Resources/ollama" ]; then
  OLLAMA_BIN="/Applications/Ollama.app/Contents/Resources/ollama"
fi
[ -n "$OLLAMA_BIN" ] || fail "Found Ollama.app but not its command line tool. Open Ollama once (it offers to install the command line tool), then run this script again."
ok "Ollama found: $OLLAMA_BIN"

# ---------------------------------------------------------------- 2. Allow the extension
say "Allowing the Chrome extension to use Ollama"
launchctl setenv OLLAMA_ORIGINS "$ORIGINS"
# Make it survive restarts: a tiny login item that sets the same value at every login
PLIST="$HOME/Library/LaunchAgents/com.safetopaste.ollama-origins.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.safetopaste.ollama-origins</string>
  <key>ProgramArguments</key>
  <array><string>/bin/launchctl</string><string>setenv</string><string>OLLAMA_ORIGINS</string><string>$ORIGINS</string></array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
EOF
launchctl unload "$PLIST" >/dev/null 2>&1
launchctl load "$PLIST" >/dev/null 2>&1
ok "OLLAMA_ORIGINS set to $ORIGINS (also after restarts)"

# ---------------------------------------------------------------- 3. Restart Ollama with the new setting
say "Restarting Ollama"
# Quit the app AND its background server. Match case-insensitively: the app is
# "Ollama", the server is "ollama serve". If only the server is killed, the app
# restarts it straight away with the OLD settings.
pkill -i -f ollama >/dev/null 2>&1
sleep 3
if pgrep -i -f ollama >/dev/null 2>&1; then
  killall Ollama >/dev/null 2>&1
  pkill -9 -i -f ollama >/dev/null 2>&1
  sleep 2
fi
pgrep -i -f ollama >/dev/null 2>&1 && fail "Could not stop Ollama. Quit it from the menu bar (llama icon > Quit Ollama) and run this script again."
if [ -d "/Applications/Ollama.app" ]; then
  open -a Ollama
else
  OLLAMA_ORIGINS="$ORIGINS" nohup "$OLLAMA_BIN" serve >/dev/null 2>&1 &
fi
up=0
for i in $(seq 1 40); do
  if curl -s -m 2 http://localhost:11434/api/tags >/dev/null; then up=1; break; fi
  sleep 1
done
[ "$up" = "1" ] || fail "Ollama did not start. Open the Ollama app and run this script again."
ok "Ollama is running"

# ---------------------------------------------------------------- 4. Download the model
say "Downloading the AI model $MODEL (about 2 GB the first time; later runs are instant)"
"$OLLAMA_BIN" pull "$MODEL" || fail "Model download failed. Check your internet connection and run this script again."
ok "Model ready"

# ---------------------------------------------------------------- 5. Check the extension will be allowed in
say "Checking that Chrome extensions are allowed"
code=$(curl -s -o /dev/null -w "%{http_code}" -H "Origin: chrome-extension://test" http://localhost:11434/api/tags)
if [ "$code" = "200" ]; then
  ok "Extensions are allowed"
else
  warn "Ollama is still blocking extensions (HTTP $code)."
  warn "Fix: run  pkill -i -f ollama  then run this in Terminal and keep it open:"
  warn "    OLLAMA_ORIGINS=\"chrome-extension://*\" ollama serve"
  exit 1
fi

# ---------------------------------------------------------------- 6. Quick test
say "Asking the model a test question"
start=$(date +%s)
answer=$(curl -s -m 120 http://localhost:11434/api/chat -d "{\"model\":\"$MODEL\",\"stream\":false,\"messages\":[{\"role\":\"user\",\"content\":\"Reply with the single word: ready\"}]}" \
  | sed -n 's/.*"content":"\([^"]*\)".*/\1/p')
end=$(date +%s)
if [ -n "$answer" ]; then ok "Model answered '$answer' in $((end - start)) s (the first answer is always slower)"; else warn "The test question failed, but setup may still be fine. Check the extension's status icon."; fi

printf "\n\033[32mAll done. Next: load the extension in Chrome (see README, step 3).\033[0m\n"
if [ "$MODEL" != "llama3.2:3b" ]; then
  printf "\033[33mYou used %s: open the extension's Settings and set Model to %s.\033[0m\n" "$MODEL" "$MODEL"
fi
