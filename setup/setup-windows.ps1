# Safe to Paste: one-command setup for Windows
#
# What it does:
#   1. Installs Ollama (the free app that runs the AI model on your own computer) if missing
#   2. Lets the Chrome extension talk to Ollama (sets OLLAMA_ORIGINS, permanently)
#   3. Restarts Ollama so the setting takes effect
#   4. Downloads the AI model (about 2 GB, only the first time)
#   5. Checks that everything works
#
# How to run (from the safe-to-paste folder, in PowerShell):
#   powershell -ExecutionPolicy Bypass -File .\setup\setup-windows.ps1
# Smaller model for older or low-memory laptops:
#   powershell -ExecutionPolicy Bypass -File .\setup\setup-windows.ps1 -Model llama3.2:1b

param([string]$Model = "llama3.2:3b")

function Say($msg)  { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "    OK: $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "    $msg" -ForegroundColor Yellow }
function Fail($msg) { Write-Host "`n    PROBLEM: $msg" -ForegroundColor Red; exit 1 }

Write-Host "Safe to Paste setup (Windows). Model: $Model" -ForegroundColor White

# ---------------------------------------------------------------- 1. Ollama installed?
Say "Checking for Ollama"
$ollama = Get-Command ollama -ErrorAction SilentlyContinue
if (-not $ollama) {
    Warn "Ollama not found. Installing it now (this can take a few minutes)..."
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
    } else {
        Invoke-RestMethod https://ollama.com/install.ps1 | Invoke-Expression
    }
    # Pick up the new PATH in this window
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
    $ollama = Get-Command ollama -ErrorAction SilentlyContinue
    if (-not $ollama) { Fail "Ollama was installed but this window can't see it yet. Close PowerShell, open a new one, and run this script again." }
}
Ok ("Ollama found: " + (& ollama --version 2>$null))

# ---------------------------------------------------------------- 2. Allow the extension
Say "Allowing the Chrome extension to use Ollama"
[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "chrome-extension://*", "User")  # permanent
$env:OLLAMA_ORIGINS = "chrome-extension://*"                                             # this window too
Ok "OLLAMA_ORIGINS set to chrome-extension://*"

# ---------------------------------------------------------------- 3. Restart Ollama with the new setting
Say "Restarting Ollama"
Get-Process *ollama* -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$app = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama app.exe"
if (Test-Path $app) {
    Start-Process $app                                  # tray app; also starts at every login
} else {
    Start-Process ollama -ArgumentList "serve" -WindowStyle Hidden
}
$up = $false
for ($i = 0; $i -lt 40; $i++) {
    try { Invoke-RestMethod http://localhost:11434/api/tags -TimeoutSec 2 | Out-Null; $up = $true; break } catch { Start-Sleep -Seconds 1 }
}
if (-not $up) { Fail "Ollama did not start. Open the Ollama app from the Start menu and run this script again." }
Ok "Ollama is running"

# ---------------------------------------------------------------- 4. Download the model
Say "Downloading the AI model $Model (about 2 GB the first time; later runs are instant)"
& ollama pull $Model
if ($LASTEXITCODE -ne 0) { Fail "Model download failed. Check your internet connection and run this script again." }
Ok "Model ready"

# ---------------------------------------------------------------- 5. Check the extension will be allowed in
Say "Checking that Chrome extensions are allowed"
try {
    $r = Invoke-WebRequest http://localhost:11434/api/tags -Headers @{ Origin = "chrome-extension://test" } -UseBasicParsing -TimeoutSec 5
    if ($r.StatusCode -eq 200) { Ok "Extensions are allowed" }
} catch {
    Warn "Ollama is still blocking extensions. This usually means an old Ollama process survived."
    Warn "Fix: restart your computer, OR run this in PowerShell and keep the window open:"
    Warn '    $env:OLLAMA_ORIGINS="chrome-extension://*"; ollama serve'
    exit 1
}

# ---------------------------------------------------------------- 6. Quick test
Say "Asking the model a test question"
try {
    $body = @{ model = $Model; stream = $false; messages = @(@{ role = "user"; content = "Reply with the single word: ready" }) } | ConvertTo-Json -Depth 4
    $t = Measure-Command { $resp = Invoke-RestMethod http://localhost:11434/api/chat -Method Post -Body $body -ContentType "application/json" -TimeoutSec 120 }
    Ok ("Model answered '" + $resp.message.content.Trim() + "' in " + [math]::Round($t.TotalSeconds, 1) + " s (the first answer is always slower)")
} catch { Warn "The test question failed, but setup may still be fine. Check the extension's status icon." }

Write-Host "`nAll done. Next: load the extension in Chrome (see README, step 3)." -ForegroundColor Green
if ($Model -ne "llama3.2:3b") {
    Write-Host "You used ${Model}: open the extension's Settings and set Model to ${Model}." -ForegroundColor Yellow
}
