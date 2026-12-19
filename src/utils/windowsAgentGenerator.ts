import { DittaProfile, RegistryContact, UserSettingsState } from '../types/invoice';
import { APP_VERSION } from '../version';
import { resolveApiUrl } from '../services/apiConfig';
import { buildAppDesktopPy, buildLauncherBootPy } from './desktopRuntimeSource';

export interface WindowsAgentConfig {
  ditta: DittaProfile;
  registry: RegistryContact[];
  settings: UserSettingsState;
  backendUrl: string;
  updateManifestUrl?: string;
  adeMethod: 'fisconline' | 'entratel';
}

function normalizeUrl(raw: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

function buildConfigJson(cfg: WindowsAgentConfig): string {
  const apiBase = normalizeUrl(cfg.backendUrl);
  const updateUrl =
    (cfg.updateManifestUrl || '').trim() || (apiBase ? `${apiBase}/api/releases/latest` : '');

  return JSON.stringify(
    {
      app_name: 'Ponte e-Bridge',
      installed_version: APP_VERSION,
      api_server_url: apiBase,
      backend_url: apiBase,
      update_manifest_url: updateUrl,
      ditta: {
        codice_ebridge: cfg.ditta.codiceDittaEBridge,
        ragione_sociale: cfg.ditta.ragioneSociale,
        partita_iva: cfg.ditta.partitaIva,
      },
      ade_auth_method: cfg.adeMethod,
      control_mode: cfg.settings.controlMode,
      rdp_speed: cfg.settings.rdpSpeed,
      require_save_confirm: cfg.settings.requireSaveConfirm,
      blue_border_enabled: cfg.settings.blueBorderEnabled,
      voice_enabled: cfg.settings.voiceEnabled,
      ptt_shortcut: cfg.settings.pttShortcut,
      theme: cfg.settings.theme,
      layout_mode: cfg.settings.layoutMode,
      registry_hints: cfg.registry.slice(0, 30).map((r) => ({
        partitaIva: r.partitaIva,
        denominazioneCanonica: r.denominazioneCanonica,
      })),
    },
    null,
    2
  );
}

function buildInstallPs1(): string {
  return `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Continue"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  PONTE e-BRIDGE v${APP_VERSION} - INSTALLAZIONE APP WINDOWS" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

$InstallDir = "$env:LOCALAPPDATA\\PonteEBridgeAI"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Write-Host "[0/5] Chiusura eventuali istanze precedenti di Ponte e-Bridge..." -ForegroundColor Yellow
foreach ($procName in @("Ponte_eBridge", "Ponte_eBridge_AI")) {
  Get-Process -Name $procName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
try {
  Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe' OR Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*PonteEBridgeAI*" -or $_.CommandLine -like "*app_desktop.py*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
} catch {}
Start-Sleep -Seconds 1

# Pulizia file obsoleti della vecchia build (.exe v2.5.0 con barra nera/icona Python)
foreach ($oldItem in @("$InstallDir\\dist", "$InstallDir\\build", "$InstallDir\\app", "$InstallDir\\Ponte_eBridge.spec", "$InstallDir\\Ponte_eBridge_AI.spec")) {
  if (Test-Path $oldItem) {
    Remove-Item -Path $oldItem -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Copia file freschi preservando eventuale URL pubblico server AI gia configurato
$ExistingCfgPath = "$InstallDir\\config_studio.json"
$NewCfgPath = "$PSScriptRoot\\config_studio.json"
$PreservedApiUrl = ""
$PreservedUpdateUrl = ""
if (Test-Path $ExistingCfgPath) {
  try {
    $oldCfg = Get-Content -Path $ExistingCfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($oldCfg.api_server_url -and ($oldCfg.api_server_url -notlike "*ais-dev-*")) {
      $PreservedApiUrl = [string]$oldCfg.api_server_url
    }
    if ($oldCfg.update_manifest_url -and ($oldCfg.update_manifest_url -notlike "*ais-dev-*")) {
      $PreservedUpdateUrl = [string]$oldCfg.update_manifest_url
    }
  } catch {}
}

Copy-Item -Path "$PSScriptRoot\\app_desktop.py" -Destination "$InstallDir\\app_desktop.py" -Force
if (Test-Path "$PSScriptRoot\\launcher_boot.py") {
  Copy-Item -Path "$PSScriptRoot\\launcher_boot.py" -Destination "$InstallDir\\launcher_boot.py" -Force
}
Copy-Item -Path $NewCfgPath -Destination $ExistingCfgPath -Force

if ($PreservedApiUrl) {
  try {
    $curCfg = Get-Content -Path $ExistingCfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ((-not $curCfg.api_server_url) -or ($curCfg.api_server_url -like "*ais-dev-*")) {
      $curCfg.api_server_url = $PreservedApiUrl
      $curCfg.backend_url = $PreservedApiUrl
      if ($PreservedUpdateUrl) {
        $curCfg.update_manifest_url = $PreservedUpdateUrl
      } else {
        $curCfg.update_manifest_url = "$($PreservedApiUrl.TrimEnd('/'))/api/releases/latest"
      }
      $curCfg | ConvertTo-Json -Depth 10 | Set-Content -Path $ExistingCfgPath -Encoding UTF8
    }
  } catch {}
}

if (Test-Path "$PSScriptRoot\\app_icon.ico") {
  Copy-Item -Path "$PSScriptRoot\\app_icon.ico" -Destination "$InstallDir\\app_icon.ico" -Force
} elseif (Test-Path "$PSScriptRoot\\webapp\\app-icon.ico") {
  Copy-Item -Path "$PSScriptRoot\\webapp\\app-icon.ico" -Destination "$InstallDir\\app_icon.ico" -Force
}

if (Test-Path "$PSScriptRoot\\webapp") {
  if (Test-Path "$InstallDir\\webapp") {
    Remove-Item -Path "$InstallDir\\webapp" -Recurse -Force -ErrorAction SilentlyContinue
  }
  Copy-Item -Path "$PSScriptRoot\\webapp" -Destination "$InstallDir\\webapp" -Recurse -Force
}

Set-Location $InstallDir

function Find-PythonExe {
  $candidates = @(
    (Get-Command python -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
    (Get-Command py -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue)
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c) -and ($c -notlike "*WindowsApps*")) { return $c }
  }
  $searchRoots = @(
    "$env:LOCALAPPDATA\\Programs\\Python\\Python3*\\python.exe",
    "$env:ProgramFiles\\Python3*\\python.exe",
    "$env:ProgramFiles(x86)\\Python3*\\python.exe"
  )
  foreach ($pattern in $searchRoots) {
    $found = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
    if ($found) { return $found.FullName }
  }
  return $null
}

Write-Host "[1/5] Verifica Python 3 su questo PC..." -ForegroundColor Yellow
$PythonExe = Find-PythonExe

if (-not $PythonExe) {
  Write-Host "Python non trovato: installazione automatica Python 3.11 in corso..." -ForegroundColor Yellow
  winget install -e --id Python.Python.3.11 --silent --accept-package-agreements --accept-source-agreements
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
  Start-Sleep -Seconds 2
  $PythonExe = Find-PythonExe
}

if (-not $PythonExe) {
  Write-Host "ERRORE: Impossibile trovare Python automaticamente." -ForegroundColor Red
  Write-Host "Installa Python 3.11 da https://www.python.org/downloads/ (spunta Add Python to PATH) e rilancia questo file." -ForegroundColor Red
  exit 1
}

Write-Host "Python rilevato: $PythonExe" -ForegroundColor Green

Write-Host ""
Write-Host "[2/5] Preparazione ambiente isolato..." -ForegroundColor Yellow
$VenvPython = "$InstallDir\\venv\\Scripts\\python.exe"
$VenvPythonW = "$InstallDir\\venv\\Scripts\\pythonw.exe"
if (-not (Test-Path $VenvPython)) {
  if ($PythonExe -like "*py.exe") {
    & $PythonExe -3 -m venv "$InstallDir\\venv"
  } else {
    & $PythonExe -m venv "$InstallDir\\venv"
  }
}

if (-not (Test-Path $VenvPython)) {
  Write-Host "ERRORE: Impossibile creare l'ambiente virtuale Python." -ForegroundColor Red
  exit 1
}

Write-Host ""
Write-Host "[3/5] Verifica librerie desktop e controllo PC (pywebview, pyautogui, mss, pillow)..." -ForegroundColor Yellow
& $VenvPython -m pip install --upgrade pip --disable-pip-version-check --quiet
& $VenvPython -m pip install --disable-pip-version-check pywebview pyautogui pyperclip mss pillow pyinstaller comtypes
if ($LASTEXITCODE -ne 0) {
  Write-Host "ERRORE durante l'installazione delle librerie Python." -ForegroundColor Red
  exit 1
}

# Pre-genera (una tantum) i binding comtypes di UI Automation PRIMA del freeze PyInstaller:
# cosi il wrapper finisce gia dentro l'eseguibile .exe invece di doverlo generare al volo
# (operazione che dentro un pacchetto congelato puo fallire per permessi/percorso).
& $VenvPython -c "import comtypes.client; comtypes.client.GetModule('UIAutomationCore.dll')" 2>$null

Write-Host ""
Write-Host "[4/5] Compilazione eseguibile nativo Ponte_eBridge.exe (avvio istantaneo + icona ufficiale + auto-aggiornamento)..." -ForegroundColor Yellow
$IconPath = "$InstallDir\\app_icon.ico"
$ExePath = "$InstallDir\\app\\Ponte_eBridge\\Ponte_eBridge.exe"
$CompiledOk = $false
$BootScript = if (Test-Path "$InstallDir\\launcher_boot.py") { "launcher_boot.py" } else { "app_desktop.py" }

# Verifica presenza Microsoft Edge WebView2 Runtime (necessario per finestra moderna)
$WebView2RegPaths = @(
  "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
  "HKLM:\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
  "HKCU:\\Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
)
$HasWebView2 = $false
foreach ($regPath in $WebView2RegPaths) {
  if (Test-Path $regPath) {
    $HasWebView2 = $true
    break
  }
}
if (-not $HasWebView2) {
  Write-Host "Installazione Microsoft Edge WebView2 Runtime in corso..." -ForegroundColor Yellow
  try {
    winget install -e --id Microsoft.EdgeWebView2Runtime --silent --accept-package-agreements --accept-source-agreements
  } catch {}
}

$PyInstallerArgs = @(
  "-m", "PyInstaller",
  "--noconsole", "--onedir", "--noconfirm", "--clean",
  "--name", "Ponte_eBridge",
  "--distpath", "$InstallDir\\app",
  "--collect-all", "webview",
  "--collect-all", "pythonnet",
  "--collect-all", "clr_loader",
  "--collect-all", "bottle",
  "--collect-all", "proxy_tools",
  "--collect-all", "comtypes",
  "--add-data", "app_desktop.py;.",
  "--add-data", "webapp;webapp",
  "--add-data", "config_studio.json;.",
  "--hidden-import=webview.platforms.winforms",
  "--hidden-import=webview.platforms.edgechromium",
  "--hidden-import=cffi",
  "--hidden-import=tkinter",
  "--hidden-import=PIL._tkinter_finder",
  "--hidden-import=clr",
  "--hidden-import=mss",
  "--hidden-import=pyautogui",
  "--hidden-import=pyperclip",
  "--hidden-import=comtypes.stream"
)
if (Test-Path $IconPath) {
  $PyInstallerArgs += @("--icon", $IconPath, "--add-data", "app_icon.ico;.")
}
$PyInstallerArgs += $BootScript

& $VenvPython @PyInstallerArgs
if (($LASTEXITCODE -eq 0) -and (Test-Path $ExePath)) {
  $CompiledOk = $true
  Write-Host "Compilazione nativa Ponte_eBridge.exe completata con successo!" -ForegroundColor Green
} else {
  Write-Host "Compilazione PyInstaller non riuscita: creazione launcher nativo Windows .exe con csc.exe..." -ForegroundColor Yellow
  $CscPath = "$env:WINDIR\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe"
  $FallbackExe = "$InstallDir\\Ponte_eBridge.exe"
  if (Test-Path $CscPath) {
    $CsCode = @"
using System;
using System.Diagnostics;
using System.IO;
class PonteLauncher {
    [STAThread]
    static void Main(string[] args) {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string pyw = Path.Combine(dir, "venv", "Scripts", "pythonw.exe");
        string script = Path.Combine(dir, "app_desktop.py");
        var psi = new ProcessStartInfo(pyw, '"' + script + '"');
        psi.WorkingDirectory = dir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        Process.Start(psi);
    }
}
"@
    $CsFile = "$InstallDir\\PonteLauncher.cs"
    Set-Content -Path $CsFile -Value $CsCode -Encoding UTF8
    $CscArgs = @("/nologo", "/target:winexe", "/out:$FallbackExe")
    if (Test-Path $IconPath) {
      $CscArgs += "/win32icon:$IconPath"
    }
    $CscArgs += $CsFile
    & $CscPath @CscArgs
    Remove-Item -Path $CsFile -Force -ErrorAction SilentlyContinue
    if (Test-Path $FallbackExe) {
      $ExePath = $FallbackExe
      $CompiledOk = $true
      Write-Host "Launcher nativo Ponte_eBridge.exe creato con icona ufficiale!" -ForegroundColor Green
    }
  }
}

Write-Host ""
Write-Host "[5/5] Creazione collegamenti Desktop e Menu Start con icona ufficiale..." -ForegroundColor Yellow
$WshShell = New-Object -ComObject WScript.Shell
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$StartMenuDir = "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs"

foreach ($oldLnk in @("$DesktopDir\\Ponte e-Bridge AI.lnk", "$DesktopDir\\Ponte e-Bridge.lnk", "$StartMenuDir\\Ponte e-Bridge AI.lnk", "$StartMenuDir\\Ponte e-Bridge.lnk")) {
  if (Test-Path $oldLnk) {
    Remove-Item -Path $oldLnk -Force -ErrorAction SilentlyContinue
  }
}

function Create-PonteShortcut($LnkPath) {
  $Shortcut = $WshShell.CreateShortcut($LnkPath)
  $Shortcut.WorkingDirectory = $InstallDir
  $Shortcut.Description = "Ponte e-Bridge"
  if (Test-Path $IconPath) {
    $Shortcut.IconLocation = "$IconPath,0"
  }
  if ($CompiledOk) {
    $Shortcut.TargetPath = $ExePath
  } else {
    $Shortcut.TargetPath = $VenvPythonW
    $Shortcut.Arguments = """$InstallDir\\app_desktop.py"""
  }
  $Shortcut.Save()
}

Create-PonteShortcut "$DesktopDir\\Ponte e-Bridge.lnk"
Create-PonteShortcut "$StartMenuDir\\Ponte e-Bridge.lnk"

try { ie4uinit.exe -show | Out-Null } catch {}

if ($CompiledOk) {
  Start-Process -FilePath $ExePath -WorkingDirectory $InstallDir
} else {
  Start-Process -FilePath $VenvPythonW -ArgumentList """$InstallDir\\app_desktop.py""" -WorkingDirectory $InstallDir
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  TUTTO PRONTO! Ponte e-Bridge v${APP_VERSION} si sta aprendo." -ForegroundColor Green
Write-Host "  Nota: se avevi fissato la vecchia icona sulla barra delle" -ForegroundColor Cyan
Write-Host "  applicazioni, rimuovila (Rimuovi dalla barra) e fissa la nuova!" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Green
exit 0
`;
}

function buildInstallBat(): string {
  return `@echo off
title Installazione Ponte e-Bridge (.exe)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installa_ponte.ps1"
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo Si e verificato un problema durante l'installazione. Controlla il messaggio qui sopra.
  pause
  exit /b %ERRORLEVEL%
)
echo.
echo Installazione terminata con successo! Questa finestra si chiudera tra 5 secondi...
timeout /t 5 >nul
`;
}

function buildReadmeTxt(cfg: WindowsAgentConfig): string {
  return `PONTE e-BRIDGE v${APP_VERSION} — APP DESKTOP WINDOWS STANDALONE (.exe)
==================================================================
Ditta configurata: ${cfg.ditta.ragioneSociale} (P.IVA ${cfg.ditta.partitaIva})
Controllo Remote Desktop: ${cfg.settings.controlMode} (Velocità: ${cfg.settings.rdpSpeed})
Conferma salvataggio: ${cfg.settings.requireSaveConfirm ? 'ATTIVA (chiede conferma)' : 'AUTOMATICA'}
Bordo Blu a tutto schermo: ${cfg.settings.blueBorderEnabled ? 'ATTIVO' : 'Disattivato'}
Modalità: 100% STANDALONE IN LOCALE (http://localhost:47821) — ZERO login Google/AI Studio!
Auto-Aggiornamento Completo: Incluso in Impostazioni -> Verifica aggiornamenti -> Aggiorna Ora

COME INSTALLARE SU QUALSIASI PC WINDOWS:
1. Estrai TUTTA questa cartella ZIP (tasto destro -> Estrai tutto...).
2. Fai doppio clic su "Installa_Ponte_eBridge.bat".
3. Chiude automaticamente eventuali versioni precedenti, crea il nuovo "Ponte_eBridge.exe" con icona ufficiale e finestra moderna senza barra nera, crea i collegamenti Desktop e Menu Start e apre subito l'app!

PER AGGIORNARE IN FUTURO SENZA REINSTALLARE MAI PIÙ:
- Apri l'app -> Impostazioni -> sezione "Versione App & Aggiornamenti Automatici" -> premi "Verifica aggiornamenti" e poi "Scarica e Aggiorna Ora".
- Da v2.5.5 in poi si aggiornano in 1 clic sia l'interfaccia che il motore Windows (finestra, icona e scorciatoie)!

ARRESTO D'EMERGENZA CONTROLLO MOUSE:
- Premi ESC oppure sposta il mouse nell'angolo in alto a sinistra dello schermo.
`;
}

export async function downloadWindowsAgentZip(cfg: WindowsAgentConfig): Promise<void> {
  const filename = `Ponte_eBridge_Windows_v${APP_VERSION}_${cfg.ditta.codiceDittaEBridge || 'Studio'}.zip`;

  const resp = await fetch(resolveApiUrl('/api/desktop-package'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      configJson: buildConfigJson(cfg),
      launcherBootPy: buildLauncherBootPy(),
      appDesktopPy: buildAppDesktopPy(APP_VERSION),
      installPs1: buildInstallPs1(),
      installBat: buildInstallBat(),
      readmeTxt: buildReadmeTxt(cfg),
      filename,
    }),
  });

  if (!resp.ok) {
    const errPayload = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errPayload.error ||
        `Impossibile generare il pacchetto standalone (HTTP ${resp.status}). Riprova tra un secondo.`
    );
  }

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
