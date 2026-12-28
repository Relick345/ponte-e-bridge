// Pure zero-import module shared safely by Vite frontend and Node.js server.ts (Cloud Run)

export function buildLauncherBootPy(): string {
  return `"""
Ponte e-Bridge — Native Windows Executable Bootstrapper (Auto-Updating)
Compilato in Ponte_eBridge.exe con icona ufficiale incorporata; esegue
dinamicamente %LOCALAPPDATA%\\\\PonteEBridgeAI\\\\app_desktop.py cosi anche gli
aggiornamenti OTA 1-clic possono aggiornare finestra, icona e scorciatoie!
"""
import ctypes
import os
import runpy
import shutil
import sys
import traceback

# 1. DPI Awareness PER_MONITOR_AWARE_V2 (-4) + AppUserModelID PRIMA di qualunque finestra Win32/WinForms
try:
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

try:
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("PonteEBridge.Desktop.v4")
except Exception:
    pass

# Import espliciti cosi PyInstaller include tutte le librerie runtime nel bundle .exe
import base64  # noqa: F401
import http.server  # noqa: F401
import io  # noqa: F401
import json  # noqa: F401
import mimetypes  # noqa: F401
import secrets  # noqa: F401
import socket  # noqa: F401
import subprocess  # noqa: F401
import threading  # noqa: F401
import time  # noqa: F401
import tkinter  # noqa: F401
import urllib.error  # noqa: F401
import urllib.parse  # noqa: F401
import urllib.request  # noqa: F401
import webbrowser  # noqa: F401
import zipfile  # noqa: F401
import mss  # noqa: F401
import pyautogui  # noqa: F401
import pyperclip  # noqa: F401
import webview  # noqa: F401
from PIL import Image, ImageDraw  # noqa: F401

RESOURCE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
APP_DATA_DIR = os.path.join(
    os.environ.get("LOCALAPPDATA", os.path.dirname(os.path.abspath(__file__))),
    "PonteEBridgeAI",
)
os.makedirs(APP_DATA_DIR, exist_ok=True)

LIVE_SCRIPT = os.path.join(APP_DATA_DIR, "app_desktop.py")
BUNDLED_SCRIPT = os.path.join(RESOURCE_DIR, "app_desktop.py")
LOG_PATH = os.path.join(APP_DATA_DIR, "startup.log")


def _write_boot_log(msg: str) -> None:
    try:
        with open(LOG_PATH, "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [BOOT] {msg}\\n")
    except Exception:
        pass


if not os.path.isfile(LIVE_SCRIPT) and os.path.isfile(BUNDLED_SCRIPT):
    try:
        shutil.copy2(BUNDLED_SCRIPT, LIVE_SCRIPT)
    except Exception as exc:
        _write_boot_log(f"Impossibile copiare app_desktop.py iniziale: {exc}")

target = LIVE_SCRIPT if os.path.isfile(LIVE_SCRIPT) else BUNDLED_SCRIPT

try:
    runpy.run_path(target, run_name="__main__")
except SystemExit:
    raise
except Exception as exc:
    tb = traceback.format_exc()
    _write_boot_log(f"Errore avvio ({target}):\\n{tb}")
    try:
        ctypes.windll.user32.MessageBoxW(
            0,
            f"Errore durante l'avvio di Ponte e-Bridge:\\n\\n{exc}\\n\\nDettagli salvati in:\\n{LOG_PATH}",
            "Ponte e-Bridge — Errore di avvio",
            0x10,
        )
    except Exception:
        pass
    raise
`;
}

export function buildAppDesktopPy(appVersion: string): string {
  return `"""
Ponte e-Bridge — App Desktop Windows (.exe) Standalone + Auto-Updater + Controllo Reale PC
==========================================================================================
- 100% INDIPENDENTE: contiene tutti i file reali dell'app Ponte e-Bridge in locale (cartella webapp/)
  e li apre su http://localhost:47821/ dentro Edge WebView2 (finestra moderna senza barra nera).
- ZERO accesso Google/AI Studio richiesto: funziona su QUALSIASI PC Windows e per qualsiasi utente!
- Icona ufficiale applicata nel costruttore WinForms PRIMA della comparsa della finestra (zero flash icona generica).
- Profilo persistente in %LOCALAPPDATA%\\\\PonteEBridgeAI\\\\webview_profile (login Firebase sempre ricordato).
- Auto-Updater completo (1 clic da Impostazioni -> Verifica aggiornamenti -> Scarica e Aggiorna Ora):
    GET  /desktop/config        -> versione installata + frameless + URL server AI + URL aggiornamenti
    POST /desktop/config        -> salva nuovi URL server AI / canale aggiornamenti
    GET  /desktop/check-update  -> controlla nuova versione (server pubblicato o GitHub Releases)
    POST /desktop/apply-update  -> scarica ZIP, aggiorna webapp/ + app_desktop.py + app_icon.ico in sicurezza
    POST /desktop/restart       -> riavvia in automatico l'app per applicare aggiornamenti del motore Windows
    POST /desktop/shutdown      -> chiusura ordinata dell'istanza precedente prima di aprirne una nuova
- Ponte Controllo Reale Windows (Per-Monitor DPI Aware 1:1 + Gestione Nativa Win32):
    GET  /status                -> stato ponte + rilevamento globale Ctrl+Space / F9 / ESC
    GET  /windows               -> elenco istantaneo di TUTTE le finestre aperte e ridotte a icona (con classe e processo)
    POST /windows/manage        -> chiude/riduce/ingrandisce/porta in primo piano/affianca (snap_left/snap_right) 1 finestra o TUTTE (anche ridotte a icona, mai se stesso!)
    POST /apps/open             -> avvio istantaneo app Windows comuni senza attesa Menu Start
    POST /ui/remember-location  -> salva su disco (persistente tra sessioni) la posizione di un elemento UI gia' trovato, per non doverlo ri-scoprire ogni volta
    GET  /screenshot            -> cattura schermo nativo Windows 1:1 senza popup browser
    POST /action/click          -> clic sinistro / doppio / destro ad alta precisione
    POST /action/keys           -> Tab, scorciatoie Windows / Remote Desktop (con blocco anti-autochiusura Alt+F4)
    POST /action/type           -> Ctrl+A + Ctrl+V (preserva accenti italiani) + Tab opzionale
    POST /action/scroll         -> scorrimento rotella mouse su/giu
    POST /action/abort          -> ferma subito scrittura, tasti e click in corso o in coda
    POST /overlay               -> attiva/disattiva bordo blu Win32 click-through su tutto il monitor
"""
import base64
import contextlib
import ctypes
import io
import json
import mimetypes
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# 1. Abilita Per-Monitor DPI Awareness V2 (-4) PRIMA di importare pyautogui / tkinter / mss
# Garantisce coordinate fisiche 1:1 perfette su monitor 2K (2560x1440), 4K e scaling 125%/150%/200%!
try:
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def _primary_monitor(sct) -> dict:
    """Lo schermo principale parte sempre da 0,0. Con due schermi il primo dell'elenco puo' essere l'altro."""
    return next((m for m in sct.monitors[1:] if m.get("left") == 0 and m.get("top") == 0), sct.monitors[1])


# 1b. Identita app dedicata per la barra delle applicazioni Windows 10/11
try:
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("PonteEBridge.Desktop.v4")
except Exception:
    pass

# Registra MIME types espliciti (su Windows il registro a volte associa .js a text/plain!)
mimetypes.init()
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/png", ".png")
mimetypes.add_type("image/jpeg", ".jpg")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/x-icon", ".ico")


def run_border_overlay(status_text: str) -> None:
    """Processo figlio (--overlay): cornice blu sottile sui bordi fisici reali del monitor 2K/4K,
    click-through e ESCLUSA dalle catture schermo AI (WDA_EXCLUDEFROMCAPTURE) cosi non disturba mai la visione!"""
    import tkinter as tk

    try:
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass

    GWL_EXSTYLE = -20
    WS_EX_LAYERED = 0x00080000
    WS_EX_TRANSPARENT = 0x00000020
    WS_EX_TOPMOST = 0x00000008
    WS_EX_TOOLWINDOW = 0x00000080
    WDA_EXCLUDEFROMCAPTURE = 0x00000011

    CHROMA_KEY = "#00ff00"
    BORDER_COLOR = "#0ea5e9"
    BORDER_PX = 4

    mon_left, mon_top = 0, 0
    mon_w, mon_h = 0, 0
    try:
        import mss as _mss_ov
        with _mss_ov.mss() as _sct:
            m = _primary_monitor(_sct)
            mon_left = int(m.get("left", 0))
            mon_top = int(m.get("top", 0))
            mon_w = int(m.get("width", 0))
            mon_h = int(m.get("height", 0))
    except Exception:
        pass

    root = tk.Tk()
    root.overrideredirect(True)
    root.attributes("-topmost", True)
    root.configure(bg=CHROMA_KEY)
    root.wm_attributes("-transparentcolor", CHROMA_KEY)

    w = mon_w if mon_w >= 640 else root.winfo_screenwidth()
    h = mon_h if mon_h >= 480 else root.winfo_screenheight()
    root.geometry(f"{w}x{h}+{mon_left}+{mon_top}")

    canvas = tk.Canvas(root, width=w, height=h, bg=CHROMA_KEY, highlightthickness=0)
    canvas.pack(fill="both", expand=True)

    # Solo sottile bordo blu esterno (nessuna barra/riquadro che copra Excel, Task Manager o barra applicazioni!)
    canvas.create_rectangle(0, 0, w, BORDER_PX, fill=BORDER_COLOR, outline="")
    canvas.create_rectangle(0, h - BORDER_PX, w, h, fill=BORDER_COLOR, outline="")
    canvas.create_rectangle(0, 0, BORDER_PX, h, fill=BORDER_COLOR, outline="")
    canvas.create_rectangle(w - BORDER_PX, 0, w, h, fill=BORDER_COLOR, outline="")

    root.update_idletasks()
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(root.winfo_id()) or root.winfo_id()
        style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        user32.SetWindowLongW(
            hwnd,
            GWL_EXSTYLE,
            style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
        )
        # Forza posizionamento fisico esatto e nasconde completamente l'overlay agli screenshot AI!
        user32.SetWindowPos(hwnd, -1, mon_left, mon_top, w, h, 0x0010 | 0x0040)
        try:
            user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
        except Exception:
            pass
    except Exception:
        pass

    root.mainloop()


# Entrypoint rapido per il processo figlio del bordo blu (funziona sia in .exe --onedir sia in Python)
if "--overlay" in sys.argv:
    idx = sys.argv.index("--overlay")
    lbl = sys.argv[idx + 1] if len(sys.argv) > idx + 1 else "AI ATTIVA SU WINDOWS · ESC PER FERMARE"
    run_border_overlay(lbl)
    sys.exit(0)


import re
import mss
import pyautogui
import pyperclip
import webview
import xml.etree.ElementTree as ET
from PIL import Image, ImageChops, ImageDraw

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.015

APP_VERSION_DEFAULT = "${appVersion}"
FROZEN = getattr(sys, "frozen", False)
RESOURCE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
APP_DATA_DIR = os.path.join(
    os.environ.get("LOCALAPPDATA", os.path.dirname(os.path.abspath(__file__))),
    "PonteEBridgeAI",
)
WEBVIEW_PROFILE_DIR = os.path.join(APP_DATA_DIR, "webview_profile")
LIVE_WEBAPP_DIR = os.path.join(APP_DATA_DIR, "webapp")
BUNDLED_WEBAPP_DIR = os.path.join(RESOURCE_DIR, "webapp")
BUNDLED_CONFIG_PATH = os.path.join(RESOURCE_DIR, "config_studio.json")
CONFIG_PATH = os.path.join(APP_DATA_DIR, "config_studio.json")
STARTUP_LOG_PATH = os.path.join(APP_DATA_DIR, "startup.log")
UI_MEMORY_PATH = os.path.join(APP_DATA_DIR, "ui_memory.json")
UI_MEMORY_MAX_ENTRIES = 400

os.makedirs(APP_DATA_DIR, exist_ok=True)
os.makedirs(WEBVIEW_PROFILE_DIR, exist_ok=True)

BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = 47821
MAX_UPDATE_BYTES = 60 * 1024 * 1024  # 60 MB

SPEED_DELAYS = {
    "safe": 0.30,
    "normal": 0.14,
    "fast": 0.06,
}

# Legge un percorso per riga da stdin e risponde con una riga JSON: [[testo,x,y,w,h],...] oppure {"error":...}.
OCR_WORKER_PS1 = """
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
  } | Select-Object -First 1
  function Wait-Op($op, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    $null = $task.Wait(10000)
    $task.Result
  }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) { throw 'manca la lingua per il riconoscimento testo in Windows' }
  [Console]::Out.WriteLine('READY ' + $engine.RecognizerLanguage.LanguageTag + ' ' + [Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
} catch {
  [Console]::Out.WriteLine('ERROR ' + ($_.Exception.Message -replace '[^ -~]+', ' '))
  exit 1
}
while ($null -ne ($path = [Console]::In.ReadLine())) {
  $stream = $null
  try {
    $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $words = New-Object System.Collections.ArrayList
    foreach ($line in $result.Lines) {
      foreach ($word in $line.Words) {
        $r = $word.BoundingRect
        $null = $words.Add(@($word.Text, [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height))
      }
    }
    $json = ConvertTo-Json -InputObject $words -Compress -Depth 4
  } catch {
    $json = ConvertTo-Json -InputObject @{ error = $_.Exception.Message } -Compress
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
  }
  [Console]::Out.WriteLine($json)
}
"""

KEY_ALIASES = {
    "control": "ctrl",
    "return": "enter",
    "invio": "enter",
    "escape": "esc",
    "windows": "win",
    "winleft": "win",
    "super": "win",
    "meta": "win",
    "cmd": "win",
    "delete": "del",
    "canc": "del",
    "back": "backspace",
    "spacebar": "space",
    "spazio": "space",
    "arrowdown": "down",
    "arrowup": "up",
    "arrowleft": "left",
    "arrowright": "right",
    "su": "up",
    "giu": "down",
    "sinistra": "left",
    "destra": "right",
    "pgdn": "pagedown",
    "paggiu": "pagedown",
    "pgup": "pageup",
    "pagsu": "pageup",
    "inizio": "home",
    "fine": "end",
    "plus": "add",
    "+": "add",
    "minus": "subtract",
    "slash": "/",
}


def log_diag(msg: str) -> None:
    try:
        with open(STARTUP_LOG_PATH, "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\\n")
    except Exception:
        pass


def _extract_xml_from_p7m(raw_bytes: bytes) -> bytes:
    """Estrae il payload XML reale da una busta CAdES-BES firmata (.p7m), DER binario o
    Base64-DER, con la STESSA euristica gia collaudata nel parser lato browser
    (extractXmlFromP7M in fatturaParser.ts): individua l'inizio vero dell'XML (dichiarazione
    <?xml o tag radice FatturaElettronica) e l'ultimo tag di chiusura corrispondente, poi
    ripulisce i marcatori residui ASN.1 (OCTET STRING chunk header) e i byte di controllo
    non testuali rimasti nel mezzo. Non richiede alcuna libreria di crittografia esterna."""
    working = raw_bytes

    # Rileva P7M codificato in Base64 (inizia con ASCII "MII" seguito solo da caratteri Base64)
    head_ascii = raw_bytes[:64].decode("latin-1", errors="replace").strip()
    if head_ascii.startswith("MII") and re.match(r"^[A-Za-z0-9+/=\\s]+$", head_ascii):
        try:
            compact = re.sub(r"\\s+", "", raw_bytes.decode("latin-1", errors="replace"))
            working = base64.b64decode(compact)
        except Exception:
            working = raw_bytes

    # Rimuove i marcatori ASN.1 OCTET STRING (\\x04\\x82.., \\x04\\x81..) e i byte di controllo
    # DIRETTAMENTE SUI BYTE GREZZI, PRIMA di decodificare in testo: cosi il risultato e corretto
    # indipendentemente dal codec poi usato (UTF-8 o il fallback cp1252, che rimapperebbe altrimenti
    # i byte 0x80-0x9F su altri code point, rompendo silenziosamente questi stessi marcatori se la
    # pulizia girasse sul testo gia decodificato invece che sui byte).
    working = re.sub(rb"\\x04\\x82[\\s\\S]{2}", b"", working, flags=re.DOTALL)
    working = re.sub(rb"\\x04\\x81[\\s\\S]", b"", working, flags=re.DOTALL)
    working = re.sub(rb"[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", b"", working)

    try:
        text = working.decode("utf-8")
    except Exception:
        text = working.decode("cp1252", errors="replace")

    start_match = re.search(
        r"(<\\?xml[\\s\\S]*?<([a-zA-Z0-9_-]+:)?FatturaElettronica\\b|<([a-zA-Z0-9_-]+:)?FatturaElettronica\\b)",
        text,
        re.IGNORECASE,
    )
    end_matches = list(re.finditer(r"</([a-zA-Z0-9_-]+:)?FatturaElettronica>", text, re.IGNORECASE))
    if not start_match or not end_matches:
        return text.strip().encode("utf-8", errors="replace")

    last_end = end_matches[-1]
    extracted = text[start_match.start():last_end.end()]
    return extracted.strip().encode("utf-8", errors="replace")


def parse_semver(raw: str) -> tuple:
    clean = str(raw or "0.0.0").strip().lstrip("vV").split("-")[0]
    parts = []
    for seg in clean.split(".")[:3]:
        try:
            parts.append(int(seg))
        except ValueError:
            parts.append(0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def compare_semver(a: str, b: str) -> int:
    pa, pb = parse_semver(a), parse_semver(b)
    if pa > pb:
        return 1
    if pa < pb:
        return -1
    return 0


def read_json_safe(path: str) -> dict:
    try:
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
    except Exception:
        pass
    return {}


def save_config(cfg: dict) -> None:
    tmp_path = f"{CONFIG_PATH}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, CONFIG_PATH)


def sync_webapp_from_bundle() -> None:
    """Copia i file locali dell'app (webapp/) alla prima apertura o quando viene installato un .exe piu nuovo.
    Non sovrascrive mai una versione piu recente scaricata tramite Auto-Updater e gestisce in sicurezza eventuali lock Windows."""
    bundled_cfg = read_json_safe(BUNDLED_CONFIG_PATH)
    current_cfg = read_json_safe(CONFIG_PATH)

    bundled_ver = str(bundled_cfg.get("installed_version") or APP_VERSION_DEFAULT)
    current_ver = str(current_cfg.get("installed_version") or "0.0.0")

    live_index = os.path.join(LIVE_WEBAPP_DIR, "index.html")
    bundled_index = os.path.join(BUNDLED_WEBAPP_DIR, "index.html")

    need_copy_webapp = (not os.path.isfile(live_index)) or (
        os.path.isfile(bundled_index) and compare_semver(bundled_ver, current_ver) > 0
    )

    if need_copy_webapp and os.path.isfile(bundled_index):
        try:
            staging = os.path.join(APP_DATA_DIR, "webapp_seed_tmp")
            if os.path.exists(staging):
                shutil.rmtree(staging, ignore_errors=True)
            shutil.copytree(BUNDLED_WEBAPP_DIR, staging, dirs_exist_ok=True)
            if os.path.exists(LIVE_WEBAPP_DIR):
                shutil.rmtree(LIVE_WEBAPP_DIR, ignore_errors=True)
            try:
                os.replace(staging, LIVE_WEBAPP_DIR)
            except OSError:
                # Su Windows se una cartella e temporaneamente bloccata dall'antivirus, copia file in-place
                shutil.copytree(staging, LIVE_WEBAPP_DIR, dirs_exist_ok=True)
                shutil.rmtree(staging, ignore_errors=True)
        except Exception as exc:
            log_diag(f"sync_webapp_from_bundle warning: {exc}")

    if not current_cfg and bundled_cfg:
        try:
            save_config(bundled_cfg)
        except Exception:
            pass
    elif bundled_cfg and compare_semver(bundled_ver, current_ver) > 0:
        try:
            merged = dict(current_cfg)
            merged["installed_version"] = bundled_ver
            if not merged.get("api_server_url") and bundled_cfg.get("api_server_url"):
                merged["api_server_url"] = bundled_cfg["api_server_url"]
            if not merged.get("update_manifest_url") and bundled_cfg.get("update_manifest_url"):
                merged["update_manifest_url"] = bundled_cfg["update_manifest_url"]
            save_config(merged)
        except Exception:
            pass


def load_config() -> dict:
    cfg = read_json_safe(CONFIG_PATH)
    if not cfg:
        cfg = read_json_safe(BUNDLED_CONFIG_PATH)
    if "installed_version" not in cfg:
        cfg["installed_version"] = APP_VERSION_DEFAULT
    if "api_server_url" not in cfg and cfg.get("backend_url"):
        cfg["api_server_url"] = cfg["backend_url"]
    if "update_manifest_url" not in cfg and cfg.get("api_server_url"):
        cfg["update_manifest_url"] = f"{str(cfg['api_server_url']).rstrip('/')}/api/releases/latest"
    return cfg


def _is_vk_down(vk: int) -> bool:
    try:
        fn = ctypes.windll.user32.GetAsyncKeyState
        fn.restype = ctypes.c_short
        return bool(fn(vk) & 0x8000)
    except Exception:
        return False


def get_global_hotkey_state(shortcut: str) -> dict:
    """Rileva la combinazione Push-to-Talk ed ESC in tutto Windows, anche da Remote Desktop / e-Bridge."""
    esc_down = _is_vk_down(0x1B)
    sc = str(shortcut or "Ctrl+Space").strip()
    if sc == "F9":
        ptt_down = _is_vk_down(0x78)
    elif sc == "Alt+V":
        alt_down = _is_vk_down(0x12) or _is_vk_down(0xA4) or _is_vk_down(0xA5)
        ptt_down = (alt_down and _is_vk_down(0x56)) or _is_vk_down(0x78)
    else:
        ctrl_down = _is_vk_down(0x11) or _is_vk_down(0xA2) or _is_vk_down(0xA3)
        space_down = _is_vk_down(0x20)
        ptt_down = (ctrl_down and space_down) or _is_vk_down(0x78)
    return {"pttHeld": ptt_down, "escPressed": esc_down}


class DesktopJsBridge:
    """Oggetto minimale esposto a window.pywebview.api senza riferimenti circolari o lock/socket."""

    def __init__(self, api) -> None:
        self._api = api

    def ping(self) -> dict:
        return {"ok": True, "frameless": bool(self._api.frameless)}

    def control_window(self, action: str) -> dict:
        return self._api.control_window(action)


class ActionStopped(Exception):
    pass


class DesktopBridgeApi:
    def __init__(self) -> None:
        self.cfg = load_config()
        self.overlay_proc = None
        self.stop_event = threading.Event()
        self.action_lock = threading.Lock()
        self.stops = 0  # how many times the user pressed stop
        self._request = threading.local()  # .stops = the count when this HTTP request arrived
        self.ocr_lock = threading.Lock()
        self._ocr_proc = None
        self._last_read = None
        self._uia_thread = threading.local()
        self.update_lock = threading.Lock()
        self.auth_lock = threading.Lock()
        self.pending_auth = None
        self.bridge_ready = False
        self.active_port = BRIDGE_PORT
        self.frameless = True
        self.window = None
        self.main_hwnd = None
        self.servers = []
        self._ui_memory_cache = None

    def _load_ui_memory(self) -> dict:
        """Carica (con cache in RAM) la libreria persistente di posizioni UI imparate su disco,
        cosi' l'IA non deve ri-scoprire da zero ogni volta dove si trova un pulsante/campo gia' visto."""
        if self._ui_memory_cache is not None:
            return self._ui_memory_cache
        data = {}
        try:
            if os.path.isfile(UI_MEMORY_PATH):
                with open(UI_MEMORY_PATH, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                    if isinstance(loaded, dict):
                        data = loaded
        except Exception:
            data = {}
        self._ui_memory_cache = data
        return data

    def _save_ui_memory(self) -> None:
        try:
            with open(UI_MEMORY_PATH, "w", encoding="utf-8") as fh:
                json.dump(self._ui_memory_cache or {}, fh, ensure_ascii=False, indent=0)
        except Exception:
            pass

    def _derive_context_key_from_fg(self, fg: dict) -> str:
        """Deriva una chiave contesto stabile (app + sito web) per evitare di mischiare tasti di YouTube
        con quelli di Agenzia delle Entrate o PEC dentro lo stesso browser Chrome/Edge."""
        proc = str(fg.get("processName") or "").strip().lower()
        title = str(fg.get("title") or "").strip()
        t_low = title.lower()
        if "cassetto fiscale" in t_low:
            return "web_ade_cassetto_fiscale"
        if any(k in t_low for k in ("agenzia", "fatture e corrispettivi", "ivaservizi", "fisconline", "entratel")):
            return "web_agenzia_entrate"
        if any(k in t_low for k in ("e-bridge", "ebridge", "buffetti", "prima nota", "azienda digitale", "studio digitale")) or any(k in proc for k in ("ebridge", "buffetti")):
            return "app_buffetti_ebridge"
        if proc == "mstsc.exe" or "desktop remoto" in t_low or "remote desktop" in t_low:
            return "rdp_buffetti_ebridge"
        if fg.get("isBrowser") or proc in ("chrome.exe", "msedge.exe", "brave.exe", "firefox.exe", "opera.exe"):
            if "youtube" in t_low:
                return "web_youtube"
            if any(k in t_low for k in ("webmail pec", "aruba pec", "legalmail", "postecert", "infocert", "pec.it")):
                return "web_pec_mail"
            if "gmail" in t_low or "posta in arrivo" in t_low or "mail.google" in t_low:
                return "web_gmail"
            if "outlook" in t_low or "live.com" in t_low:
                return "web_outlook"
            if "whatsapp" in t_low:
                return "web_whatsapp"
            if "google maps" in t_low or "maps.google" in t_low:
                return "web_google_maps"
            if "google meet" in t_low or "meet.google" in t_low:
                return "web_google_meet"
            if "google traduttore" in t_low or "google translate" in t_low:
                return "web_google_translate"
            if "google drive" in t_low or "il mio drive" in t_low:
                return "web_google_drive"
            if "google sheets" in t_low or "fogli google" in t_low:
                return "web_google_sheets"
            if "google docs" in t_low or "documenti google" in t_low:
                return "web_google_docs"
            if "excel" in t_low or "office.com" in t_low:
                return "web_excel_online"
            return f"browser_{proc or 'chrome'}"[:80]
        if fg.get("isDesktopExcel") or proc == "excel.exe":
            return "win_excel_desktop"
        if proc in ("winword.exe", "swriter.exe"):
            return "win_word"
        if proc in ("powerpnt.exe", "simpress.exe"):
            return "win_powerpoint"
        if proc in ("outlook.exe", "olk.exe", "thunderbird.exe"):
            return "win_email_client"
        if proc == "whatsapp.exe":
            return "chat_whatsapp"
        if proc == "telegram.exe":
            return "chat_telegram"
        if proc in ("ms-teams.exe", "teams.exe"):
            return "chat_teams"
        if any(k in t_low for k in ("dike", "gosign", "arubasign", "firmacerta", "desktop telematico", "entratel")) or any(k in proc for k in ("dike", "gosign", "arubasign")):
            return "win_firma_telematico"
        if proc == "vlc.exe":
            return "media_vlc"
        if proc == "spotify.exe":
            return "media_spotify"
        if proc in ("windowsterminal.exe", "powershell.exe", "cmd.exe"):
            return "win_terminale"
        if proc == "explorer.exe":
            return "win_esplora_file"
        if proc == "taskmgr.exe":
            return "win_gestione_attivita"
        return str(proc or (title.split(" ")[0] if title else "") or "generico").strip().lower()[:80]

    def _foreground_app_key(self) -> str:
        fg = self._get_foreground_info()
        return self._derive_context_key_from_fg(fg)

    def remember_location(
        self,
        label: str = "",
        x: int = -1,
        y: int = -1,
        note: str = "",
        verified: bool = True,
    ) -> dict:
        """Salva in modo permanente (tra sessioni) sia le coordinate schermo (x,y) sia quelle relative
        alla finestra attiva (relX,relY 0..1000) con contatore di conferme (hits), cosi' i tasti imparati
        restano precisi anche se la finestra viene ridimensionata o affiancata (snap_left/snap_right)."""
        fg = self._get_foreground_info()
        key_app = self._derive_context_key_from_fg(fg)
        key_label = str(label or "").strip().lower()[:120]
        if not key_label or x < 0 or y < 0:
            return {"ok": False, "error": "label, x e y sono obbligatori per ricordare una posizione."}

        cx = int(max(0, min(1000, x)))
        cy = int(max(0, min(1000, y)))
        rel_x = None
        rel_y = None
        rect = fg.get("rect") if isinstance(fg.get("rect"), dict) else None
        if rect and int(rect.get("width", 0)) >= 80 and int(rect.get("height", 0)) >= 80:
            rx = ((cx - int(rect.get("left", 0))) / float(rect["width"])) * 1000.0
            ry = ((cy - int(rect.get("top", 0))) / float(rect["height"])) * 1000.0
            if -20 <= rx <= 1020 and -20 <= ry <= 1020:
                rel_x = int(max(0, min(1000, round(rx))))
                rel_y = int(max(0, min(1000, round(ry))))

        memory = self._load_ui_memory()
        bucket = memory.setdefault(key_app, {})
        prev = bucket.get(key_label) if isinstance(bucket.get(key_label), dict) else None
        prev_hits = int(prev.get("hits", 0)) if prev else 0
        next_hits = prev_hits + (1 if verified else 0)
        if prev and isinstance(prev.get("x"), (int, float)) and abs(int(prev["x"]) - cx) < 85:
            cx = int(round(int(prev["x"]) * 0.65 + cx * 0.35))
        if prev and isinstance(prev.get("y"), (int, float)) and abs(int(prev["y"]) - cy) < 85:
            cy = int(round(int(prev["y"]) * 0.65 + cy * 0.35))

        entry = {
            "x": cx,
            "y": cy,
            "note": str(note or (prev.get("note", "") if prev else ""))[:200],
            "hits": max(1, next_hits),
            "savedAt": time.time(),
        }
        if rel_x is not None and rel_y is not None:
            entry["relX"] = rel_x
            entry["relY"] = rel_y
        elif prev and "relX" in prev and "relY" in prev:
            entry["relX"] = prev["relX"]
            entry["relY"] = prev["relY"]

        bucket[key_label] = entry
        if len(bucket) > UI_MEMORY_MAX_ENTRIES:
            ordered = sorted(
                bucket.items(),
                key=lambda kv: (int(kv[1].get("hits", 0)), float(kv[1].get("savedAt", 0))),
                reverse=True,
            )
            memory[key_app] = dict(ordered[:UI_MEMORY_MAX_ENTRIES])
        self._save_ui_memory()
        return {"ok": True, "appKey": key_app, "label": key_label, "x": cx, "y": cy, "hits": entry["hits"]}

    def forget_location(self, app_key: str = "", label: str = "") -> dict:
        memory = self._load_ui_memory()
        key_app = str(app_key or "").strip().lower()[:80]
        key_label = str(label or "").strip().lower()[:120]
        if not key_app:
            return {"ok": False, "error": "appKey mancante"}
        if key_app not in memory:
            return {"ok": True, "removed": False}
        if not key_label:
            del memory[key_app]
        elif key_label in memory[key_app]:
            del memory[key_app][key_label]
        self._save_ui_memory()
        return {"ok": True, "removed": True}

    def get_ui_memory_summary(self) -> dict:
        memory = self._load_ui_memory()
        return {"ok": True, "apps": memory}

    def recall_ui_hints(self, app_key: str = "", max_hints: int = 24, fg_rect: dict = None) -> list:
        """Ritorna le posizioni gia' imparate per questa app/sito, riproiettandole automaticamente
        sulla posizione/dimensione attuale della finestra se disponibili relX/relY."""
        key_app = str(app_key or "generico").strip().lower()[:80]
        memory = self._load_ui_memory()
        bucket = memory.get(key_app) or {}
        hints = []
        has_rect = isinstance(fg_rect, dict) and int(fg_rect.get("width", 0)) >= 80 and int(fg_rect.get("height", 0)) >= 80
        for label, entry in bucket.items():
            if not isinstance(entry, dict):
                continue
            px = entry.get("x")
            py = entry.get("y")
            if has_rect and isinstance(entry.get("relX"), (int, float)) and isinstance(entry.get("relY"), (int, float)):
                px = int(max(0, min(1000, round(int(fg_rect["left"]) + (float(entry["relX"]) / 1000.0) * int(fg_rect["width"])))))
                py = int(max(0, min(1000, round(int(fg_rect["top"]) + (float(entry["relY"]) / 1000.0) * int(fg_rect["height"])))))
            hints.append(
                {
                    "label": label,
                    "x": px,
                    "y": py,
                    "relX": entry.get("relX"),
                    "relY": entry.get("relY"),
                    "hits": int(entry.get("hits", 1)),
                    "note": entry.get("note", ""),
                }
            )
        hints.sort(
            key=lambda h: (int(h.get("hits", 1)), float(bucket.get(h["label"], {}).get("savedAt", 0))),
            reverse=True,
        )
        return hints[:max_hints]

    def start_desktop_google_auth(self) -> dict:
        with self.auth_lock:
            state = secrets.token_urlsafe(24)
            self.pending_auth = {
                "state": state,
                "created_at": time.time(),
                "status": "pending",
                "idToken": None,
                "accessToken": None,
                "error": None,
            }
        auth_url = f"http://localhost:{self.active_port}/?desktop_google_auth=1&state={urllib.parse.quote(state)}"
        try:
            webbrowser.open(auth_url)
        except Exception as exc:
            return {"ok": False, "error": f"Impossibile aprire il browser per l'accesso Google: {exc}"}
        return {"ok": True, "state": state, "authUrl": auth_url}

    def complete_desktop_google_auth(self, state: str, id_token: str = "", access_token: str = "", error: str = "") -> dict:
        with self.auth_lock:
            if not self.pending_auth or self.pending_auth.get("state") != state:
                return {"ok": False, "error": "Sessione di accesso scaduta o non valida. Riprova dall'app."}
            if time.time() - float(self.pending_auth.get("created_at", 0)) > 300:
                self.pending_auth = None
                return {"ok": False, "error": "Sessione di accesso scaduta (oltre 5 minuti)."}
            if error:
                self.pending_auth["status"] = "error"
                self.pending_auth["error"] = str(error)[:300]
                return {"ok": True}
            if not id_token and not access_token:
                return {"ok": False, "error": "Token Google mancanti."}
            self.pending_auth["status"] = "done"
            self.pending_auth["idToken"] = str(id_token or "")
            self.pending_auth["accessToken"] = str(access_token or "")
            return {"ok": True}

    def poll_desktop_google_auth(self, state: str) -> dict:
        with self.auth_lock:
            if not self.pending_auth or self.pending_auth.get("state") != state:
                return {"ok": True, "status": "expired"}
            if time.time() - float(self.pending_auth.get("created_at", 0)) > 300:
                self.pending_auth = None
                return {"ok": True, "status": "expired"}
            status = self.pending_auth.get("status", "pending")
            if status == "done":
                payload = {
                    "ok": True,
                    "status": "done",
                    "idToken": self.pending_auth.get("idToken") or "",
                    "accessToken": self.pending_auth.get("accessToken") or "",
                }
                self.pending_auth = None
                return payload
            if status == "error":
                err = self.pending_auth.get("error") or "Accesso Google annullato."
                self.pending_auth = None
                return {"ok": True, "status": "error", "error": err}
            return {"ok": True, "status": "pending"}

    def get_config(self) -> dict:
        return self.cfg

    def get_runtime_info(self) -> dict:
        return {
            "ok": True,
            "frameless": bool(self.frameless),
            "supportsFullOta": True,
            "port": int(self.active_port),
            "installedVersion": str(self.cfg.get("installed_version") or APP_VERSION_DEFAULT),
            "apiServerUrl": str(self.cfg.get("api_server_url") or self.cfg.get("backend_url") or ""),
            "updateManifestUrl": str(self.cfg.get("update_manifest_url") or ""),
        }

    def shutdown_application(self) -> dict:
        """Chiude in modo ordinato questa istanza (usato quando viene avviata una nuova istanza)."""
        def _exit_soon() -> None:
            time.sleep(0.12)
            try:
                self.stop_blue_border()
            except Exception:
                pass
            for srv in getattr(self, "servers", []):
                try:
                    srv.shutdown()
                    srv.server_close()
                except Exception:
                    pass
            try:
                if self.window:
                    self.window.destroy()
            except Exception:
                pass
            time.sleep(0.12)
            os._exit(0)

        threading.Thread(target=_exit_soon, daemon=True).start()
        return {"ok": True}

    def restart_application(self) -> dict:
        """Riavvia in sicurezza l'app desktop per applicare subito eventuali aggiornamenti a app_desktop.py / icona."""
        def _relaunch() -> None:
            time.sleep(0.35)
            try:
                self.stop_blue_border()
            except Exception:
                pass
            for srv in getattr(self, "servers", []):
                try:
                    srv.shutdown()
                    srv.server_close()
                except Exception:
                    pass
            try:
                if FROZEN:
                    cmd = [sys.executable]
                else:
                    live_py = os.path.join(APP_DATA_DIR, "app_desktop.py")
                    cmd = [sys.executable, live_py if os.path.isfile(live_py) else os.path.abspath(__file__)]
                subprocess.Popen(cmd, cwd=APP_DATA_DIR, close_fds=True)
            except Exception:
                pass
            time.sleep(0.25)
            os._exit(0)

        threading.Thread(target=_relaunch, daemon=True).start()
        return {"ok": True}

    def control_window(self, action: str) -> dict:
        win = getattr(self, "window", None)
        act = str(action or "").strip().lower()
        try:
            if act == "minimize":
                if win:
                    win.minimize()
                elif self.main_hwnd:
                    ctypes.windll.user32.ShowWindow(self.main_hwnd, 6)  # SW_MINIMIZE
                return {"ok": True}
            if act == "close":
                if win:
                    win.destroy()
                else:
                    self.shutdown_application()
                return {"ok": True}
            if act == "toggle_maximize":
                hwnd = getattr(self, "main_hwnd", None)
                if hwnd:
                    user32 = ctypes.windll.user32
                    if user32.IsZoomed(hwnd):
                        user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                    else:
                        user32.ShowWindow(hwnd, 3)  # SW_MAXIMIZE
                    return {"ok": True}
                if win:
                    win.toggle_fullscreen()
                return {"ok": True}
            return {"ok": False, "error": "Azione finestra non valida"}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def update_remote_urls(self, api_server_url=None, update_manifest_url=None) -> dict:
        if api_server_url is not None:
            clean_api = str(api_server_url).strip().rstrip("/")
            self.cfg["api_server_url"] = clean_api
            self.cfg["backend_url"] = clean_api
        if update_manifest_url is not None:
            self.cfg["update_manifest_url"] = str(update_manifest_url).strip()
        save_config(self.cfg)
        return self.get_runtime_info()

    def fetch_remote_manifest(self, manifest_url: str) -> dict:
        url = str(manifest_url or "").strip()
        if not (url.startswith("http://") or url.startswith("https://")):
            return {"ok": False, "error": "URL di aggiornamento non valido (deve iniziare con https://)."}
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": f"Ponte-eBridge-AI/{self.cfg.get('installed_version', APP_VERSION_DEFAULT)}",
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                raw_bytes = resp.read(2 * 1024 * 1024)
                text = raw_bytes.decode("utf-8", errors="replace").strip()
                if text.startswith("<!") or text.lower().startswith("<html"):
                    return {
                        "ok": False,
                        "error": (
                            "L'URL configurato richiede l'accesso privato (es. anteprima AI Studio). "
                            "Pubblica l'app su un URL pubblico oppure inserisci un URL GitHub Releases in Impostazioni."
                        ),
                    }
                data = json.loads(text)
                if not isinstance(data, dict):
                    return {"ok": False, "error": "Manifest aggiornamenti non valido."}
                return data
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": f"Errore HTTP {exc.code} dal server aggiornamenti."}
        except Exception as exc:
            return {"ok": False, "error": f"Server aggiornamenti non raggiungibile: {exc}"}

    def apply_ota_update(self, bundle_url: str, target_version: str = "") -> dict:
        with self.update_lock:
            url = str(bundle_url or "").strip()
            if not (url.startswith("http://") or url.startswith("https://")):
                return {"ok": False, "error": "URL del pacchetto di aggiornamento non valido."}

            try:
                req = urllib.request.Request(
                    url,
                    headers={
                        "User-Agent": f"Ponte-eBridge-AI/{self.cfg.get('installed_version', APP_VERSION_DEFAULT)}",
                    },
                )
                with urllib.request.urlopen(req, timeout=60) as resp:
                    chunks = []
                    total = 0
                    while True:
                        chunk = resp.read(256 * 1024)
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > MAX_UPDATE_BYTES:
                            return {"ok": False, "error": "Pacchetto di aggiornamento troppo grande (oltre 60 MB)."}
                        chunks.append(chunk)
                    zip_bytes = b"".join(chunks)
            except Exception as exc:
                return {"ok": False, "error": f"Impossibile scaricare l'aggiornamento: {exc}"}

            staging_dir = os.path.join(APP_DATA_DIR, "webapp_staging")
            backup_dir = os.path.join(APP_DATA_DIR, "webapp_prev")

            try:
                if os.path.exists(staging_dir):
                    shutil.rmtree(staging_dir, ignore_errors=True)
                os.makedirs(staging_dir, exist_ok=True)
                staging_real = os.path.realpath(staging_dir)

                new_version = str(target_version or "").strip()

                with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
                    names = zf.namelist()
                    has_webapp_prefix = any(n.startswith("webapp/index.html") or n == "webapp/index.html" for n in names)
                    has_root_index = "index.html" in names
                    if not has_webapp_prefix and not has_root_index:
                        return {
                            "ok": False,
                            "error": "Il file ZIP scaricato non contiene una build valida di Ponte e-Bridge AI (index.html mancante).",
                        }

                    if "version.json" in names:
                        try:
                            vdata = json.loads(zf.read("version.json").decode("utf-8"))
                            if isinstance(vdata, dict) and vdata.get("version"):
                                new_version = str(vdata["version"]).strip()
                        except Exception:
                            pass

                    updated_desktop_runtime = False
                    if "app_desktop.py" in names:
                        try:
                            py_bytes = zf.read("app_desktop.py")
                            if len(py_bytes) > 2000 and b"def main()" in py_bytes:
                                tmp_py = os.path.join(APP_DATA_DIR, "app_desktop.py.tmp")
                                with open(tmp_py, "wb") as dst_py:
                                    dst_py.write(py_bytes)
                                os.replace(tmp_py, os.path.join(APP_DATA_DIR, "app_desktop.py"))
                                updated_desktop_runtime = True
                        except Exception:
                            pass

                    if "app_icon.ico" in names:
                        try:
                            ico_bytes = zf.read("app_icon.ico")
                            if len(ico_bytes) > 512:
                                tmp_ico = os.path.join(APP_DATA_DIR, "app_icon.ico.tmp")
                                with open(tmp_ico, "wb") as dst_ico:
                                    dst_ico.write(ico_bytes)
                                os.replace(tmp_ico, os.path.join(APP_DATA_DIR, "app_icon.ico"))
                                updated_desktop_runtime = True
                        except Exception:
                            pass

                    for member in zf.infolist():
                        raw_name = member.filename.replace("\\\\", "/")
                        if member.is_dir() or raw_name.endswith("/"):
                            continue

                        if has_webapp_prefix:
                            if not raw_name.startswith("webapp/"):
                                continue
                            rel_path = raw_name[len("webapp/"):]
                        else:
                            if raw_name in ("version.json", "app_desktop.py", "app_icon.ico"):
                                continue
                            rel_path = raw_name

                        rel_path = rel_path.lstrip("/")
                        if not rel_path or ".." in rel_path.split("/"):
                            continue

                        dest_path = os.path.realpath(os.path.join(staging_dir, rel_path))
                        if not dest_path.startswith(staging_real + os.sep):
                            continue

                        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
                        with zf.open(member, "r") as src, open(dest_path, "wb") as dst:
                            shutil.copyfileobj(src, dst)

                if not os.path.exists(os.path.join(staging_dir, "index.html")):
                    return {"ok": False, "error": "Estrazione aggiornamento incompleta (index.html non trovato)."}

                if os.path.exists(backup_dir):
                    shutil.rmtree(backup_dir, ignore_errors=True)
                try:
                    if os.path.exists(LIVE_WEBAPP_DIR):
                        os.replace(LIVE_WEBAPP_DIR, backup_dir)
                    os.replace(staging_dir, LIVE_WEBAPP_DIR)
                except OSError:
                    shutil.copytree(staging_dir, LIVE_WEBAPP_DIR, dirs_exist_ok=True)
                    shutil.rmtree(staging_dir, ignore_errors=True)

                shutil.rmtree(backup_dir, ignore_errors=True)

                if new_version:
                    self.cfg["installed_version"] = new_version
                    save_config(self.cfg)

                return {
                    "ok": True,
                    "needsRestart": updated_desktop_runtime,
                    "installedVersion": str(self.cfg.get("installed_version") or new_version or APP_VERSION_DEFAULT),
                }
            except zipfile.BadZipFile:
                return {"ok": False, "error": "Il pacchetto scaricato non e un archivio ZIP valido."}
            except Exception as exc:
                return {"ok": False, "error": f"Errore durante l'installazione dell'aggiornamento: {exc}"}

    def open_ade_portal(self) -> dict:
        webbrowser.open("https://ivaservizi.agenziaentrate.gov.it/portale/")
        return {"ok": True}

    def start_blue_border(self, label: str = "AI ATTIVA SU WINDOWS · ESC PER FERMARE") -> dict:
        if not self.cfg.get("blue_border_enabled", True):
            return {"ok": True}
        self.stop_blue_border()
        try:
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            clean_label = label or "AI ATTIVA SU WINDOWS · ESC PER FERMARE"
            cmd = (
                [sys.executable, "--overlay", clean_label]
                if FROZEN
                else [sys.executable, os.path.abspath(__file__), "--overlay", clean_label]
            )
            self.overlay_proc = subprocess.Popen(cmd, creationflags=creation_flags)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def stop_blue_border(self) -> dict:
        self.stop_event.set()
        if self.overlay_proc is not None:
            try:
                self.overlay_proc.terminate()
            except Exception:
                pass
            self.overlay_proc = None
        return {"ok": True}

    def _get_primary_monitor_rect(self) -> tuple:
        """Restituisce (left, top, width, height) in PIXEL FISICI REALI del monitor primario (2K/4K/DPI-safe).
        Unica fonte di verita condivisa tra cattura schermo, cursore, click Win32 e controlli Win32!"""
        try:
            with mss.mss() as sct:
                mon = _primary_monitor(sct)
                return (
                    int(mon.get("left", 0)),
                    int(mon.get("top", 0)),
                    max(1, int(mon.get("width", 1920))),
                    max(1, int(mon.get("height", 1080))),
                )
        except Exception:
            w, h = pyautogui.size()
            return (0, 0, max(1, int(w)), max(1, int(h)))

    def _norm_to_px(self, x_norm: float, y_norm: float) -> tuple:
        """Converte coordinate normalizzate 0..1000 nei PIXEL FISICI REALI esatti su monitor 2K/4K/DPI."""
        mon_l, mon_t, mon_w, mon_h = self._get_primary_monitor_rect()
        nx = max(0.0, min(1000.0, float(x_norm)))
        ny = max(0.0, min(1000.0, float(y_norm)))
        px = mon_l + max(2, min(mon_w - 2, int(round((nx / 1000.0) * mon_w))))
        py = mon_t + max(2, min(mon_h - 2, int(round((ny / 1000.0) * mon_h))))
        return (px, py)

    def _get_cursor_pos(self) -> tuple:
        try:
            from ctypes import wintypes

            pt = wintypes.POINT()
            if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
                return (int(pt.x), int(pt.y))
        except Exception:
            pass
        try:
            p = pyautogui.position()
            return (int(p.x), int(p.y))
        except Exception:
            return (-1, -1)

    def _win32_move_physical(self, target_x: int, target_y: int, duration: float = 0.06) -> None:
        """Sposta il cursore ai PIXEL FISICI REALI con curva fluida ease-in-out calibrata sulla velocita
        (zero distorsioni DPI su monitor 2K/4K, reattivo in Fast/Normal e hover affidabile in Chrome, RDP ed e-Bridge)."""
        user32 = ctypes.windll.user32
        sx, sy = self._get_cursor_pos()
        tx, ty = int(target_x), int(target_y)
        if sx >= 0 and sy >= 0:
            dist = ((tx - sx) ** 2 + (ty - sy) ** 2) ** 0.5
            base_dur = float(duration or 0.0)
            if dist > 6 and base_dur > 0.006:
                # Calibra tetto massimo sul profilo velocita: fast <=0.11s, normal <=0.19s, safe <=0.29s
                max_cap = 0.29 if base_dur >= 0.055 else 0.14 if base_dur >= 0.025 else 0.09
                dist_scale = 0.028 + dist / 6500.0
                eff_dur = max(base_dur, min(max_cap, dist_scale))
                steps = max(4, min(22, int(eff_dur / 0.008)))
                step_sleep = eff_dur / float(steps)
                for i in range(1, steps + 1):
                    t = i / float(steps)
                    # Curva smoothstep cubica ease-in-out
                    ease = t * t * (3.0 - 2.0 * t)
                    ix = int(round(sx + (tx - sx) * ease))
                    iy = int(round(sy + (ty - sy) * ease))
                    user32.SetCursorPos(ix, iy)
                    time.sleep(step_sleep)
        user32.SetCursorPos(tx, ty)
        # Verifica di sicurezza: se il sistema/RDP ha applicato drift, riallinea esattamente al pixel target
        ax, ay = self._get_cursor_pos()
        if ax != tx or ay != ty:
            user32.SetCursorPos(tx, ty)

    def _win32_mouse_event(self, flags: int) -> None:
        from ctypes import wintypes

        INPUT_MOUSE = 0

        class MOUSEINPUT(ctypes.Structure):
            _fields_ = [
                ("dx", wintypes.LONG),
                ("dy", wintypes.LONG),
                ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class KEYBDINPUT(ctypes.Structure):
            _fields_ = [
                ("wVk", wintypes.WORD),
                ("wScan", wintypes.WORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class HARDWAREINPUT(ctypes.Structure):
            _fields_ = [
                ("uMsg", wintypes.DWORD),
                ("wParamL", wintypes.WORD),
                ("wParamH", wintypes.WORD),
            ]

        class INPUT_UNION(ctypes.Union):
            _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]

        class INPUT(ctypes.Structure):
            _fields_ = [("type", wintypes.DWORD), ("union", INPUT_UNION)]

        inp = INPUT(type=INPUT_MOUSE)
        inp.union.mi = MOUSEINPUT(0, 0, 0, flags, 0, 0)
        ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))

    def _win32_click_at(
        self,
        px: int,
        py: int,
        double_click: bool = False,
        right_click: bool = False,
        move_duration: float = 0.06,
        triple_click: bool = False,
        input_target=None,
    ) -> None:
        """Click fisico Win32 diretto su (px, py) — movimento fluido + assestamento hover + supporto singolo/doppio/triplo/destro 1:1."""
        MOUSEEVENTF_LEFTDOWN = 0x0002
        MOUSEEVENTF_LEFTUP = 0x0004
        MOUSEEVENTF_RIGHTDOWN = 0x0008
        MOUSEEVENTF_RIGHTUP = 0x0010

        self._win32_move_physical(px, py, duration=move_duration)
        time.sleep(0.024)
        self._check_stop()  # last moment before the button goes down
        self._verify_screen_target(input_target, (px, py))
        if right_click:
            self._win32_mouse_event(MOUSEEVENTF_RIGHTDOWN)
            time.sleep(0.016)
            self._win32_mouse_event(MOUSEEVENTF_RIGHTUP)
        elif triple_click:
            for c_idx in range(3):
                self._win32_mouse_event(MOUSEEVENTF_LEFTDOWN)
                time.sleep(0.012)
                self._win32_mouse_event(MOUSEEVENTF_LEFTUP)
                if c_idx < 2:
                    time.sleep(0.042)
        elif double_click:
            self._win32_mouse_event(MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.014)
            self._win32_mouse_event(MOUSEEVENTF_LEFTUP)
            time.sleep(0.045)
            self._win32_mouse_event(MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.014)
            self._win32_mouse_event(MOUSEEVENTF_LEFTUP)
        else:
            self._win32_mouse_event(MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.016)
            self._win32_mouse_event(MOUSEEVENTF_LEFTUP)

    def _draw_cursor_on_image(self, img, mon_left: int, mon_top: int, mon_w: int, mon_h: int) -> tuple:
        """Disegna il cursore reale di Windows sullo screenshot cosi l'AI vede SEMPRE dov'e il mouse!"""
        cx_phys, cy_phys = self._get_cursor_pos()
        rel_x = cx_phys - mon_left
        rel_y = cy_phys - mon_top
        if rel_x < 0 or rel_y < 0 or rel_x >= mon_w or rel_y >= mon_h:
            return (-1, -1)
        try:
            draw = ImageDraw.Draw(img)
            scale = max(1.0, mon_w / 1600.0)
            r = int(round(10 * scale))
            # Piccolo cerchio rosso nitido attorno alla punta del cursore + freccia bianca/nera
            draw.ellipse((rel_x - r, rel_y - r, rel_x + r, rel_y + r), outline=(239, 68, 68), width=max(2, int(round(2.5 * scale))))
            arrow = [
                (rel_x, rel_y),
                (rel_x, rel_y + int(round(20 * scale))),
                (rel_x + int(round(6 * scale)), rel_y + int(round(15 * scale))),
                (rel_x + int(round(14 * scale)), rel_y + int(round(15 * scale))),
            ]
            draw.polygon(arrow, fill=(255, 255, 255), outline=(15, 23, 42))
        except Exception:
            pass
        norm_x = int(round((rel_x / float(mon_w)) * 1000.0))
        norm_y = int(round((rel_y / float(mon_h)) * 1000.0))
        return (max(0, min(1000, norm_x)), max(0, min(1000, norm_y)))

    def capture_screen_jpeg(self, hd: bool = False, max_side_override: int = 0, quality_override: int = 0) -> dict:
        try:
            with mss.mss() as sct:
                monitor = _primary_monitor(sct)
                shot = sct.grab(monitor)
                img = Image.frombytes("RGB", shot.size, shot.rgb)
                mon_l = int(monitor.get("left", 0))
                mon_t = int(monitor.get("top", 0))

            orig_w, orig_h = img.size
            cursor_x, cursor_y = self._draw_cursor_on_image(img, mon_l, mon_t, orig_w, orig_h)
            if max_side_override and max_side_override >= 640:
                max_side = min(2560, int(max_side_override))
            else:
                max_side = 1440 if hd else 1024
            if quality_override and 40 <= quality_override <= 96:
                quality = int(quality_override)
            else:
                quality = 80 if hd else 66
            if orig_w > max_side or orig_h > max_side:
                resample = Image.Resampling.BICUBIC if hd else Image.Resampling.BILINEAR
                img.thumbnail((max_side, max_side), resample)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return {
                "ok": True,
                "dataUrl": f"data:image/jpeg;base64,{b64}",
                "width": orig_w,
                "height": orig_h,
                "cursorX": cursor_x,
                "cursorY": cursor_y,
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def capture_screen_crop(self, x_norm: float, y_norm: float, radius_norm: float = 120.0) -> dict:
        """Cattura un ritaglio lossless 1:1 attorno a (x_norm, y_norm) per Micro-Zoom 4x ad altissima precisione."""
        try:
            cx = max(0.0, min(1000.0, float(x_norm)))
            cy = max(0.0, min(1000.0, float(y_norm)))
            rad = max(45.0, min(260.0, float(radius_norm or 120.0)))

            xmin = max(0.0, cx - rad)
            xmax = min(1000.0, cx + rad)
            ymin = max(0.0, cy - rad)
            ymax = min(1000.0, cy + rad)

            if xmax - xmin < rad * 1.4:
                if xmin <= 0.1:
                    xmax = min(1000.0, rad * 2.0)
                else:
                    xmin = max(0.0, 1000.0 - rad * 2.0)
            if ymax - ymin < rad * 1.4:
                if ymin <= 0.1:
                    ymax = min(1000.0, rad * 2.0)
                else:
                    ymin = max(0.0, 1000.0 - rad * 2.0)

            with mss.mss() as sct:
                monitor = _primary_monitor(sct)
                shot = sct.grab(monitor)
                img = Image.frombytes("RGB", shot.size, shot.rgb)

            orig_w, orig_h = img.size
            left = max(0, min(orig_w - 2, int(round((xmin / 1000.0) * orig_w))))
            top = max(0, min(orig_h - 2, int(round((ymin / 1000.0) * orig_h))))
            right = max(left + 2, min(orig_w, int(round((xmax / 1000.0) * orig_w))))
            bottom = max(top + 2, min(orig_h, int(round((ymax / 1000.0) * orig_h))))

            cropped = img.crop((left, top, right, bottom))
            cw, ch = cropped.size
            if cw < 720 and ch < 720:
                scale = min(3.0, 720.0 / max(1, max(cw, ch)))
                cropped = cropped.resize(
                    (max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))),
                    Image.Resampling.LANCZOS,
                )

            buf = io.BytesIO()
            cropped.save(buf, format="JPEG", quality=92)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return {
                "ok": True,
                "dataUrl": f"data:image/jpeg;base64,{b64}",
                "bounds": {
                    "xmin": round((left / float(orig_w)) * 1000.0, 2),
                    "ymin": round((top / float(orig_h)) * 1000.0, 2),
                    "xmax": round((right / float(orig_w)) * 1000.0, 2),
                    "ymax": round((bottom / float(orig_h)) * 1000.0, 2),
                },
                "width": cropped.size[0],
                "height": cropped.size[1],
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def _win32_child_controls(self, fg_hwnd: int, mon_l: int, mon_t: int, screen_w: int, screen_h: int, max_controls: int) -> list:
        """Ispezione nativa Win32 (EnumChildWindows): velocissima e accurata su app classiche
        (Excel, e-Bridge, RDP, browser), ma CIECA sulle app moderne XAML/WinUI (Gestione attività,
        Impostazioni) che non espongono HWND figli per ogni controllo."""
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        controls: list = []
        seen_keys = set()
        ENUM_CHILD_CB = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        def _cb(child_hwnd, _lparam):
            if len(controls) >= max_controls:
                return False
            try:
                if not user32.IsWindowVisible(child_hwnd):
                    return True
                rect = wintypes.RECT()
                if not user32.GetWindowRect(child_hwnd, ctypes.byref(rect)):
                    return True
                w_px = rect.right - rect.left
                h_px = rect.bottom - rect.top
                rel_l = rect.left - mon_l
                rel_t = rect.top - mon_t
                rel_r = rect.right - mon_l
                rel_b = rect.bottom - mon_t
                if w_px < 10 or h_px < 10 or rel_r <= 0 or rel_b <= 0:
                    return True
                if rel_l >= screen_w or rel_t >= screen_h:
                    return True

                cls_buf = ctypes.create_unicode_buffer(128)
                user32.GetClassNameW(child_hwnd, cls_buf, 128)
                cls_name = cls_buf.value.strip()

                t_len = user32.GetWindowTextLengthW(child_hwnd)
                text_val = ""
                if 0 < t_len <= 180:
                    t_buf = ctypes.create_unicode_buffer(t_len + 1)
                    user32.GetWindowTextW(child_hwnd, t_buf, t_len + 1)
                    text_val = t_buf.value.strip().replace("\\r", " ").replace("\\n", " ")[:120]
                if self._is_editable_class(cls_name):
                    # GetWindowText NON legge il valore dei campi di un'altra app (solo la caption):
                    # senza questo l'AI vedeva vuoti tutti i campi di e-Bridge.
                    live_val = self._read_hwnd_text(int(child_hwnd), 180)
                    if live_val:
                        text_val = live_val[:120]

                cls_low = cls_name.lower()
                is_interactive = any(
                    tok in cls_low
                    for tok in ("edit", "button", "combo", "list", "tree", "tab", "grid", "toolbar", "menu")
                )
                if not is_interactive and not text_val:
                    return True

                cx = int(round(((rel_l + rel_r) / 2.0 / screen_w) * 1000.0))
                cy = int(round(((rel_t + rel_b) / 2.0 / screen_h) * 1000.0))
                nw = max(1, int(round((w_px / float(screen_w)) * 1000.0)))
                nh = max(1, int(round((h_px / float(screen_h)) * 1000.0)))
                if cx < 0 or cx > 1000 or cy < 0 or cy > 1000:
                    return True

                dedupe = (cls_name, text_val, cx // 4, cy // 4)
                if dedupe in seen_keys:
                    return True
                seen_keys.add(dedupe)

                controls.append(
                    {
                        "id": f"c{len(controls) + 1}",
                        "className": cls_name,
                        "text": text_val,
                        "x": cx,
                        "y": cy,
                        "w": nw,
                        "h": nh,
                        "enabled": bool(user32.IsWindowEnabled(child_hwnd)),
                    }
                )
            except Exception:
                pass
            return True

        user32.EnumChildWindows(fg_hwnd, ENUM_CHILD_CB(_cb), 0)
        return controls

    # Costanti stabili del namespace pubblico UI Automation (Microsoft, invariate da Windows 7):
    # usate per riconoscere i control-type SENZA dipendere dai binding generati da comtypes.
    _UIA_CONTROL_TYPE_NAMES = {
        50000: "Button", 50001: "Calendar", 50002: "CheckBox", 50003: "ComboBox",
        50004: "Edit", 50005: "Hyperlink", 50006: "Image", 50007: "ListItem",
        50008: "List", 50009: "Menu", 50010: "MenuBar", 50011: "MenuItem",
        50012: "ProgressBar", 50013: "RadioButton", 50014: "ScrollBar", 50015: "Slider",
        50016: "Spinner", 50017: "StatusBar", 50018: "Tab", 50019: "TabItem",
        50020: "Text", 50021: "ToolBar", 50022: "ToolTip", 50023: "Tree",
        50024: "TreeItem", 50026: "Group", 50028: "DataGrid", 50029: "DataItem",
        50030: "Document", 50031: "SplitButton", 50033: "Pane", 50034: "Header",
        50035: "HeaderItem", 50036: "Table", 50037: "TitleBar",
    }
    _UIA_INTERACTIVE_TYPE_IDS = {
        50000, 50002, 50003, 50004, 50005, 50007, 50011, 50013, 50015,
        50016, 50019, 50024, 50029, 50031,
    }
    # Solo i controlli che accettano davvero testo digitato (Edit, ComboBox editabile).
    # NON include Document: in Chrome/Edge la pagina intera puo' risultare "Document" quando
    # nessun campo e' a fuoco, quindi trattarlo come sicuro farebbe comunque Ctrl+A sulla pagina.
    _UIA_TEXT_INPUT_TYPE_IDS = {50003, 50004}

    def _focused_control_type_id(self) -> int:
        """ControlType UIA dell'elemento che ha ORA il focus (0 = sconosciuto/non disponibile, es. dentro
        Remote Desktop dove UIA locale non vede il contenuto remoto). Serve per non premere Ctrl+A alla
        cieca quando il click precedente non e' davvero atterrato su un campo di testo (es. bersaglio piccolo
        mancato): in quel caso il focus resta sulla pagina/finestra e Ctrl+A selezionerebbe tutto."""
        automation, _walker = self._ensure_uia()
        if automation is None:
            return 0
        try:
            elem = automation.GetFocusedElement()
            if elem is None:
                return 0
            return int(elem.CurrentControlType or 0)
        except Exception:
            return 0

    def _focus_is_text(self, fg: dict):
        """True = il focus e' in un campo di testo, False = no, None = non si sa."""
        ctrl_type = 0
        # Dopo un click il browser aggiorna il focus con un attimo di ritardo.
        for attempt in range(5 if fg.get("isBrowser") else 1):
            if attempt:
                time.sleep(0.06)
            ctrl_type = self._focused_control_type_id()
            if ctrl_type in self._UIA_TEXT_INPUT_TYPE_IDS:
                return True
        return False if ctrl_type else None

    def _select_field_text(self, fg: dict, gap: float) -> bool:
        """Seleziona il testo del SOLO campo attivo. Unico punto dell'app che preme Ctrl+A per conto suo:
        se il click ha mancato il campo non preme niente, altrimenti si selezionerebbe tutta la pagina."""
        proc = str(fg.get("processName") or "").lower()
        # In Remote Desktop UIA vede solo il contenitore: si seleziona la riga del campo, mai la pagina.
        state = None if proc == "mstsc.exe" else self._focus_is_text(fg)
        if state is False or (state is None and proc in ("taskmgr.exe", "explorer.exe", "systemsettings.exe")):
            return False
        if state:
            pyautogui.hotkey("ctrl", "a")
        else:
            pyautogui.press("end")
            time.sleep(gap)
            pyautogui.hotkey("shift", "home")
        time.sleep(gap)
        return True

    def _blocks_select_all(self, keys: list) -> bool:
        """Ctrl+A chiesto dall'AI in un browser senza un campo attivo: selezionerebbe tutta la pagina."""
        if set(keys) != {"ctrl", "a"}:
            return False
        fg = self._get_foreground_info()
        return bool(fg.get("isBrowser") and not fg.get("isExcel") and not self._focus_is_text(fg))

    def _ensure_uia(self):
        """COM objects belong to the thread/apartment that created them."""
        state = self._uia_thread
        if not hasattr(state, "automation"):
            state.automation, state.walker = None, None
            try:
                import comtypes.client
                comtypes.CoInitialize()
                state.initialized = True
                comtypes.client.GetModule("UIAutomationCore.dll")
                from comtypes.gen import UIAutomationClient as UIA

                state.automation = comtypes.client.CreateObject(UIA.CUIAutomation, interface=UIA.IUIAutomation)
                state.walker = state.automation.ControlViewWalker
                state.module = UIA
            except Exception as exc:
                log_diag(f"UI Automation non disponibile sul thread: {exc}")
        return state.automation, state.walker

    def _release_thread_uia(self):
        initialized = getattr(self._uia_thread, "initialized", False)
        self._uia_thread.__dict__.clear()
        if initialized:
            import comtypes
            comtypes.CoUninitialize()

    def _uia_add_item(self, controls, seen_keys, ctrl_type_id, raw_name, offscreen, rect, enabled, value_fn, mon_l, mon_t, screen_w, screen_h) -> None:
        """Filtra un elemento UIA e lo aggiunge (coordinate centro 0..1000). Condiviso da walker e cache."""
        name_val = " ".join(str(raw_name or "").split())[:120]
        if ctrl_type_id not in self._UIA_INTERACTIVE_TYPE_IDS and not name_val:
            return
        if offscreen:
            return
        w_px = int(rect.right - rect.left)
        h_px = int(rect.bottom - rect.top)
        if w_px < 6 or h_px < 6:
            return
        rel_l = rect.left - mon_l
        rel_t = rect.top - mon_t
        rel_r = rect.right - mon_l
        rel_b = rect.bottom - mon_t
        if rel_r <= 0 or rel_b <= 0 or rel_l >= screen_w or rel_t >= screen_h:
            return
        cx = int(round(((rel_l + rel_r) / 2.0 / screen_w) * 1000.0))
        cy = int(round(((rel_t + rel_b) / 2.0 / screen_h) * 1000.0))
        if cx < 0 or cx > 1000 or cy < 0 or cy > 1000:
            return
        type_name = self._UIA_CONTROL_TYPE_NAMES.get(ctrl_type_id, "Control")
        dedupe = (type_name, name_val, cx // 3, cy // 3)
        if dedupe in seen_keys:
            return
        seen_keys.add(dedupe)
        item = {
            "id": f"u{len(controls) + 1}",
            "className": type_name,
            "text": name_val,
            "x": cx,
            "y": cy,
            "w": max(1, int(round((w_px / float(screen_w)) * 1000.0))),
            "h": max(1, int(round((h_px / float(screen_h)) * 1000.0))),
            "enabled": bool(enabled),
        }
        if value_fn is not None and ctrl_type_id in self._UIA_TEXT_INPUT_TYPE_IDS:
            item["value"] = value_fn()
        controls.append(item)

    def _uia_controls_cached(self, root, mon_l: int, mon_t: int, screen_w: int, screen_h: int, max_controls: int, read_values: bool) -> list:
        """Via rapida: UNA sola chiamata cross-process (FindAllBuildCache) porta tutte le proprieta' in
        cache, invece di 5-6 chiamate COM per OGNI elemento del walker. Su Chrome/AdE e' molte volte piu'
        veloce. Qualsiasi errore -> eccezione, e il chiamante torna al walker classico."""
        automation = self._uia_thread.automation
        cache = automation.CreateCacheRequest()
        # BoundingRectangle, ControlType, Name, IsEnabled, IsOffscreen (+ Value.Value)
        for prop_id in (30001, 30003, 30005, 30010, 30022):
            cache.AddProperty(prop_id)
        if read_values:
            cache.AddProperty(30045)
            cache.AddProperty(30019)  # IsPassword: never read a password field's value
        found = root.FindAllBuildCache(4, automation.ControlViewCondition, cache)  # TreeScope_Descendants
        controls: list = []
        seen_keys = set()
        page = None  # rettangolo della pagina web (Document piu' grande), in 0..1000
        total = int(found.Length or 0)
        for i in range(min(total, 4000)):
            if len(controls) >= max(max_controls, 600):
                break
            try:
                el = found.GetElement(i)
                if int(el.CachedControlType or 0) == 50030 and not el.CachedIsOffscreen:
                    r = el.CachedBoundingRectangle
                    box = (
                        (r.left - mon_l) * 1000.0 / screen_w, (r.top - mon_t) * 1000.0 / screen_h,
                        (r.right - mon_l) * 1000.0 / screen_w, (r.bottom - mon_t) * 1000.0 / screen_h,
                    )
                    if page is None or (box[2] - box[0]) * (box[3] - box[1]) > (page[2] - page[0]) * (page[3] - page[1]):
                        page = box
                value_fn = None
                if read_values:
                    value_fn = lambda e=el: "" if e.GetCachedPropertyValue(30019) else " ".join(str(e.GetCachedPropertyValue(30045) or "").split())[:240]
                self._uia_add_item(
                    controls,
                    seen_keys,
                    int(el.CachedControlType or 0),
                    el.CachedName,
                    bool(el.CachedIsOffscreen),
                    el.CachedBoundingRectangle,
                    bool(el.CachedIsEnabled),
                    value_fn,
                    mon_l, mon_t, screen_w, screen_h,
                )
            except Exception:
                continue
        return self._rank_controls(controls, page, max_controls)

    def _rank_controls(self, controls: list, page, max_controls: int) -> list:
        """Tiene i controlli piu' utili quando sono troppi: prima quelli cliccabili DENTRO la pagina, poi il suo
        testo, poi la barra del browser. Senza questo, preferiti e schede di Chrome riempivano la lista."""
        clickable = {self._UIA_CONTROL_TYPE_NAMES.get(t) for t in self._UIA_INTERACTIVE_TYPE_IDS}

        def _rank(c):
            in_page = page is None or (page[0] <= c["x"] <= page[2] and page[1] <= c["y"] <= page[3])
            c["inPage"] = in_page
            return (0 if in_page else 2) + (0 if c["className"] in clickable else 1)

        order = sorted(range(len(controls)), key=lambda i: (_rank(controls[i]), i))[:max_controls]
        kept = [controls[i] for i in sorted(order)]
        for n, c in enumerate(kept):
            c["id"] = f"u{n + 1}"
        return kept

    def _uia_controls(self, fg_hwnd: int, mon_l: int, mon_t: int, screen_w: int, screen_h: int, max_controls: int, time_budget_s: float = 1.1, read_values: bool = False, visited_budget: int = 500) -> list:
        """Cammina l'albero UI Automation reale della finestra in primo piano: UNICO modo affidabile
        di vedere i controlli delle app moderne XAML/WinUI di Windows 11 (Gestione attivita, Impostazioni,
        Esplora file nuovo stile) che EnumChildWindows non vede affatto."""
        automation, walker = self._ensure_uia()
        if automation is None or walker is None:
            return []
        try:
            root = automation.ElementFromHandle(fg_hwnd)
        except Exception:
            return []
        if root is None:
            return []
        try:
            fast = self._uia_controls_cached(root, mon_l, mon_t, screen_w, screen_h, max_controls, read_values)
            if fast:
                return fast
        except Exception as exc:
            if not getattr(self, "_uia_cache_warned", False):
                self._uia_cache_warned = True
                log_diag(f"UIA cache non disponibile, uso il walker: {exc}")

        controls: list = []
        seen_keys = set()
        deadline = time.monotonic() + max(0.3, time_budget_s)
        stack = [(root, 0)]

        while stack and len(controls) < max_controls and visited_budget > 0:
            if time.monotonic() > deadline:
                break
            node, depth = stack.pop()
            visited_budget -= 1
            try:
                if depth > 12:
                    continue
                children = []
                child = walker.GetFirstChildElement(node)
                while child is not None:
                    children.append(child)
                    if len(children) >= 60:
                        break
                    child = walker.GetNextSiblingElement(child)
                for c in reversed(children):
                    stack.append((c, depth + 1))

                self._uia_add_item(
                    controls,
                    seen_keys,
                    int(node.CurrentControlType or 0),
                    node.CurrentName,
                    bool(node.CurrentIsOffscreen),
                    node.CurrentBoundingRectangle,
                    bool(node.CurrentIsEnabled),
                    (lambda n=node: self._uia_value(n)) if read_values else None,
                    mon_l, mon_t, screen_w, screen_h,
                )
            except Exception:
                continue
        return controls

    def get_foreground_controls(self, max_controls: int = 45) -> dict:
        """Ispezione dei controlli della finestra in primo piano, calibrata sui PIXEL FISICI REALI
        del monitor 2K/4K. Usa EnumChildWindows Win32 (velocissimo) per le app classiche; se questo
        non trova praticamente nulla (tipico delle app moderne XAML/WinUI di Windows 11 come Gestione
        attivita o Impostazioni), passa automaticamente a UI Automation reale (comtypes) cosi l'AI
        vede SEMPRE i controlli veri invece di tirare a indovinare sulla griglia."""
        try:
            fg = self._get_foreground_info()
            fg_hwnd = int(fg.get("hwnd") or 0)
            if not fg_hwnd or fg.get("isSelf"):
                return {"ok": True, "controls": [], "foreground": fg}

            mon_l, mon_t, screen_w, screen_h = self._get_primary_monitor_rect()
            if screen_w <= 0 or screen_h <= 0:
                return {"ok": True, "controls": [], "foreground": fg}

            # Un browser non ha HWND per i suoi campi: i pochi che espone sono contenitori inutili.
            controls = [] if fg.get("isBrowser") else self._win32_child_controls(fg_hwnd, mon_l, mon_t, screen_w, screen_h, max_controls)
            source = "win32"
            is_rdp = str(fg.get("processName") or "").lower() == "mstsc.exe"
            if is_rdp:
                # Dentro Remote Desktop non c'e' nulla da leggere: niente walk UIA (fino a ~1 s per step).
                controls = []
            elif len(controls) < 3:
                uia_controls = self._uia_controls(fg_hwnd, mon_l, mon_t, screen_w, screen_h, max_controls, read_values=True)
                if len(uia_controls) > len(controls):
                    controls = uia_controls
                    source = "uia"
            app_key = self._derive_context_key_from_fg(fg)
            remembered_hints = self.recall_ui_hints(app_key, fg_rect=fg.get("rect"))
            return {
                "ok": True,
                "controls": controls,
                "foreground": fg,
                "controlsSource": source,
                "rememberedHints": remembered_hints,
                "appKey": app_key,
            }
        except Exception as exc:
            return {"ok": False, "controls": [], "error": str(exc)}

    _EDITABLE_CLASS_TOKENS = ("edit", "combo", "maskedit", "currencyedit", "numedit", "dbedit")

    def _is_editable_class(self, cls_name: str) -> bool:
        low = str(cls_name or "").lower()
        return any(tok in low for tok in self._EDITABLE_CLASS_TOKENS)

    def _read_hwnd_text(self, hwnd: int, limit: int = 400) -> str:
        """Valore REALE di un campo Win32 di un'altra app via WM_GETTEXT, con timeout (mai bloccarsi su app appese)."""
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            WM_GETTEXT = 0x000D
            WM_GETTEXTLENGTH = 0x000E
            SMTO_ABORTIFHUNG = 0x0002
            res = ctypes.c_size_t(0)
            if not user32.SendMessageTimeoutW(wintypes.HWND(hwnd), WM_GETTEXTLENGTH, 0, 0, SMTO_ABORTIFHUNG, 150, ctypes.byref(res)):
                return ""
            n = min(int(res.value), int(limit))
            if n <= 0:
                return ""
            buf = ctypes.create_unicode_buffer(n + 1)
            if not user32.SendMessageTimeoutW(wintypes.HWND(hwnd), WM_GETTEXT, n + 1, buf, SMTO_ABORTIFHUNG, 150, ctypes.byref(res)):
                return ""
            return " ".join(buf.value.split())
        except Exception:
            return ""

    def _uia_value(self, node) -> str:
        """Valore di un campo UI Automation (ValuePattern): input web di Chrome/Edge, WPF, WinUI."""
        try:
            uia_mod = getattr(self._uia_thread, "module", None)
            if uia_mod is None or node is None:
                return ""
            if bool(getattr(node, "CurrentIsPassword", False)):
                return ""
            pat = node.GetCurrentPattern(10002)  # UIA_ValuePatternId
            if not pat:
                return ""
            vp = pat.QueryInterface(uia_mod.IUIAutomationValuePattern)
            return " ".join(str(vp.CurrentValue or "").split())[:240]
        except Exception:
            return ""

    @staticmethod
    def _nearest_label(field: dict, texts: list) -> str:
        """Etichetta di un campo = testo statico piu' vicino sulla stessa riga a sinistra, oppure subito sopra."""
        best = None
        best_score = 10 ** 9
        f_left = field["x"] - field["w"] / 2.0
        f_h = max(int(field.get("h") or 0), 8)
        for t in texts:
            txt = str(t.get("text") or "").strip()
            if not txt or len(txt) > 60:
                continue
            t_right = t["x"] + t.get("w", 0) / 2.0
            dy = field["y"] - t["y"]
            if abs(dy) <= max(f_h, int(t.get("h") or 0), 10) and t_right <= f_left + 6:
                score = f_left - t_right
            elif 0 < dy <= 3 * f_h + 12 and abs(t["x"] - field["x"]) <= max(field["w"], 80):
                score = 3 * dy + 10  # a label right above beats a far one on the same row
            else:
                continue
            if score < best_score:
                best_score = score
                best = txt
        return (best or "").rstrip(":").strip()

    @staticmethod
    def _ebridge_window(query: str, wins: list):
        """Finestra di e-Bridge: programma locale se c'e', altrimenti la finestra Remote Desktop (il cui titolo
        e' il nome del server). Mai una scheda del browser che ha solo 'e-Bridge' nel titolo. None = query diversa."""
        q = str(query or "").lower()
        if not any(tok in q for tok in ("bridge", "rdp", "remot", "buffetti", "mstsc")):
            return None
        browsers = ("chrome.exe", "brave.exe", "msedge.exe", "firefox.exe", "opera.exe")

        def _proc(w):
            return str(w.get("processName") or "").lower()

        if "bridge" in q or "buffetti" in q:
            for w in wins:
                title = str(w.get("title") or "").lower()
                if _proc(w) not in browsers and any(k in title for k in ("e-bridge", "ebridge", "buffetti")):
                    return w
        return next((w for w in wins if _proc(w) == "mstsc.exe"), None)

    def get_window_fields(self, title_query: str = "", max_items: int = 400) -> dict:
        """Mappa campi (etichetta -> valore) di una finestra, letta da Win32/UI Automation SENZA screenshot e
        SENZA AI: via veloce (~100-400ms) ed esatta per leggere e-Bridge, moduli e pagine AdE nel browser.
        title_query vuoto = finestra in primo piano; altrimenti la prima finestra il cui titolo (o processo)
        la contiene, anche se sta dietro (purche' non ridotta a icona)."""
        empty = {"fields": [], "texts": [], "buttons": []}
        try:
            fg = self._get_foreground_info()
            hwnd = int(fg.get("hwnd") or 0)
            title = str(fg.get("title") or "")
            proc = str(fg.get("processName") or "")
            q = str(title_query or "").strip().lower()
            if q:
                wins = [w for w in self.list_user_windows() if not w.get("isSelf")]
                match = self._ebridge_window(q, wins)
                if match is None:
                    match = next(
                        (w for w in wins if q in str(w.get("title") or "").lower() or q in str(w.get("processName") or "").lower()),
                        None,
                    )
                if match is None:
                    return dict(empty, ok=False, error=f"Nessuna finestra aperta contiene '{title_query}'.")
                if match.get("minimized"):
                    return dict(empty, ok=False, error="La finestra e' ridotta a icona: portala in primo piano prima di leggerla.")
                hwnd = int(match.get("hwnd") or 0)
                title = str(match.get("title") or "")
                proc = str(match.get("processName") or "")
            elif fg.get("isSelf"):
                return dict(empty, ok=False, error="In primo piano c'e' Ponte e-Bridge: indica quale finestra leggere.")
            if not hwnd:
                return dict(empty, ok=False, error="Nessuna finestra da leggere.")
            t_low = title.lower()
            if proc == "mstsc.exe" or "desktop remoto" in t_low or "remote desktop" in t_low:
                if hwnd != int(fg.get("hwnd") or 0):
                    return dict(empty, ok=False, error="Porta la finestra Remote Desktop in primo piano e rileggila.")
                return dict(
                    empty,
                    ok=True,
                    remote=True,
                    title=title,
                    processName=proc,
                    rect=self._hwnd_rect_norm(hwnd),
                    note="Finestra Remote Desktop: i campi remoti arrivano solo come immagine, serve la visione.",
                )

            mon_l, mon_t, sw, sh = self._get_primary_monitor_rect()
            raw = self._win32_child_controls(hwnd, mon_l, mon_t, sw, sh, max_items)
            source = "win32"
            if len(raw) < 6:
                uia = self._uia_controls(hwnd, mon_l, mon_t, sw, sh, max_items, time_budget_s=2.2, read_values=True, visited_budget=2500)
                if len(uia) > len(raw):
                    # Pagina web: solo il contenuto, non barra degli indirizzi, schede e preferiti.
                    raw = [c for c in uia if c.get("inPage", True)] or uia
                    source = "uia"

            inputs, texts, buttons = [], [], []
            for c in raw:
                cls = str(c.get("className") or "")
                low = cls.lower()
                if self._is_editable_class(cls):
                    inputs.append(c)
                elif low in ("static", "text", "tlabel", "label") or "static" in low or "label" in low:
                    texts.append(c)
                elif c.get("text"):
                    buttons.append(c)

            fields = []
            for c in inputs:
                if source == "uia":
                    label = str(c.get("text") or "").strip() or self._nearest_label(c, texts)
                    value = str(c.get("value") or "")
                else:
                    label = self._nearest_label(c, texts)
                    value = str(c.get("text") or "")
                fields.append(
                    {
                        "id": f"f{len(fields) + 1}",
                        "label": label,
                        "value": value,
                        "type": c.get("className"),
                        "x": c["x"],
                        "y": c["y"],
                        "w": c["w"],
                        "h": c["h"],
                        "enabled": bool(c.get("enabled", True)),
                    }
                )
            texts.sort(key=lambda t: (int(t["y"]) // 8, int(t["x"])))
            return {
                "ok": True,
                "remote": False,
                "title": title,
                "processName": proc,
                "source": source,
                "fields": fields,
                "texts": [{"text": t.get("text"), "x": t["x"], "y": t["y"]} for t in texts[:260]],
                "buttons": [
                    {"text": b.get("text"), "type": b.get("className"), "x": b["x"], "y": b["y"], "enabled": bool(b.get("enabled", True))}
                    for b in buttons[:60]
                ],
            }
        except Exception as exc:
            return dict(empty, ok=False, error=str(exc))

    def _hwnd_rect_norm(self, hwnd: int):
        """Rettangolo di una finestra in coordinate 0..1000 del monitor primario (None se non valido)."""
        try:
            from ctypes import wintypes

            rect = wintypes.RECT()
            if not ctypes.windll.user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(rect)):
                return None
            mon_l, mon_t, sw, sh = self._get_primary_monitor_rect()
            left = max(0, int(round(((rect.left - mon_l) / float(sw)) * 1000.0)))
            top = max(0, int(round(((rect.top - mon_t) / float(sh)) * 1000.0)))
            right = min(1000, int(round(((rect.right - mon_l) / float(sw)) * 1000.0)))
            bottom = min(1000, int(round(((rect.bottom - mon_t) / float(sh)) * 1000.0)))
            if right - left < 40 or bottom - top < 40:
                return None
            return {"left": left, "top": top, "width": right - left, "height": bottom - top}
        except Exception:
            return None

    def capture_ebridge_review(self, target):
        if not isinstance(target, dict):
            return {"ok": False, "error": "Schermata e-Bridge non verificata."}
        try:
            self._verify_screen_target(target)
            wins = [w for w in self.list_user_windows() if not w.get("isSelf")]
            window = self._ebridge_window("e-Bridge", wins)
            if not window or int(window.get("hwnd") or 0) != int(target["hwnd"]):
                return {"ok": False, "error": "La finestra di e-Bridge è cambiata."}
            rect = target["rect"]
            result = self.capture_rect_crop(rect["left"], rect["top"], rect["width"], rect["height"])
            self._verify_screen_target(target)
            return result
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def capture_rect_crop(self, left_n: float, top_n: float, width_n: float, height_n: float) -> dict:
        """Ritaglio a piena risoluzione di un rettangolo 0..1000 (es. la finestra Remote Desktop affiancata):
        piu' pixel per carattere = lettura dei campi e-Bridge molto piu' precisa e un'immagine piu' piccola."""
        try:
            l = max(0.0, min(999.0, float(left_n)))
            t = max(0.0, min(999.0, float(top_n)))
            r = max(l + 1.0, min(1000.0, l + float(width_n)))
            b = max(t + 1.0, min(1000.0, t + float(height_n)))
            with mss.mss() as sct:
                monitor = _primary_monitor(sct)
                shot = sct.grab(monitor)
                img = Image.frombytes("RGB", shot.size, shot.rgb)
            ow, oh = img.size
            box = (int(l / 1000.0 * ow), int(t / 1000.0 * oh), int(r / 1000.0 * ow), int(b / 1000.0 * oh))
            cropped = img.crop(box)
            cw, ch = cropped.size
            longest = max(cw, ch)
            if longest > 2000:
                k = 2000.0 / longest
                cropped = cropped.resize((max(1, int(cw * k)), max(1, int(ch * k))), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            cropped.save(buf, format="JPEG", quality=90)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return {
                "ok": True,
                "dataUrl": f"data:image/jpeg;base64,{b64}",
                "bounds": {
                    "left": round(box[0] / float(ow) * 1000.0, 2),
                    "top": round(box[1] / float(oh) * 1000.0, 2),
                    "width": round((box[2] - box[0]) / float(ow) * 1000.0, 2),
                    "height": round((box[3] - box[1]) / float(oh) * 1000.0, 2),
                },
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def _ocr_command(self) -> list:
        """Lettore di testo gia' dentro Windows 10/11 (Windows.Media.Ocr), tenuto acceso in un solo processo:
        nessuna AI, nessun pacchetto da installare, l'immagine non lascia il PC."""
        script = os.path.join(APP_DATA_DIR, "ocr_worker.ps1")
        with open(script, "w", encoding="utf-8-sig") as f:
            f.write(OCR_WORKER_PS1)
        return ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script]

    def _ocr_readline(self, proc, timeout_s: float) -> str:
        box = []
        t = threading.Thread(target=lambda: box.append(proc.stdout.readline()), daemon=True)
        t.start()
        t.join(timeout_s)
        if not box or not box[0]:
            proc.kill()
            self._ocr_proc = None
            raise RuntimeError("Il lettore di testo di Windows non risponde.")
        return box[0].decode("utf-8", errors="replace").strip()

    def _ocr_image(self, img) -> list:
        """Testo di un'immagine come righe di parole [testo, x, y, w, h] nei pixel dell'immagine."""
        proc = self._ocr_proc
        if proc is None or proc.poll() is not None:
            proc = subprocess.Popen(
                self._ocr_command(),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            self._ocr_proc = proc
            hello = self._ocr_readline(proc, 20.0)
            if not hello.startswith("READY"):
                proc.kill()
                self._ocr_proc = None
                raise RuntimeError("Lettore di testo di Windows non disponibile: " + hello[:200])
        path = os.path.join(APP_DATA_DIR, "ocr_frame.bmp")
        try:
            img.save(path, format="BMP")
            proc.stdin.write((path + "\\n").encode("utf-8"))
            proc.stdin.flush()
            res = json.loads(self._ocr_readline(proc, 12.0))
        finally:
            # Lo schermo contiene dati dei clienti: il file vive solo il tempo della lettura.
            try:
                os.remove(path)
            except OSError:
                pass
        if isinstance(res, dict):
            raise RuntimeError(str(res.get("error") or "lettura fallita"))
        return res

    def read_screen_text(self, title_query: str = "", fresh: bool = False) -> dict:
        """Tutte le parole visibili in una finestra (anche dentro Remote Desktop) con la posizione in pixel dello
        schermo e il colore di sfondo: e' cosi' che l'automazione riconosce la schermata e i semafori."""
        with self.ocr_lock:
            try:
                rect = None
                hwnd = 0
                if title_query:
                    wins = [w for w in self.list_user_windows() if not w.get("isSelf")]
                    match = self._ebridge_window(title_query, wins)
                    if match is None:
                        return {"ok": False, "error": f"Nessuna finestra '{title_query}' aperta."}
                    if int(match.get("hwnd") or 0) != int(self._get_foreground_info().get("hwnd") or 0):
                        return {"ok": False, "notForeground": True, "error": f"'{title_query}' non e' in primo piano."}
                    hwnd = int(match.get("hwnd") or 0)
                    rect = self._hwnd_rect_norm(hwnd)
                    if rect is None:
                        return {"ok": False, "error": f"'{title_query}' e' sull'altro schermo: spostalo su quello principale."}
                img = self._grab_primary()
                sw, sh = img.size
                left, top, right, bottom = 0, 0, sw, sh
                if rect:
                    left, top = int(rect["left"] * sw / 1000), int(rect["top"] * sh / 1000)
                    right = min(sw, int((rect["left"] + rect["width"]) * sw / 1000))
                    bottom = min(sh, int((rect["top"] + rect["height"]) * sh / 1000))
                if fresh:
                    self._last_read = None
                words = self._read_changes(img, (left, top, right, bottom))
                if hwnd:
                    self._verify_screen_target({"hwnd": hwnd, "rect": rect})
                return {"ok": True, "words": words, "width": sw, "height": sh,
                        "inputTarget": {"hwnd": hwnd, "rect": rect} if hwnd else None}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def _read_changes(self, img, box: tuple) -> list:
        """Rilegge solo i rettangoli cambiati dall'ultima volta: un campo scritto costa pochi centesimi, non una finestra intera."""
        shot = img.crop(box)
        last, self._last_read = self._last_read, None
        if not last or last[0] != box:
            words = self._read_region(img, box, box)
            self._last_read = (box, shot, words)
            return words
        _, old_shot, words = last
        # Soglia: Remote Desktop comprime, e un pixel appena diverso non e' un testo nuovo.
        diff = ImageChops.difference(shot, old_shot).point(lambda v: 255 if v > 24 else 0)
        areas = []
        w, h = shot.size
        for y in range(0, h, 24):
            hit = diff.crop((0, y, w, min(h, y + 24))).getbbox()
            if hit:
                areas.append([box[0] + hit[0] - 10, box[1] + y + hit[1] - 6, box[0] + hit[2] + 10, box[1] + y + hit[3] + 6])
        meets = lambda a, b: a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]
        grown = True
        while grown:  # mai tagliare una parola a meta', mai due rettangoli sovrapposti
            grown = False
            merged = []
            for a in areas:
                for wd in words:
                    r = (wd["x"] - 3, wd["y"] - 3, wd["x"] + wd["w"] + 3, wd["y"] + wd["h"] + 3)
                    if meets(a, r) and (r[0] < a[0] or r[1] < a[1] or r[2] > a[2] or r[3] > a[3]):
                        a = [min(a[0], r[0]), min(a[1], r[1]), max(a[2], r[2]), max(a[3], r[3])]
                        grown = True
                same = next((m for m in merged if meets(m, a)), None)
                if same:
                    same[:] = [min(same[0], a[0]), min(same[1], a[1]), max(same[2], a[2]), max(same[3], a[3])]
                    grown = True
                else:
                    merged.append(a)
            areas = merged
        areas = [(max(box[0], a[0]), max(box[1], a[1]), min(box[2], a[2]), min(box[3], a[3])) for a in areas]
        if sum((a[2] - a[0]) * (a[3] - a[1]) for a in areas) > w * h * 0.6:
            words = self._read_region(img, box, box)
            self._last_read = (box, shot, words)
            return words
        for a in areas:
            words = [wd for wd in words if not meets(a, (wd["x"], wd["y"], wd["x"] + wd["w"], wd["y"] + wd["h"]))] + self._read_region(img, a, box)
            old_shot.paste(img.crop(a), (a[0] - box[0], a[1] - box[1]))
        self._last_read = (box, old_shot, words)
        return words

    def _read_region(self, img, area: tuple, window: tuple) -> list:
        # Con un po' di contorno il lettore trova meglio le righe (e rifiuta immagini sotto i 40 pixel). Le parole fuori area si scartano.
        left, top = max(window[0], area[0] - 40), max(window[1], area[1] - 40)
        right, bottom = min(window[2], area[2] + 40), min(window[3], area[3] + 40)
        # Caratteri piccoli: ingrandimento 2x, a fette verticali sovrapposte (il lettore ha un lato massimo).
        words = []
        step, overlap = 1050, 220
        x0 = left
        while True:
            x1 = min(right, x0 + step + overlap)
            tile = img.crop((x0, top, x1, bottom))
            # 2560: alcuni Windows rifiutano immagini oltre 2600 pixel di lato.
            k = min(2.0, 2560.0 / max(tile.size))
            tile = tile.resize((int(tile.size[0] * k), int(tile.size[1] * k)), Image.Resampling.LANCZOS)
            lo = x0 + (overlap / 2 if x0 > left else -1)
            hi = x1 - overlap / 2 if x1 < right else right + 1
            for text, x, y, w, h in self._ocr_image(tile):
                wx, wy, ww, wh = x0 + x / k, top + y / k, w / k, h / k
                cy = wy + wh / 2
                if lo <= wx + ww / 2 < hi and area[0] <= wx + ww / 2 <= area[2] and area[1] <= cy <= area[3]:
                    words.append({"t": text, "x": round(wx), "y": round(wy), "w": round(ww), "h": round(wh)})
            if x1 >= right:
                break
            x0 += step
        for wd in words:
            wd["c"] = self._main_color(img, wd["x"] - 2, wd["y"] - 2, wd["x"] + wd["w"] + 2, wd["y"] + wd["h"] + 2)
        return words

    def _grab_primary(self):
        with mss.mss() as sct:
            shot = sct.grab(_primary_monitor(sct))
            return Image.frombytes("RGB", shot.size, shot.rgb)

    @staticmethod
    def _main_color(img, x0, y0, x1, y1) -> list:
        """Colore piu' frequente di un rettangolo = lo sfondo dietro al testo."""
        w, h = img.size
        box = (max(0, int(x0)), max(0, int(y0)), min(w, int(x1)), min(h, int(y1)))
        if box[2] <= box[0] or box[3] <= box[1]:
            return [255, 255, 255]
        crop = img.crop(box)
        return list(max(crop.getcolors(crop.size[0] * crop.size[1]))[1])

    @staticmethod
    def _find_boxes(img, x0, y0, x1, y1) -> list:
        """Caselle di spunta (quadratini scuri) in un rettangolo di pixel: centro e se sono spuntate."""
        w, h = img.size
        x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(w, int(x1)), min(h, int(y1))
        if x1 - x0 < 9 or y1 - y0 < 9:
            return []
        gray = img.crop((x0, y0, x1, y1)).convert("L")
        gw, gh = gray.size
        raw = gray.tobytes()
        dark = [[v < 120 for v in raw[r * gw:(r + 1) * gw]] for r in range(gh)]
        found = []
        for y in range(gh - 8):
            x = 0
            while x < gw:
                if not dark[y][x]:
                    x += 1
                    continue
                end = x
                while end < gw and dark[y][end]:
                    end += 1
                size = end - x
                if 9 <= size <= 22 and not any(abs(b[0] - x) < size and abs(b[1] - y) < size for b in found):
                    for low in range(min(gh - 1, y + size + 1), y + size - 4, -1):
                        sides = [dark[r][x] or dark[r][min(gw - 1, x + 1)] for r in range(y, low + 1)]
                        sides2 = [dark[r][end - 1] or dark[r][end - 2] for r in range(y, low + 1)]
                        if sum(dark[low][x:end]) >= size * 0.85 and sum(sides) >= len(sides) * 0.85 and sum(sides2) >= len(sides2) * 0.85:
                            inner = [dark[r][c] for r in range(y + 3, low - 2) for c in range(x + 3, end - 3)]
                            found.append((x, y, size, bool(inner) and sum(inner) >= len(inner) * 0.12))
                            break
                x = end
        return [{"x": x0 + bx + s // 2, "y": y0 + by + s // 2, "on": on} for bx, by, s, on in found]

    def read_check_boxes(self, x: int, y: int, w: int, h: int, color_x: int = 0) -> dict:
        """Caselle di un elenco, subito (niente lettura del testo). color_x = colonna dove leggere il colore della riga."""
        try:
            img = self._grab_primary()
            boxes = self._find_boxes(img, x, y, x + w, y + h)
            for b in boxes:
                b["c"] = self._main_color(img, color_x - 6, b["y"] - 6, color_x + 6, b["y"] + 6)
            return {"ok": True, "boxes": boxes}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def read_value_at(self, x_norm: float, y_norm: float) -> dict:
        """Rilegge il valore del campo sotto il punto (0..1000): verifica ESATTA di una scrittura, senza screenshot."""
        try:
            from ctypes import wintypes

            px, py = self._norm_to_px(x_norm, y_norm)
            user32 = ctypes.windll.user32
            hwnd = int(user32.WindowFromPoint(wintypes.POINT(int(px), int(py))) or 0)
            if hwnd:
                cls_buf = ctypes.create_unicode_buffer(128)
                user32.GetClassNameW(hwnd, cls_buf, 128)
                if self._is_editable_class(cls_buf.value):
                    return {"ok": True, "value": self._read_hwnd_text(hwnd, 400), "source": "win32"}
            automation, _walker = self._ensure_uia()
            uia_mod = getattr(self._uia_thread, "module", None)
            if automation is not None and uia_mod is not None:
                elem = automation.ElementFromPoint(uia_mod.tagPOINT(int(px), int(py)))
                if elem is not None:
                    val = self._uia_value(elem)
                    return {"ok": True, "value": val, "source": "uia", "hasValue": bool(val)}
            return {"ok": False, "error": "Nessun campo leggibile in quel punto."}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def _get_speed_profile(self, speed_override: str = "") -> dict:
        sp = str(speed_override or self.cfg.get("rdp_speed", "normal") or "normal").strip().lower()
        if sp == "safe":
            return {"name": "safe", "move": 0.065, "settle": 0.14, "key_gap": 0.075, "paste_gap": 0.10, "char_delay": 0.011}
        if sp == "fast":
            return {"name": "fast", "move": 0.016, "settle": 0.035, "key_gap": 0.020, "paste_gap": 0.035, "char_delay": 0.003}
        return {"name": "normal", "move": 0.032, "settle": 0.075, "key_gap": 0.040, "paste_gap": 0.060, "char_delay": 0.005}

    def set_rdp_speed(self, speed: str) -> dict:
        sp = str(speed or "normal").strip().lower()
        if sp not in ("safe", "normal", "fast"):
            sp = "normal"
        self.cfg["rdp_speed"] = sp
        try:
            save_config(self.cfg)
        except Exception:
            pass
        return {"ok": True, "rdpSpeed": sp}

    def _get_foreground_info(self) -> dict:
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            fg = int(user32.GetForegroundWindow() or 0)
            if not fg:
                return {
                    "hwnd": 0,
                    "title": "",
                    "processName": "",
                    "isExcel": False,
                    "isDesktopExcel": False,
                    "isBrowser": False,
                    "isSelf": False,
                }
            fg_pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(fg, ctypes.byref(fg_pid))
            t_len = user32.GetWindowTextLengthW(fg)
            t_buf = ctypes.create_unicode_buffer(max(1, t_len + 1))
            if t_len > 0:
                user32.GetWindowTextW(fg, t_buf, t_len + 1)
            title = t_buf.value.strip()
            proc = self._get_process_name(fg_pid.value)
            t_low = title.lower()
            is_browser = proc in ("chrome.exe", "brave.exe", "msedge.exe", "firefox.exe", "opera.exe")
            is_desktop_excel = proc in ("excel.exe", "scalc.exe")
            is_excel = (
                is_desktop_excel
                or ("excel" in t_low)
                or ("libreoffice calc" in t_low)
                or ("google sheets" in t_low)
                or ("fogli google" in t_low)
                or (is_browser and (t_low.startswith("book ") or t_low.startswith("cartella") or "excel.cloud" in t_low))
            )
            fg_rect_norm = None
            try:
                rect = wintypes.RECT()
                if user32.GetWindowRect(fg, ctypes.byref(rect)):
                    mon_l, mon_t, screen_w, screen_h = self._get_primary_monitor_rect()
                    if screen_w > 0 and screen_h > 0:
                        wl = int(round(((rect.left - mon_l) / float(screen_w)) * 1000.0))
                        wt = int(round(((rect.top - mon_t) / float(screen_h)) * 1000.0))
                        ww = int(round(((rect.right - rect.left) / float(screen_w)) * 1000.0))
                        wh = int(round(((rect.bottom - rect.top) / float(screen_h)) * 1000.0))
                        if ww > 40 and wh > 40:
                            fg_rect_norm = {"left": wl, "top": wt, "width": ww, "height": wh}
            except Exception:
                fg_rect_norm = None
            return {
                "hwnd": fg,
                "title": title,
                "processName": proc,
                "isExcel": is_excel,
                "isDesktopExcel": is_desktop_excel,
                "isBrowser": is_browser,
                "isSelf": self._is_self_hwnd(fg, fg_pid.value, title, proc),
                "rect": fg_rect_norm,
            }
        except Exception:
            return {
                "hwnd": 0,
                "title": "",
                "processName": "",
                "isExcel": False,
                "isDesktopExcel": False,
                "isBrowser": False,
                "isSelf": False,
            }

    def lower_self_behind(self) -> dict:
        """Abbassa Ponte e-Bridge dietro le finestre di lavoro (HWND_BOTTOM) SENZA ridurlo a icona,
        cosi WebView2/microfono restano velocissimi e i click raggiungono sempre Excel/RDP dietro!"""
        try:
            user32 = ctypes.windll.user32
            HWND_BOTTOM = 1
            SWP_NOSIZE = 0x0001
            SWP_NOMOVE = 0x0002
            SWP_NOACTIVATE = 0x0010
            hwnds = set()
            if self.main_hwnd:
                hwnds.add(int(self.main_hwnd))
            for w in self.list_user_windows():
                if w.get("isSelf") and w.get("hwnd"):
                    hwnds.add(int(w["hwnd"]))
            lowered = 0
            for h in hwnds:
                try:
                    user32.SetWindowPos(h, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
                    lowered += 1
                except Exception:
                    pass
            return {"ok": True, "lowered": lowered}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def _get_root_hwnd_at(self, px: int, py: int) -> int:
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            pt = wintypes.POINT(int(px), int(py))
            child = int(user32.WindowFromPoint(pt) or 0)
            if not child:
                return 0
            GA_ROOT = 2
            root = int(user32.GetAncestor(child, GA_ROOT) or child)
            return root
        except Exception:
            return 0

    def _ensure_self_not_covering(self, px: int, py: int) -> bool:
        """Se la finestra di Ponte e-Bridge sta fisicamente coprendo (px, py), la abbassa subito dietro!"""
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            root = self._get_root_hwnd_at(px, py)
            if not root:
                return False
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(root, ctypes.byref(pid))
            t_len = user32.GetWindowTextLengthW(root)
            t_buf = ctypes.create_unicode_buffer(max(1, t_len + 1))
            if t_len > 0:
                user32.GetWindowTextW(root, t_buf, t_len + 1)
            proc = self._get_process_name(pid.value)
            if self._is_self_hwnd(root, pid.value, t_buf.value, proc):
                self.lower_self_behind()
                time.sleep(0.09)
                return True
        except Exception:
            pass
        return False

    def abort_actions(self) -> dict:
        """Ferma l'azione in corso e quelle gia in coda. Quelle che arrivano dopo partono normalmente."""
        self.stops += 1
        return {"ok": True}

    def _check_stop(self) -> None:
        if getattr(self._request, "stops", self.stops) != self.stops:
            raise ActionStopped("Fermato dall'utente: il testo puo essere scritto a meta, niente confermato.")

    def _pause(self, seconds: float) -> None:
        self._check_stop()
        while seconds > 0:
            time.sleep(min(seconds, 0.05))
            seconds -= 0.05
            self._check_stop()

    @contextlib.contextmanager
    def _action(self):
        with self.action_lock:
            self._check_stop()
            yield

    def _send_unicode_text(self, text: str, char_delay: float = 0.008, input_target=None) -> None:
        """Digita qualsiasi carattere Unicode/italiano (àèéìòù€) via Win32 SendInput KEYEVENTF_UNICODE.
        Funziona anche dentro Remote Desktop quando gli appunti (clipboard) sono disabilitati!"""
        from ctypes import wintypes

        INPUT_KEYBOARD = 1
        KEYEVENTF_UNICODE = 0x0004
        KEYEVENTF_KEYUP = 0x0002

        class KEYBDINPUT(ctypes.Structure):
            _fields_ = [
                ("wVk", wintypes.WORD),
                ("wScan", wintypes.WORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class MOUSEINPUT(ctypes.Structure):
            _fields_ = [
                ("dx", wintypes.LONG),
                ("dy", wintypes.LONG),
                ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class HARDWAREINPUT(ctypes.Structure):
            _fields_ = [
                ("uMsg", wintypes.DWORD),
                ("wParamL", wintypes.WORD),
                ("wParamH", wintypes.WORD),
            ]

        class INPUT_UNION(ctypes.Union):
            _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT), ("hi", HARDWAREINPUT)]

        class INPUT(ctypes.Structure):
            _fields_ = [("type", wintypes.DWORD), ("union", INPUT_UNION)]

        user32 = ctypes.windll.user32
        s = str(text or "")
        for ch in s:
            self._check_stop()
            self._verify_screen_target(input_target, verify_rect=False)
            if ch == "\\n":
                pyautogui.press("enter")
                continue
            if ch == "\\t":
                pyautogui.press("tab")
                continue
            code = ord(ch)
            # Support UTF-16 surrogate pairs if needed
            units = [code] if code <= 0xFFFF else [
                0xD800 + ((code - 0x10000) >> 10),
                0xDC00 + ((code - 0x10000) & 0x3FF),
            ]
            for u in units:
                inp_down = INPUT(type=INPUT_KEYBOARD)
                inp_down.union.ki = KEYBDINPUT(0, u, KEYEVENTF_UNICODE, 0, 0)
                inp_up = INPUT(type=INPUT_KEYBOARD)
                inp_up.union.ki = KEYBDINPUT(0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, 0)
                arr = (INPUT * 2)(inp_down, inp_up)
                user32.SendInput(2, ctypes.byref(arr), ctypes.sizeof(INPUT))
            if char_delay > 0:
                time.sleep(char_delay)
        self._check_stop()  # before the caller presses Enter or Tab

    def execute_move(
        self,
        x_norm: float,
        y_norm: float,
        speed: str = "",
    ) -> dict:
        """Sposta il cursore in modo fluido su (x_norm, y_norm) SENZA cliccare (hover menu / puntamento Salva)."""
        with self._action():
            try:
                prof = self._get_speed_profile(speed)
                px, py = self._norm_to_px(x_norm, y_norm)
                self._ensure_self_not_covering(px, py)
                self._win32_move_physical(px, py, duration=max(0.09, prof["move"]))
                time.sleep(0.04)
                return {"ok": True, "px": px, "py": py}
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza (mouse in alto a sinistra)."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def _verify_screen_target(self, target, point=None, verify_rect=True):
        if target is None:
            return
        hwnd = int(target["hwnd"])
        if hwnd <= 0 or int(self._get_foreground_info().get("hwnd") or 0) != hwnd:
            raise RuntimeError("La finestra è cambiata dopo la lettura. Riprendi da e-Bridge.")
        if verify_rect and self._hwnd_rect_norm(hwnd) != target["rect"]:
            raise RuntimeError("La finestra si è spostata dopo la lettura. Riprendi da e-Bridge.")
        if point and self._get_root_hwnd_at(*point) != hwnd:
            raise RuntimeError("Il punto da cliccare è coperto o fuori da e-Bridge.")

    def execute_click(
        self,
        x_norm: float,
        y_norm: float,
        double_click: bool = False,
        right_click: bool = False,
        speed: str = "",
        triple_click: bool = False,
        input_target=None,
    ) -> dict:
        with self._action():
            try:
                prof = self._get_speed_profile(speed)
                px, py = self._norm_to_px(x_norm, y_norm)
                self._verify_screen_target(input_target, (px, py))
                if input_target is None:
                    self._ensure_self_not_covering(px, py)
                self._win32_click_at(
                    px,
                    py,
                    double_click=double_click,
                    right_click=right_click,
                    move_duration=prof["move"],
                    triple_click=triple_click,
                    input_target=input_target,
                )
                return {"ok": True, "px": px, "py": py, "tripleClick": bool(triple_click)}
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza (mouse in alto a sinistra)."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def _get_process_name(self, pid: int) -> str:
        try:
            from ctypes import wintypes

            kernel32 = ctypes.windll.kernel32
            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
            if not handle:
                return ""
            try:
                size = wintypes.DWORD(512)
                buf = ctypes.create_unicode_buffer(512)
                if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                    return os.path.basename(buf.value).lower()
            finally:
                kernel32.CloseHandle(handle)
        except Exception:
            pass
        return ""

    def _is_self_hwnd(self, hwnd: int, pid: int = 0, title: str = "", proc_name: str = "") -> bool:
        try:
            my_pid = os.getpid()
            if pid and int(pid) == my_pid:
                return True
            if self.main_hwnd and int(hwnd) == int(self.main_hwnd):
                return True
            # Il titolo deve essere ESATTO: una scheda "Ponte FatturaPA - Google Chrome" non e' l'app. Scambiarla
            # per l'app mandava Chrome dietro a tutto, e il click finiva sulla finestra sotto.
            if (title or "").strip().lower() == "ponte e-bridge":
                return True
            if (proc_name or "").lower() in ("ponte_ebridge.exe", "ponte_ebridge_ai.exe"):
                return True
        except Exception:
            pass
        return False

    def list_user_windows(self) -> list:
        """Elenca in ~8ms TUTTE le finestre utente reali di Windows (sia visibili sia ridotte a icona!)."""
        windows = []
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            dwmapi = getattr(ctypes.windll, "dwmapi", None)
            fg_hwnd = int(user32.GetForegroundWindow() or 0)

            GWL_EXSTYLE = -20
            WS_EX_TOOLWINDOW = 0x00000080
            DWMWA_CLOAKED = 14
            SKIP_CLASSES = {
                "Progman",
                "WorkerW",
                "Shell_TrayWnd",
                "Shell_SecondaryTrayWnd",
                "TaskListThumbnailWnd",
                "ForegroundStaging",
                "DummyDwmListenerWindow",
                "Windows.UI.Core.CoreWindow",
                "EdgeUiInputTopWndClass",
                "ApplicationFrameInputSinkWindow",
            }

            ENUM_CB = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

            def _cb(hwnd, _lparam):
                try:
                    if not user32.IsWindowVisible(hwnd):
                        return True
                    length = user32.GetWindowTextLengthW(hwnd)
                    if length <= 0:
                        return True
                    title_buf = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, title_buf, length + 1)
                    title = title_buf.value.strip()
                    if not title:
                        return True

                    cls_buf = ctypes.create_unicode_buffer(256)
                    user32.GetClassNameW(hwnd, cls_buf, 256)
                    cls_name = cls_buf.value.strip()
                    if cls_name in SKIP_CLASSES:
                        return True

                    is_minimized = bool(user32.IsIconic(hwnd))
                    ex_style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
                    if (ex_style & WS_EX_TOOLWINDOW) and cls_name not in ("CabinetWClass", "ExploreWClass"):
                        return True

                    # Esclude finestre UWP fantasma chiuse/nascoste (cloaked), ma MANTIENE sempre quelle ridotte a icona!
                    if not is_minimized and dwmapi is not None:
                        cloaked = ctypes.c_int(0)
                        hr = dwmapi.DwmGetWindowAttribute(
                            wintypes.HWND(hwnd),
                            ctypes.c_uint(DWMWA_CLOAKED),
                            ctypes.byref(cloaked),
                            ctypes.sizeof(cloaked),
                        )
                        if hr == 0 and cloaked.value != 0:
                            return True

                    pid = wintypes.DWORD(0)
                    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                    proc_name = self._get_process_name(pid.value)
                    is_self = self._is_self_hwnd(int(hwnd), pid.value, title, proc_name)

                    windows.append(
                        {
                            "hwnd": int(hwnd),
                            "title": title,
                            "className": cls_name,
                            "processName": proc_name,
                            "pid": int(pid.value),
                            "minimized": is_minimized,
                            "maximized": bool(user32.IsZoomed(hwnd)),
                            "isForeground": int(hwnd) == fg_hwnd,
                            "isSelf": is_self,
                        }
                    )
                except Exception:
                    pass
                return True

            user32.EnumWindows(ENUM_CB(_cb), 0)
        except Exception as exc:
            log_diag(f"list_user_windows error: {exc}")
        return windows

    def _matches_window_target(self, win: dict, target: str) -> bool:
        t = str(target or "").strip().lower()
        if not t:
            return False
        title = str(win.get("title") or "").lower()
        proc = str(win.get("processName") or "").lower()
        cls = str(win.get("className") or "")

        # 1. Esplora file / Cartelle Windows (riconosce TUTTE le finestre cartella, anche ridotte a icona!)
        if any(k in t for k in ("esplora", "cartell", "explorer", "file explorer", "risorse", "folder")):
            return cls in ("CabinetWClass", "ExploreWClass")

        # 2. Browser e app comuni italiane/inglesi
        app_rules = [
            (("chrome", "google chrome"), ("chrome.exe",), ("chrome",)),
            (("edge", "microsoft edge"), ("msedge.exe",), ("edge",)),
            (("firefox", "mozilla"), ("firefox.exe",), ("firefox",)),
            (("browser",), ("chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"), ()),
            (("blocco note", "notepad"), ("notepad.exe",), ("blocco note", "notepad")),
            (("calcolatrice", "calculator", "calc"), ("calculatorapp.exe", "calc.exe"), ("calcolatrice", "calculator")),
            (("excel", "foglio", "book"), ("excel.exe", "scalc.exe"), ("excel", "book ", "google sheets", "fogli google")),
            (("word",), ("winword.exe",), ("word",)),
            (("powerpoint",), ("powerpnt.exe",), ("powerpoint",)),
            (("remote desktop", "desktop remoto", "rdp", "mstsc"), ("mstsc.exe",), ("desktop remoto", "remote desktop")),
            (("e-bridge", "ebridge", "buffetti"), (), ("e-bridge", "ebridge", "buffetti")),
            (("whatsapp",), ("whatsapp.exe",), ("whatsapp",)),
            (("telegram",), ("telegram.exe",), ("telegram",)),
            (("outlook", "posta"), ("outlook.exe", "olk.exe"), ("outlook",)),
            (("thunderbird",), ("thunderbird.exe",), ("thunderbird",)),
            (("teams",), ("ms-teams.exe", "teams.exe"), ("teams",)),
            (("zoom",), ("zoom.exe",), ("zoom",)),
            (("paint",), ("mspaint.exe",), ("paint",)),
            (("impostazioni", "settings"), ("systemsettings.exe",), ("impostazioni", "settings")),
            (("gestione attivita", "gestione attività", "task manager", "taskmgr"), ("taskmgr.exe",), ("gestione attività", "task manager")),
            (("acrobat", "pdf", "adobe"), ("acrobat.exe", "acrord32.exe"), ("acrobat", ".pdf")),
            (("vlc", "video"), ("vlc.exe",), ("vlc",)),
            (("spotify",), ("spotify.exe",), ("spotify",)),
            (("dike", "gosign", "aruba sign", "firmacerta", "desktop telematico"), ("dike.exe", "gosign.exe", "arubasign.exe", "javaw.exe"), ("dike", "gosign", "arubasign", "firmacerta", "desktop telematico")),
            (("7-zip", "7zip", "winrar", "archivio"), ("7zfm.exe", "winrar.exe"), ("7-zip", "winrar")),
            (("libreoffice", "writer", "calc"), ("soffice.bin", "swriter.exe", "scalc.exe"), ("libreoffice",)),
            (("terminale", "powershell", "prompt", "cmd"), ("windowsterminal.exe", "cmd.exe", "powershell.exe"), ("powershell", "prompt dei comandi", "terminale")),
        ]
        for keywords, procs, title_keys in app_rules:
            if any(k in t for k in keywords):
                if proc in procs or any(tk in title for tk in title_keys):
                    return True
                return False

        # 3. Match diretto o per parole chiave significative nel titolo/processo
        if t in title or t in proc:
            return True

        stop_words = {
            "la", "le", "lo", "il", "i", "gli", "un", "una", "del", "della", "delle", "degli", "di", "da", "su", "in",
            "finestra", "finestre", "scheda", "schede", "app", "applicazione", "programma", "tutte", "tutti", "tutto",
            "aperte", "aperta", "aperti", "aperto", "ridotte", "ridotta", "icona", "sotto", "chiudi", "minimizza",
            "ingrandisci", "attiva", "corrente", "quella", "quelle", "queste", "questa", "altre", "ancora",
        }
        tokens = [tok for tok in "".join(c if c.isalnum() else " " for c in t).split() if len(tok) >= 3 and tok not in stop_words]
        if not tokens:
            return False
        haystack = f"{title} {proc} {cls.lower()}"
        return all(tok in haystack for tok in tokens)

    def _force_foreground_window(self, hwnd: int) -> bool:
        """Porta una finestra davanti e CONTROLLA che ci sia. Windows puo' rifiutare SetForegroundWindow in
        silenzio (foreground lock): allora ci si aggancia al thread della finestra attiva e si riprova."""
        user32 = ctypes.windll.user32
        attached = None
        try:
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 9)
            if int(user32.GetForegroundWindow() or 0) == hwnd:
                return True
            user32.SetForegroundWindow(hwnd)
            for _ in range(4):
                if int(user32.GetForegroundWindow() or 0) == hwnd:
                    return True
                time.sleep(0.03)
            me = int(ctypes.windll.kernel32.GetCurrentThreadId())
            other = int(user32.GetWindowThreadProcessId(int(user32.GetForegroundWindow() or 0), None) or 0)
            if other and other != me and user32.AttachThreadInput(me, other, True):
                attached = (me, other)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            time.sleep(0.06)
            return int(user32.GetForegroundWindow() or 0) == hwnd
        except Exception as exc:
            log_diag(f"_force_foreground_window: {exc}")
            return False
        finally:
            if attached:
                user32.AttachThreadInput(attached[0], attached[1], False)

    def manage_windows(
        self,
        action: str = "close",
        target: str = "",
        close_all: bool = False,
        include_minimized: bool = True,
    ) -> dict:
        """Gestisce nativamente via Win32 1 o TUTTE le finestre (visibili + ridotte a icona) in <30ms senza mai chiudere Ponte e-Bridge!"""
        act = str(action or "close").strip().lower()
        tgt = str(target or "").strip()
        t_low = tgt.lower()

        all_wins = self.list_user_windows()
        other_wins = [w for w in all_wins if not w.get("isSelf")]
        rdp_open = any(
            w.get("processName") == "mstsc.exe"
            or "desktop remoto" in str(w.get("title", "")).lower()
            or "remote desktop" in str(w.get("title", "")).lower()
            for w in other_wins
        )

        # Auto-rileva intento plurale/tutto (es. "tutte le cartelle", "esplora file", "chiudile")
        plural_hints = ("tutte", "tutti", "tutto", "cartelle", "finestre", "schede", "chiudile", "chiudili")
        want_all = bool(close_all) or any(h in t_low for h in plural_hints)

        # Determina le finestre bersaglio (MAI isSelf!)
        generic_active = t_low in (
            "",
            "attiva",
            "corrente",
            "in primo piano",
            "questa finestra",
            "finestra attiva",
            "finestre aperte",
        )
        all_apps_target = t_low in ("tutte", "tutto", "tutte le finestre", "tutte le app", "all")

        if all_apps_target:
            matched = list(other_wins)
            want_all = True
        elif generic_active:
            if other_wins:
                first_non_self = next((w for w in other_wins if w.get("isForeground")), None) or next(
                    (w for w in other_wins if not w.get("minimized")), other_wins[0]
                )
                if want_all:
                    # Chiudi tutte le finestre della stessa app/classe della finestra attiva non-self!
                    ref_cls = first_non_self.get("className")
                    ref_proc = first_non_self.get("processName")
                    if ref_cls in ("CabinetWClass", "ExploreWClass"):
                        matched = [w for w in other_wins if w.get("className") in ("CabinetWClass", "ExploreWClass")]
                    else:
                        matched = [w for w in other_wins if w.get("processName") == ref_proc]
                else:
                    matched = [first_non_self]
            else:
                matched = []
        else:
            # "e-Bridge" dentro Remote Desktop: la finestra giusta e' mstsc. Mai per "close": chiuderebbe la sessione.
            ebridge = self._ebridge_window(tgt, other_wins) if act != "close" else None
            exact = [w for w in other_wins if str(w.get("title") or "").lower() == t_low]
            matched = [ebridge] if ebridge else exact or [w for w in other_wins if self._matches_window_target(w, tgt)]

        if not include_minimized:
            matched = [w for w in matched if not w.get("minimized")]

        if not matched:
            summary = [
                f"{w['title']} ({w['processName'] or w['className']}{', ridotta a icona' if w['minimized'] else ''})"
                for w in other_wins[:12]
            ]
            return {
                "ok": False,
                "matchedCount": 0,
                "rdpOpen": rdp_open,
                "openWindows": summary,
                "error": f"Nessuna finestra Windows trovata per '{tgt or 'attiva'}'.",
            }

        selected = matched if want_all else matched[:1]
        user32 = ctypes.windll.user32
        WM_CLOSE = 0x0010
        SW_MINIMIZE = 6
        SW_MAXIMIZE = 3
        SW_RESTORE = 9

        visible_targeted = sum(1 for w in selected if not w.get("minimized"))
        minimized_targeted = sum(1 for w in selected if w.get("minimized"))
        target_hwnds = {int(w["hwnd"]) for w in selected}
        titles_acted = [w["title"] for w in selected]

        if act == "close":
            for w in selected:
                try:
                    user32.PostMessageW(int(w["hwnd"]), WM_CLOSE, 0, 0)
                except Exception:
                    pass
            time.sleep(0.18)
            after_wins = [w for w in self.list_user_windows() if not w.get("isSelf")]
            after_hwnds = {int(w["hwnd"]) for w in after_wins}
            still_open = [w for w in selected if int(w["hwnd"]) in after_hwnds]
            closed_count = len(selected) - len(still_open)

            # Conta quante finestre corrispondenti allo stesso target restano aperte
            remaining_matching = (
                [w for w in after_wins if self._matches_window_target(w, tgt)]
                if (tgt and not generic_active and not all_apps_target)
                else []
            )
            return {
                "ok": closed_count > 0 or len(still_open) == 0,
                "action": "close",
                "matchedCount": len(matched),
                "actedCount": len(selected),
                "closedCount": closed_count,
                "visibleClosed": visible_targeted if len(still_open) == 0 else max(0, closed_count - minimized_targeted),
                "minimizedClosed": minimized_targeted if len(still_open) == 0 else min(minimized_targeted, closed_count),
                "closedTitles": titles_acted[:10],
                "stillOpenTitles": [w["title"] for w in still_open[:5]],
                "remainingMatchingCount": len(remaining_matching),
                "remainingMatchingMinimized": sum(1 for w in remaining_matching if w.get("minimized")),
                "rdpOpen": rdp_open,
            }

        if act == "minimize":
            for w in selected:
                try:
                    user32.ShowWindow(int(w["hwnd"]), SW_MINIMIZE)
                except Exception:
                    pass
            return {
                "ok": True,
                "action": "minimize",
                "actedCount": len(selected),
                "titles": titles_acted[:10],
            }

        if act == "maximize":
            for w in selected:
                try:
                    hwnd = int(w["hwnd"])
                    user32.ShowWindow(hwnd, SW_MAXIMIZE)
                    self._force_foreground_window(hwnd)
                except Exception:
                    pass
            return {
                "ok": True,
                "action": "maximize",
                "actedCount": len(selected),
                "titles": titles_acted[:10],
            }

        if act in ("focus", "restore"):
            hwnd = int(selected[0]["hwnd"])
            return {
                "ok": True,
                "action": "focus",
                "actedCount": 1,
                "titles": [selected[0]["title"]],
                "verifiedForeground": self._force_foreground_window(hwnd),
            }

        if act in ("snap_left", "snap_right"):
            from ctypes import wintypes

            hwnd = int(selected[0]["hwnd"])
            try:
                self._force_foreground_window(hwnd)

                class _MonitorInfo(ctypes.Structure):
                    _fields_ = [
                        ("cbSize", ctypes.c_ulong),
                        ("rcMonitor", wintypes.RECT),
                        ("rcWork", wintypes.RECT),
                        ("dwFlags", ctypes.c_ulong),
                    ]

                MONITOR_DEFAULTTONEAREST = 2
                user32.MonitorFromWindow.restype = wintypes.HANDLE
                monitor_handle = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
                if not monitor_handle:
                    raise RuntimeError("MonitorFromWindow ha restituito un handle nullo")
                info = _MonitorInfo()
                info.cbSize = ctypes.sizeof(_MonitorInfo)
                user32.GetMonitorInfoW.restype = wintypes.BOOL
                if not user32.GetMonitorInfoW(monitor_handle, ctypes.byref(info)):
                    raise RuntimeError("GetMonitorInfoW fallito, impossibile leggere l'area di lavoro del monitor")
                work = info.rcWork
                work_w = int(work.right - work.left)
                work_h = int(work.bottom - work.top)
                if work_w <= 0 or work_h <= 0:
                    raise RuntimeError(f"Area di lavoro del monitor non valida ({work_w}x{work_h})")
                half_w = work_w // 2
                new_x = int(work.left) if act == "snap_left" else int(work.left) + half_w
                SWP_NOZORDER = 0x0004
                user32.SetWindowPos(hwnd, 0, new_x, int(work.top), half_w, work_h, SWP_NOZORDER)
            except Exception as snap_exc:
                return {
                    "ok": False,
                    "action": act,
                    "error": f"Impossibile affiancare la finestra '{selected[0]['title']}': {snap_exc}",
                }
            return {
                "ok": True,
                "action": act,
                "actedCount": 1,
                "titles": [selected[0]["title"]],
            }

        return {"ok": False, "error": f"Azione finestra non supportata: {act}"}

    def _app_name_key(self, name: str) -> str:
        import unicodedata
        folded = unicodedata.normalize("NFKD", str(name).casefold())
        return "".join(ch for ch in folded if ch.isalnum())

    def _app_windows(self, name: str) -> list:
        key = self._app_name_key(name)
        identities = {
            "discord": ("discord", "discordcanary", "discordptb"),
            "chatgpt": ("chatgpt",),
            "bionic": ("bionic", "bionicreading"),
            "bionicreading": ("bionic", "bionicreading"),
            "chrome": ("chrome", "googlechrome", "chromeexe"),
            "googlechrome": ("chrome", "googlechrome", "chromeexe"),
            "edge": ("edge", "microsoftedge", "msedge"),
            "desktopremoto": ("mstsc", "desktopremoto", "remotedesktop"),
            "remotedesktop": ("mstsc", "desktopremoto", "remotedesktop"),
            "connessionedesktopremoto": ("mstsc", "desktopremoto", "remotedesktop"),
            "ebridge": ("ebridge", "buffettiebridge"),
            "buffettiebridge": ("ebridge", "buffettiebridge"),
            "esplorafile": ("esplorafile",),
            "blocconote": ("notepad", "blocconote"),
            "calcolatrice": ("calculatorapp", "calc", "calcolatrice"),
            "agenziadelleentrate": ("agenziadelleentrate", "fattureecorrispettivi"),
        }
        accepted = identities.get(key, (key,))
        matches = []
        for win in self.list_user_windows():
            if win.get("isSelf"):
                continue
            proc = self._app_name_key(str(win.get("processName", "")).removesuffix(".exe"))
            title = re.split(r"\\s+[-–—|]\\s+", str(win.get("title", "")))
            title_keys = [self._app_name_key(part) for part in title]
            if key and (proc in accepted or any(t in accepted for t in title_keys)
                        or key == "esplorafile" and win.get("className") in ("CabinetWClass", "ExploreWClass")):
                matches.append(win)
        return matches

    def _installed_app_id(self, name: str):
        """Use the Windows Start catalog with exact names. The PowerShell script is fixed."""
        key = self._app_name_key(name)
        candidates = {"bionic": {"bionic", "bionicreading"}, "ebridge": {"ebridge", "buffettiebridge"},
                      "buffettiebridge": {"ebridge", "buffettiebridge"}}.get(key, {key})
        now = time.monotonic()
        catalog, expires = getattr(self, "_start_catalog", ([], 0))
        if now >= expires:
            script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress"
            output = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                                    capture_output=True, encoding="utf-8-sig", timeout=5,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=True)
            data = json.loads(output.stdout or "[]")
            catalog = data if isinstance(data, list) else [data]
            self._start_catalog = (catalog, now + 60)
        exact = [entry for entry in catalog if self._app_name_key(entry.get("Name", "")) == key]
        matches = exact or [entry for entry in catalog if self._app_name_key(entry.get("Name", "")) in candidates]
        app_ids = {entry.get("AppID") for entry in matches if entry.get("AppID")}
        if len(app_ids) == 1:
            return next(iter(app_ids))
        return None

    def _rdp_connection_dialog(self):
        fg = self._get_foreground_info()
        hwnd = int(fg.get("hwnd") or 0)
        if not hwnd or fg.get("processName") != "mstsc.exe":
            return "idle", None
        user32 = ctypes.windll.user32
        class_name = ctypes.create_unicode_buffer(128)
        user32.GetClassNameW(hwnd, class_name, 128)
        if class_name.value != "#32770":
            return "idle", None
        mon_l, mon_t, width, height = self._get_primary_monitor_rect()
        controls = self._win32_child_controls(hwnd, mon_l, mon_t, width, height, 45)
        message = " ".join(c["text"].lower() for c in controls if c["className"].lower() == "static")
        title = str(fg.get("title", "")).lower()
        if re.search(r"password|credential|credenzial|certificat|identit|trust|attendibilit|smart card", title + " " + message):
            return "manual", None
        if re.search(r"reconnecting|trying to reconnect|attempt.*reconnect|riconnessione in corso|tentativo.*riconnession", message):
            return "waiting", None
        if not re.search(r"disconnected|lost.*connection|connection.*lost|ended|can't connect|cannot connect|disconness|conness.*interrott|sessione.*terminat|impossibile.*connett", message):
            return "idle", None
        retry_labels = {"riprova", "riconnetti", "riconnettersi", "retry", "reconnect", "try again", "tenta di nuovo"}
        buttons = [c for c in controls if c["enabled"] and c["className"].lower() == "button"
                   and c["text"].replace("&", "").strip().lower() in retry_labels]
        return "disconnected", buttons[0] if len(buttons) == 1 else None

    def recover_rdp_connection(self):
        with self._action():
            state, retry = self._rdp_connection_dialog()
            if state != "disconnected" or not retry:
                return {"ok": True, "state": state, "retried": False}
            fg = self._get_foreground_info()
            px, py = self._norm_to_px(retry["x"], retry["y"])
            if fg.get("processName") != "mstsc.exe" or self._get_root_hwnd_at(px, py) != fg.get("hwnd"):
                return {"ok": True, "state": "disconnected", "retried": False}
            pyautogui.click(px, py)
            return {"ok": True, "state": "waiting", "retried": True}

    def open_direct_app(self, app_name: str) -> dict:
        """Focus an existing app or launch one exact entry without typing in Windows Search."""
        raw = str(app_name or "").strip()
        if not raw or len(raw) > 80:
            return {"ok": False, "error": "Indica il nome di una sola app."}
        low = raw.casefold()
        for found in self._app_windows(raw):
            if found.get("minimized"):
                ctypes.windll.user32.ShowWindow(found["hwnd"], 9)
            ctypes.windll.user32.SetForegroundWindow(found["hwnd"])
            if self._get_foreground_info().get("hwnd") == found.get("hwnd"):
                return {"ok": True, "verified": True, "appName": raw}
            return {"ok": True, "windowQuery": raw, "appName": raw}
        direct_map = {
            "esplora file": ["explorer.exe"],
            "esplora risorse": ["explorer.exe"],
            "explorer": ["explorer.exe"],
            "cartelle": ["explorer.exe"],
            "blocco note": ["notepad.exe"],
            "notepad": ["notepad.exe"],
            "calcolatrice": ["calc.exe"],
            "calculator": ["calc.exe"],
            "paint": ["mspaint.exe"],
            "remote desktop": ["mstsc.exe"],
            "desktop remoto": ["mstsc.exe"],
            "connessione desktop remoto": ["mstsc.exe"],
            "mstsc": ["mstsc.exe"],
            "prompt dei comandi": ["cmd.exe"],
            "cmd": ["cmd.exe"],
            "powershell": ["powershell.exe"],
            "terminale": ["cmd", "/c", "start", "", "wt"],
            "windows terminal": ["cmd", "/c", "start", "", "wt"],
            "strumento di cattura": ["cmd", "/c", "start", "", "ms-screenclip:"],
            "snipping tool": ["cmd", "/c", "start", "", "ms-screenclip:"],
            "chrome": ["cmd", "/c", "start", "", "chrome"],
            "google chrome": ["cmd", "/c", "start", "", "chrome"],
            "google": ["cmd", "/c", "start", "", "chrome"],
            "edge": ["cmd", "/c", "start", "", "msedge"],
            "microsoft edge": ["cmd", "/c", "start", "", "msedge"],
            "firefox": ["cmd", "/c", "start", "", "firefox"],
            "excel": ["cmd", "/c", "start", "", "excel"],
            "word": ["cmd", "/c", "start", "", "winword"],
            "powerpoint": ["cmd", "/c", "start", "", "powerpnt"],
            "outlook": ["cmd", "/c", "start", "", "outlook"],
            "thunderbird": ["cmd", "/c", "start", "", "thunderbird"],
            "acrobat": ["cmd", "/c", "start", "", "acrobat"],
            "vlc": ["cmd", "/c", "start", "", "vlc"],
            "spotify": ["cmd", "/c", "start", "", "spotify:"],
            "whatsapp": ["cmd", "/c", "start", "", "whatsapp:"],
            "telegram": ["cmd", "/c", "start", "", "tg:"],
            "teams": ["cmd", "/c", "start", "", "msteams:"],
            "impostazioni": ["cmd", "/c", "start", "", "ms-settings:"],
            "gestione attività": ["taskmgr.exe"],
            "gestione attivita": ["taskmgr.exe"],
            "task manager": ["taskmgr.exe"],
            "youtube": ["cmd", "/c", "start", "", "https://www.youtube.com"],
            "gmail": ["cmd", "/c", "start", "", "https://mail.google.com"],
            "google drive": ["cmd", "/c", "start", "", "https://drive.google.com"],
            "google docs": ["cmd", "/c", "start", "", "https://docs.google.com"],
            "google sheets": ["cmd", "/c", "start", "", "https://sheets.google.com"],
            "google maps": ["cmd", "/c", "start", "", "https://maps.google.com"],
            "google meet": ["cmd", "/c", "start", "", "https://meet.google.com"],
            "google calendar": ["cmd", "/c", "start", "", "https://calendar.google.com"],
            "google traduttore": ["cmd", "/c", "start", "", "https://translate.google.com"],
            "google translate": ["cmd", "/c", "start", "", "https://translate.google.com"],
            "whatsapp web": ["cmd", "/c", "start", "", "https://web.whatsapp.com"],
            "aruba pec": ["cmd", "/c", "start", "", "https://webmail.pec.it/"],
            "legalmail": ["cmd", "/c", "start", "", "https://webmail.legalmail.it/"],
            "postecert": ["cmd", "/c", "start", "", "https://webmail.postecert.it/"],
            "agenzia delle entrate": ["cmd", "/c", "start", "", "https://ivaservizi.agenziaentrate.gov.it/portale/"],
            "fatture e corrispettivi": ["cmd", "/c", "start", "", "https://ivaservizi.agenziaentrate.gov.it/portale/"],
            "cassetto fiscale": ["cmd", "/c", "start", "", "https://iampe.agenziaentrate.gov.it/sam/UI/Login?realm=/agenziaentrate"],
            "area riservata agenzia": ["cmd", "/c", "start", "", "https://iampe.agenziaentrate.gov.it/sam/UI/Login?realm=/agenziaentrate"],
        }
        cmd = direct_map.get(low)
        try:
            if cmd:
                creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if cmd[0] == "cmd" else 0
                subprocess.Popen(cmd, creationflags=creation_flags)
            else:
                app_id = self._installed_app_id(raw)
                if not app_id:
                    return {"ok": False, "error": "Nessuna app univoca nel catalogo Start. Usa il nome esatto."}
                os.startfile("shell:AppsFolder\\\\" + app_id)
            return {"ok": True, "launchedDirectly": True, "appName": raw, "windowQuery": raw}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def execute_keys(self, keys: list, repeat: int = 1, speed: str = "", input_target=None) -> dict:
        with self._action():
            try:
                normalized = [
                    KEY_ALIASES.get(str(k).strip().lower(), str(k).strip().lower())
                    for k in keys
                    if str(k).strip()
                ]
                if not normalized:
                    return {"ok": False, "error": "Nessun tasto specificato."}

                # PROTEZIONE ASSOLUTA ANTI-BLOCCO SCHERMO: blocca Win+L!
                if set(normalized) == {"win", "l"}:
                    return {
                        "ok": False,
                        "error": "Bloccato Win+L per evitare di bloccare la sessione Windows.",
                    }

                if self._blocks_select_all(normalized):
                    return {"ok": False, "focusMissed": True, "error": "Bloccato Ctrl+A: nessun campo attivo, selezionerebbe tutta la pagina. Prima clicca nel campo."}

                # PROTEZIONE ASSOLUTA ANTI-AUTOCHIUSURA: blocca Alt+F4 se in primo piano c'e Ponte e-Bridge!
                if set(normalized) == {"alt", "f4"}:
                    fg_info = self._get_foreground_info()
                    if fg_info.get("isSelf"):
                        return {
                            "ok": False,
                            "blockedSelfClose": True,
                            "error": "Bloccato Alt+F4 perche la finestra attiva e Ponte e-Bridge. Usa close_or_manage_window indicando il nome dell'app o cartella da chiudere.",
                        }

                prof = self._get_speed_profile(speed)
                reps = max(1, min(15, int(repeat or 1)))
                hk_interval = 0.032 if prof["name"] == "safe" else 0.018 if prof["name"] == "normal" else 0.012
                for idx in range(reps):
                    self._verify_screen_target(input_target)
                    if len(normalized) == 1:
                        pyautogui.press(normalized[0])
                    else:
                        pyautogui.hotkey(*normalized, interval=hk_interval)
                    if idx < reps - 1:
                        self._pause(prof["key_gap"])
                return {"ok": True, "keys": normalized, "repeat": reps}
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza attivo."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def execute_key_sequence(self, steps: list, speed: str = "", input_target=None) -> dict:
        """TURBO: esegue una catena rapida di scorciatoie + testi Unicode in una singola chiamata atomica
        (es. Ctrl+L -> URL -> Invio, oppure F2 -> Down -> Invio su Buffetti e-Bridge) mantenendo tutte le protezioni."""
        with self._action():
            try:
                if not isinstance(steps, list) or not steps:
                    return {"ok": False, "error": "Sequenza tasti vuota."}
                prof = self._get_speed_profile(speed)
                hk_interval = 0.030 if prof["name"] == "safe" else 0.018 if prof["name"] == "normal" else 0.012
                char_delay = float(prof.get("char_delay", 0.005))
                self._verify_screen_target(input_target)
                fg = self._get_foreground_info()
                if fg.get("isSelf"):
                    self.lower_self_behind()
                    self._pause(0.07)
                    fg = self._get_foreground_info()

                executed = 0
                for raw_step in steps[:16]:
                    if not isinstance(raw_step, dict):
                        continue
                    self._verify_screen_target(input_target)
                    raw_keys = raw_step.get("keys")
                    raw_text = raw_step.get("text")
                    if isinstance(raw_keys, list) and len(raw_keys) > 0:
                        normalized = [
                            KEY_ALIASES.get(str(k).strip().lower(), str(k).strip().lower())
                            for k in raw_keys
                            if str(k).strip()
                        ]
                        if not normalized:
                            continue
                        if set(normalized) == {"win", "l"}:
                            return {"ok": False, "error": "Bloccato Win+L nella sequenza tasti."}
                        if self._blocks_select_all(normalized):
                            return {"ok": False, "focusMissed": True, "executed": executed, "error": "Bloccato Ctrl+A: nessun campo attivo, selezionerebbe tutta la pagina."}
                        if set(normalized) == {"alt", "f4"} and self._get_foreground_info().get("isSelf"):
                            return {"ok": False, "blockedSelfClose": True, "error": "Bloccato Alt+F4 su Ponte e-Bridge."}
                        reps = max(1, min(10, int(raw_step.get("repeat") or 1)))
                        for r_idx in range(reps):
                            self._verify_screen_target(input_target)
                            if len(normalized) == 1:
                                pyautogui.press(normalized[0])
                            else:
                                pyautogui.hotkey(*normalized, interval=hk_interval)
                            if r_idx < reps - 1:
                                self._pause(prof["key_gap"])
                        executed += 1
                    elif isinstance(raw_text, str) and raw_text != "":
                        if input_target is None:
                            self._send_unicode_text(raw_text, char_delay=char_delay)
                        else:
                            self._send_unicode_text(raw_text, char_delay=char_delay, input_target=input_target)
                        executed += 1

                    wait_ms = raw_step.get("waitMs")
                    if wait_ms is not None:
                        w_sec = max(0.015, min(1.5, float(wait_ms) / 1000.0))
                    else:
                        w_sec = max(0.02, prof["key_gap"])
                    self._pause(w_sec)

                return {"ok": True, "executed": executed}
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza attivo."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def type_ade_credential(self, name, value, x, y, press_enter=False):
        """Check the browser address bar and the focused form control locally before typing."""
        denied = {"ok": False, "error": "Portale HTTPS AdE o campo credenziale non verificabile: verifica il login sul PC."}
        if name not in ("ade_user", "ade_password", "ade_pin") or not value:
            return denied
        with self._action():
            try:
                fg = self._get_foreground_info()
                hwnd = fg.get("hwnd")
                if not hwnd or fg.get("processName") not in ("chrome.exe", "msedge.exe"):
                    return denied
                automation, walker = self._ensure_uia()
                if automation is None:
                    return denied
                px, py = self._norm_to_px(x, y)
                if self._get_root_hwnd_at(px, py) != hwnd:
                    return denied
                pyautogui.hotkey("ctrl", "l")
                time.sleep(0.1)
                try:
                    address = automation.GetFocusedElement()
                    if str(address.CurrentClassName) != "OmniboxViewViews" and str(address.CurrentAutomationId) != "addressEditBox":
                        return denied
                    pattern = address.GetCurrentPattern(10002).QueryInterface(self._uia_thread.module.IUIAutomationValuePattern)
                    url = urllib.parse.urlsplit(str(pattern.CurrentValue or ""))
                    host = (url.hostname or "").lower()
                    if url.scheme != "https" or url.username or url.password or url.port not in (443, None) or not (host == "agenziaentrate.gov.it" or host.endswith(".agenziaentrate.gov.it")):
                        return denied
                finally:
                    if self._get_foreground_info().get("hwnd") == hwnd:
                        pyautogui.press("escape")
                if self._get_foreground_info().get("hwnd") != hwnd or self._get_root_hwnd_at(px, py) != hwnd:
                    return denied
                pyautogui.click(px, py)
                time.sleep(0.08)
                field = automation.GetFocusedElement()
                if int(field.CurrentControlType) != 50004:
                    return denied
                if name != "ade_user" and not field.CurrentIsPassword:
                    return denied
                rect = field.CurrentBoundingRectangle
                if not (rect.left <= px < rect.right and rect.top <= py < rect.bottom):
                    return denied
                ancestor = field
                for _ in range(32):
                    ancestor = walker.GetParentElement(ancestor)
                    if not ancestor:
                        return denied
                    if int(ancestor.CurrentControlType) == 50030:  # web document, excludes the address bar
                        break
                else:
                    return denied
                if self._get_foreground_info().get("hwnd") != hwnd:
                    return denied
                pyautogui.hotkey("ctrl", "a")
                self._send_unicode_text(str(value), char_delay=0)
                if press_enter:
                    pyautogui.press("enter")
                return {"ok": True}
            except Exception:
                return denied

    def execute_type(
        self,
        text: str,
        replace_existing: bool = True,
        press_tab_after: bool = False,
        press_enter: bool = False,
        speed: str = "",
        use_unicode: bool = False,
        excel_safe: bool = True,
        force_paste: bool = False,
    ) -> dict:
        with self._action():
            try:
                prof = self._get_speed_profile(speed)
                fg = self._get_foreground_info()
                if fg.get("isSelf"):
                    self.lower_self_behind()
                    self._pause(0.08)
                    fg = self._get_foreground_info()
                is_excel = bool(excel_safe and fg.get("isExcel"))
                is_browser = bool(fg.get("isBrowser"))
                fg_proc = str(fg.get("processName") or "").lower()
                # SICUREZZA: queste app XAML/WinUI (Gestione attivita, Esplora file, Impostazioni)
                # interpretano Ctrl+A come "seleziona tutto" sulla LISTA/GRIGLIA in primo piano,
                # non sul campo di testo: alla cieca selezionerebbe tutti i processi/file/app!
                is_list_heavy_app = fg_proc in ("taskmgr.exe", "explorer.exe", "systemsettings.exe")
                val = str(text if text is not None else "")
                char_delay = float(prof.get("char_delay", 0.005))

                if is_excel:
                    # SICUREZZA EXCEL: MAI premere Ctrl+A sul foglio (selezionerebbe tutta la tabella!).
                    # Usa Delete (svuota SOLO la cella selezionata) -> F2 (modifica in cella) -> incolla/Unicode!
                    if replace_existing:
                        pyautogui.press("delete")
                        self._pause(prof["key_gap"])
                    should_unicode = bool(use_unicode or is_browser)
                    if val != "":
                        if not is_browser:
                            pyautogui.press("f2")
                            self._pause(prof["key_gap"])
                        if should_unicode:
                            self._send_unicode_text(val, char_delay=char_delay)
                        else:
                            pyperclip.copy(val)
                            self._pause(0.018)
                            pyautogui.hotkey("ctrl", "v")
                        self._pause(prof["paste_gap"])
                    if press_enter:
                        pyautogui.press("enter")
                    elif press_tab_after:
                        pyautogui.press("tab")
                    return {"ok": True, "excelSafe": True, "usedUnicode": should_unicode}

                # SICUREZZA GESTIONE ATTIVITA / ESPLORA FILE / IMPOSTAZIONI: MAI Ctrl+A alla cieca
                # (selezionerebbe tutti i processi, tutti i file o tutte le voci della lista!).
                # SICUREZZA GENERALE: se il click precedente ha mancato il campo (bersaglio piccolo) il
                # focus resta sulla pagina/finestra: verifica con UIA che il focus sia davvero un campo
                # di testo prima di selezionare tutto, altrimenti rischi di selezionare l'intera pagina.
                field_selected = bool(replace_existing and self._select_field_text(fg, prof["key_gap"]))
                if field_selected:
                    pyautogui.press("backspace")
                    self._pause(max(0.018, prof["key_gap"] * 0.55))
                elif replace_existing and is_browser:
                    # Fuori da un campo ogni lettera e' una scorciatoia della pagina: meglio fermarsi e dirlo.
                    return {"ok": False, "focusMissed": True, "error": "Il click non e' finito in un campo di testo: niente scritto."}

                has_non_ascii = any(ord(ch) > 127 for ch in val)
                # In Remote Desktop gli appunti arrivano al server in ritardo: Ctrl+V subito dopo la copia puo'
                # incollare il valore PRECEDENTE. Quindi tasti Unicode; appunti (con attesa) solo come secondo tentativo.
                is_rdp = fg_proc == "mstsc.exe"
                should_unicode = bool(not force_paste and (use_unicode or is_browser or is_list_heavy_app or has_non_ascii or is_rdp))
                if should_unicode:
                    self._send_unicode_text(val, char_delay=char_delay)
                elif val != "":
                    pyperclip.copy(val)
                    self._pause(0.35 if is_rdp else 0.018)
                    pyautogui.hotkey("ctrl", "v")
                self._pause(prof["paste_gap"])

                if press_enter:
                    pyautogui.press("enter")
                elif press_tab_after:
                    pyautogui.press("tab")
                return {
                    "ok": True,
                    "excelSafe": False,
                    "usedUnicode": should_unicode,
                    "focusLikelyMissed": bool(replace_existing and not is_list_heavy_app and not field_selected),
                }
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza attivo."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def execute_excel_cell(
        self,
        text: str,
        x_norm=None,
        y_norm=None,
        cell_ref: str = "",
        confirm_key: str = "enter",
        speed: str = "",
        use_unicode: bool = False,
    ) -> dict:
        """Modifica una singola cella di Excel Desktop, Excel Online (browser), Google Sheets o Calc (locale o dentro RDP) al 100%!
        Usa coordinate fisiche 1:1 Win32 SetCursorPos + SendInput (perfetto su monitor 2K/4K/DPI)."""
        with self._action():
            try:
                user32 = ctypes.windll.user32
                prof = self._get_speed_profile(speed)
                val = str(text if text is not None else "")
                ref = str(cell_ref or "").strip().upper()
                ck = str(confirm_key or "enter").strip().lower()

                if x_norm is not None and y_norm is not None:
                    px, py = self._norm_to_px(float(x_norm), float(y_norm))
                    self._ensure_self_not_covering(px, py)
                    fg_before = int(user32.GetForegroundWindow() or 0)
                    target_root = self._get_root_hwnd_at(px, py)

                    self._win32_click_at(px, py, double_click=False, right_click=False, move_duration=prof["move"])
                    self._pause(max(0.09, prof["settle"]))

                    # Se la finestra sotto (px,py) NON era in primo piano, il primo click l'ha solo attivata:
                    # un secondo click garantisce che la cella specifica sia davvero selezionata!
                    if target_root and target_root != fg_before:
                        self._pause(max(0.10, prof["settle"]))
                        self._win32_click_at(px, py, double_click=False, right_click=False, move_duration=0.01)
                        self._pause(max(0.09, prof["settle"]))

                fg_after = self._get_foreground_info()
                is_browser = bool(fg_after.get("isBrowser"))
                is_desktop_excel = bool(fg_after.get("isDesktopExcel"))

                # Ctrl+G SOLO su Excel Desktop nativo (MAI su Chrome/Brave/Edge dove Ctrl+G e "Trova successivo"!)
                if (
                    ref
                    and len(ref) <= 10
                    and any(c.isalpha() for c in ref)
                    and any(c.isdigit() for c in ref)
                    and (is_desktop_excel or (not is_browser and x_norm is None))
                ):
                    pyautogui.hotkey("ctrl", "g")
                    self._pause(max(0.14, prof["settle"] * 1.4))
                    self._send_unicode_text(ref, char_delay=0.006)
                    self._pause(prof["key_gap"])
                    pyautogui.press("enter")
                    self._pause(max(0.10, prof["settle"]))

                # Svuota SOLO questa singola cella (sicuro su Excel Desktop, Online, Sheets, RDP!)
                pyautogui.press("delete")
                self._pause(prof["key_gap"])

                should_unicode = bool(use_unicode or is_browser)
                if val != "":
                    if not is_browser:
                        pyautogui.press("f2")
                        self._pause(max(0.05, prof["key_gap"]))
                    if should_unicode:
                        char_gap = 0.008 if prof["name"] == "safe" else 0.003 if prof["name"] == "fast" else 0.005
                        self._send_unicode_text(val, char_delay=char_gap)
                    else:
                        pyperclip.copy(val)
                        self._pause(0.025)
                        pyautogui.hotkey("ctrl", "v")
                    self._pause(prof["paste_gap"])

                if ck in ("enter", "tab", "down", "up", "left", "right"):
                    pyautogui.press(ck)
                    self._pause(prof["key_gap"])

                return {
                    "ok": True,
                    "cellRef": ref if is_desktop_excel else "",
                    "confirmKey": ck,
                    "usedUnicode": should_unicode,
                    "isBrowser": is_browser,
                }
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza attivo."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def execute_drag(
        self,
        from_x: float,
        from_y: float,
        to_x: float,
        to_y: float,
        duration: float = 0.35,
        button: str = "left",
        speed: str = "",
    ) -> dict:
        """Trascinamento fluido mouse Win32 ai pixel fisici 1:1 (perfetto su monitor 2K/4K/DPI)."""
        MOUSEEVENTF_LEFTDOWN = 0x0002
        MOUSEEVENTF_LEFTUP = 0x0004
        MOUSEEVENTF_RIGHTDOWN = 0x0008
        MOUSEEVENTF_RIGHTUP = 0x0010
        with self._action():
            down_flag = MOUSEEVENTF_RIGHTDOWN if str(button or "left").lower() == "right" else MOUSEEVENTF_LEFTDOWN
            up_flag = MOUSEEVENTF_RIGHTUP if str(button or "left").lower() == "right" else MOUSEEVENTF_LEFTUP
            try:
                prof = self._get_speed_profile(speed)
                sx, sy = self._norm_to_px(float(from_x), float(from_y))
                tx, ty = self._norm_to_px(float(to_x), float(to_y))
                btn = "right" if str(button or "left").lower() == "right" else "left"
                dur = max(0.12, min(1.5, float(duration or (0.45 if prof["name"] == "safe" else 0.28))))

                self._ensure_self_not_covering(sx, sy)
                self._ensure_self_not_covering(tx, ty)

                self._win32_move_physical(sx, sy, duration=prof["move"])
                time.sleep(0.04)
                self._win32_mouse_event(down_flag)
                time.sleep(0.05)
                self._win32_move_physical(tx, ty, duration=dur)
                time.sleep(0.05)
                self._win32_mouse_event(up_flag)
                return {"ok": True, "from": [sx, sy], "to": [tx, ty], "button": btn}
            except Exception as exc:
                try:
                    self._win32_mouse_event(up_flag)
                except Exception:
                    pass
                return {"ok": False, "error": str(exc)}

    def execute_read_selection(
        self,
        x_norm=None,
        y_norm=None,
        double_click: bool = False,
        speed: str = "",
    ) -> dict:
        """Verifica programmatica Read-Back: legge il testo esatto contenuto in una cella/campo tramite Ctrl+C
        preservando gli appunti precedenti dell'utente (coordinate fisiche Win32 2K/4K)."""
        with self._action():
            prev_clip = None
            try:
                prof = self._get_speed_profile(speed)
                try:
                    prev_clip = pyperclip.paste()
                except Exception:
                    prev_clip = None

                if x_norm is not None and y_norm is not None:
                    px, py = self._norm_to_px(float(x_norm), float(y_norm))
                    self._ensure_self_not_covering(px, py)
                    self._win32_click_at(
                        px,
                        py,
                        double_click=bool(double_click),
                        right_click=False,
                        move_duration=prof["move"],
                    )
                    time.sleep(max(0.10, prof["settle"]))

                fg = self._get_foreground_info()
                is_excel = bool(fg.get("isExcel"))
                field_selected = bool(
                    not is_excel and not double_click and self._select_field_text(fg, max(0.04, prof["key_gap"]))
                )

                marker = f"__PONTE_RB_{secrets.token_hex(4)}__"
                try:
                    pyperclip.copy(marker)
                except Exception:
                    pass
                time.sleep(0.03)

                pyautogui.hotkey("ctrl", "c")
                time.sleep(max(0.11, prof["paste_gap"] * 1.4))

                copied = ""
                try:
                    raw_clip = pyperclip.paste()
                    if raw_clip != marker:
                        copied = str(raw_clip or "").strip()
                except Exception:
                    copied = ""
                if field_selected:
                    pyautogui.press("end")  # non lasciare il campo selezionato

                return {
                    "ok": True,
                    "text": copied[:1200],
                    "length": len(copied),
                    "isExcel": is_excel,
                }
            except Exception as exc:
                return {"ok": False, "text": "", "error": str(exc)}
            finally:
                if prev_clip is not None:
                    try:
                        pyperclip.copy(prev_clip)
                    except Exception:
                        pass

    def execute_scroll(self, direction: str = "down", amount: int = 4, x_norm=None, y_norm=None, input_target=None) -> dict:
        """Scroll fluido e mirato verticale (up/down) o orizzontale (left/right) esattamente sul riquadro (x, y)."""
        with self._action():
            try:
                point = None
                if x_norm is not None and y_norm is not None:
                    px, py = self._norm_to_px(float(x_norm), float(y_norm))
                    point = (px, py)
                    self._verify_screen_target(input_target, point)
                    if input_target is None:
                        self._ensure_self_not_covering(px, py)
                    self._win32_move_physical(px, py, duration=0.06)
                    time.sleep(0.04)
                self._verify_screen_target(input_target, point)
                dir_low = str(direction or "down").strip().lower()
                notches = max(1, min(14, int(amount or 4)))
                if dir_low in ("left", "right"):
                    sign = -1 if dir_low == "right" else 1
                    pyautogui.keyDown("shift")
                    try:
                        for _ in range(notches):
                            self._verify_screen_target(input_target, point)
                            pyautogui.scroll(sign * 120)
                            time.sleep(0.018)
                    finally:
                        pyautogui.keyUp("shift")
                    return {"ok": True, "direction": dir_low, "delta": sign * notches * 120}
                sign = 1 if dir_low == "up" else -1
                for _ in range(notches):
                    self._verify_screen_target(input_target, point)
                    pyautogui.scroll(sign * 120)
                    time.sleep(0.016)
                return {"ok": True, "direction": dir_low, "delta": sign * notches * 120}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def _resolve_user_folder(self, folder_hint: str = "") -> str:
        home = os.path.expanduser("~")
        raw = str(folder_hint or "").strip()
        if not raw or raw.lower() in ("desktop", "scrivania"):
            for cand in (os.path.join(home, "Desktop"), os.path.join(home, "OneDrive", "Desktop")):
                if os.path.isdir(cand):
                    return cand
            return home
        low = raw.lower()
        if low in ("downloads", "download", "scaricati"):
            return os.path.join(home, "Downloads")
        if low in ("documents", "documenti"):
            for cand in (os.path.join(home, "Documents"), os.path.join(home, "OneDrive", "Documenti"), os.path.join(home, "OneDrive", "Documents")):
                if os.path.isdir(cand):
                    return cand
            return os.path.join(home, "Documents")
        expanded = os.path.expandvars(os.path.expanduser(raw))
        return expanded

    def list_local_files(self, folder: str = "", pattern: str = "", max_items: int = 60) -> dict:
        """Elenca i file reali sul PC Windows (Desktop, Documenti, Download o percorso esatto) per lettura diretta 100% senza errori OCR!"""
        try:
            target_dir = self._resolve_user_folder(folder)
            if not os.path.isdir(target_dir):
                return {"ok": False, "error": f"Cartella non trovata: {target_dir}", "files": []}
            pat = str(pattern or "").strip().lower()
            entries = []
            for name in os.listdir(target_dir):
                if name.startswith("~$"):
                    continue
                if pat and pat not in name.lower():
                    continue
                full = os.path.join(target_dir, name)
                try:
                    st = os.stat(full)
                    is_dir = os.path.isdir(full)
                    ext = os.path.splitext(name)[1].lower()
                    entries.append(
                        {
                            "name": name,
                            "path": full,
                            "isDir": is_dir,
                            "ext": ext,
                            "size": int(st.st_size),
                            "mtime": float(st.st_mtime),
                        }
                    )
                except Exception:
                    continue
            entries.sort(key=lambda e: (e["isDir"], -e["mtime"]))
            limit = max(5, min(120, int(max_items or 60)))
            compact = [
                {
                    "name": e["name"],
                    "path": e["path"],
                    "isDir": e["isDir"],
                    "ext": e["ext"],
                    "size": e["size"],
                    "ageSeconds": int(max(0, time.time() - e["mtime"])),
                }
                for e in entries[:limit]
            ]
            return {"ok": True, "folder": target_dir, "count": len(compact), "files": compact}
        except Exception as exc:
            return {"ok": False, "error": str(exc), "files": []}

    def _parse_xlsx_native(self, path: str, sheet_name: str = "", max_rows: int = 120, snapshot=None) -> dict:
        """Legge file .xlsx reali usando SOLO Python stdlib (zipfile + ElementTree), con precisione 100% su celle e formule!"""
        with zipfile.ZipFile(snapshot if snapshot is not None else path, "r") as zf:
            names = set(zf.namelist())
            shared = []
            if "xl/sharedStrings.xml" in names:
                root_ss = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                for si in root_ss.iter():
                    if si.tag.endswith("}si") or si.tag == "si":
                        parts = [
                            t.text or ""
                            for t in si.iter()
                            if t.tag.endswith("}t") or t.tag == "t"
                        ]
                        shared.append("".join(parts))

            sheets_meta = []
            if "xl/workbook.xml" in names:
                wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
                rels_map = {}
                if "xl/_rels/workbook.xml.rels" in names:
                    rel_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
                    for rel in rel_root.iter():
                        rid = rel.attrib.get("Id")
                        tgt = rel.attrib.get("Target")
                        if rid and tgt:
                            rels_map[rid] = tgt.lstrip("/")
                idx_s = 1
                for el in wb_root.iter():
                    if el.tag.endswith("}sheet") or el.tag == "sheet":
                        s_name = el.attrib.get("name", f"Foglio{idx_s}")
                        r_id = ""
                        for k, v in el.attrib.items():
                            if k.endswith("}id") or k == "r:id":
                                r_id = v
                                break
                        target_rel = rels_map.get(r_id, f"worksheets/sheet{idx_s}.xml")
                        if not target_rel.startswith("xl/"):
                            target_rel = "xl/" + target_rel
                        sheets_meta.append((s_name, target_rel))
                        idx_s += 1

            if not sheets_meta:
                sheet_files = sorted(n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
                sheets_meta = [(os.path.basename(sf), sf) for sf in sheet_files]

            chosen_name, chosen_xml = sheets_meta[0]
            if sheet_name:
                wanted = sheet_name.strip().lower()
                for sn, sx in sheets_meta:
                    if sn.lower() == wanted or wanted in sn.lower():
                        chosen_name, chosen_xml = sn, sx
                        break

            if chosen_xml not in names:
                return {"ok": False, "error": f"Foglio non trovato: {chosen_xml}"}

            ws_root = ET.fromstring(zf.read(chosen_xml))
            cells_out = {}
            rows_preview = []
            row_count = 0
            for row_el in ws_root.iter():
                if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                    continue
                row_items = []
                for c_el in row_el:
                    if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                        continue
                    ref = c_el.attrib.get("r", "")
                    ctype = c_el.attrib.get("t", "")
                    val = ""
                    if ctype == "inlineStr":
                        val = "".join(
                            t.text or ""
                            for t in c_el.iter()
                            if t.tag.endswith("}t") or t.tag == "t"
                        )
                    else:
                        v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                        if v_el is not None and v_el.text is not None:
                            raw_v = v_el.text
                            if ctype == "s":
                                try:
                                    val = shared[int(raw_v)]
                                except Exception:
                                    val = raw_v
                            else:
                                val = raw_v
                    val_s = str(val).strip()
                    if ref and val_s != "":
                        cells_out[ref] = val_s
                        row_items.append(f"{ref}={val_s}")
                if row_items:
                    rows_preview.append(" | ".join(row_items))
                    row_count += 1
                    if row_count >= max_rows:
                        break

            return {
                "ok": True,
                "format": "xlsx",
                "file": os.path.basename(path),
                "path": path,
                "sheet": chosen_name,
                "sheets": [sn for sn, _ in sheets_meta],
                "cellCount": len(cells_out),
                "cells": cells_out,
                "preview": "\\n".join(rows_preview)[:6000],
            }

    def tabellone_draft(self, body: dict) -> dict:
        """Prepara una copia del modello locale con il riscontro di prima nota."""
        import datetime
        import hashlib
        import tempfile

        tmp = None
        try:
            source = self.read_local_file("Ponte_Aziende.xlsx", "TABELLONE", 1)
            if not source.get("ok"):
                raise ValueError("Salva il modello Ponte_Aziende.xlsx sul Desktop.")
            path = source["path"]
            with open(path, "rb") as f:
                original = f.read()
            sheet = self._parse_xlsx_native(path, "TABELLONE", 100000, snapshot=io.BytesIO(original))
            cells = sheet["cells"]
            headers = {"A2": "NOMINATIVI", "B2": "Codice", "I2": "N. ultima FATTURA",
                       "J2": "DATA ULTIMA FT", "K2": "Ultimo controllo", "L2": "NOTE"}
            if sheet["sheets"] != ["TABELLONE"] or any(cells.get(k) != v for k, v in headers.items()):
                raise ValueError("La copia richiede il modello TABELLONE scaricato da Foglio aziende.")
            code, number = str(body["codice"]), str(body["numero"])
            if not code.isdecimal() or not number.isdecimal() or len(number) > 15:
                raise ValueError("Codice o numero fattura da verificare.")
            matches = [ref[1:] for ref, val in cells.items() if re.fullmatch("B[0-9]+", ref)
                       and val.lstrip("0") == code.lstrip("0")]
            if len(matches) != 1 or cells.get("A" + matches[0], "").strip() != body["nome"]:
                raise ValueError("La riga azienda è cambiata. Rileggi il tabellone.")
            row = matches[0]
            epoch = datetime.date(1899, 12, 30)
            doc, check = [datetime.datetime.strptime(str(body[k]), "%d%m%Y").date() for k in ("data", "controllo")]
            old_number = cells.get("I" + row, "")
            if old_number and (not old_number.isdecimal() or int(old_number) > int(number)):
                raise ValueError("Ultima fattura precedente incompatibile o con più serie: verifica il registro.")
            if doc > check or doc.year != check.year:
                raise ValueError("Data documento da verificare.")
            dates = [(d - epoch).days for d in (doc, check)]
            for col, serial in zip("JK", dates):
                old = cells.get(col + row, "")
                if old and (not old.isdecimal() or int(old) > serial):
                    raise ValueError("Nel tabellone risulta una data successiva o non confrontabile.")
            holes = body["buchi"]
            if not isinstance(holes, list) or not all(type(n) is int and n > 0 for n in holes):
                raise ValueError("Numeri mancanti non validi.")
            updates = {"I": number, "J": dates[0], "K": dates[1]}
            if holes:
                note = "Da verificare in AdE: " + ", ".join(map(str, holes))
                old = cells.get("L" + row, "")
                if note not in old.splitlines():
                    updates["L"] = (old + chr(10) + note).strip()
            folder = self._resolve_user_folder("downloads")
            os.makedirs(folder, exist_ok=True)
            digest = hashlib.sha256(original + json.dumps(updates, sort_keys=True).encode()).hexdigest()[:16]
            dest = os.path.join(folder, f"Prospetto_IVA_{code}_{check.isoformat()}_{digest}.xlsx")
            with zipfile.ZipFile(io.BytesIO(original)) as src:
                part = "xl/worksheets/sheet1.xml"
                root = ET.fromstring(src.read(part))
                ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
                target = root.find(f".//{ns}row[@r='{row}']")
                if target is None:
                    raise ValueError("Riga azienda assente.")
                for col, value in updates.items():
                    addr = col + row
                    cell = target.find(f"{ns}c[@r='{addr}']")
                    if cell is None:
                        cell = ET.Element(ns + "c", {"r": addr})
                        for idx, existing in enumerate(target):
                            other_col = existing.get("r", "").rstrip("0123456789")
                            if len(other_col) > 1 or other_col > col:
                                target.insert(idx, cell)
                                break
                        else:
                            target.append(cell)
                    if cell.find(ns + "f") is not None:
                        raise ValueError("Una cella di destinazione contiene una formula.")
                    for child in list(cell):
                        cell.remove(child)
                    if isinstance(value, int):
                        cell.set("t", "n")
                        ET.SubElement(cell, ns + "v").text = str(value)
                    else:
                        cell.set("t", "inlineStr")
                        ET.SubElement(ET.SubElement(cell, ns + "is"), ns + "t").text = value
                with tempfile.NamedTemporaryFile(dir=folder, suffix=".xlsx", delete=False) as handle:
                    tmp = handle.name
                    with zipfile.ZipFile(handle, "w") as out:
                        for item in src.infolist():
                            out.writestr(item, ET.tostring(root, encoding="utf-8") if item.filename == part else src.read(item))
            # Publish the completed copy once. Existing files are never replaced.
            try:
                os.link(tmp, dest)
            except FileExistsError:
                with open(tmp, "rb") as expected, open(dest, "rb") as existing:
                    if expected.read() != existing.read():
                        raise ValueError("La copia esistente è stata modificata. Conservala con un altro nome.")
            return {"ok": True, "path": dest}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        finally:
            if tmp and os.path.exists(tmp):
                os.unlink(tmp)

    def _parse_xml_fatturapa(self, path: str, body_number: int = 0) -> dict:
        """Estrae i campi chiave di una FatturaPA (.xml) o di un file XML generico con precisione 100%!"""
        with open(path, "rb") as stream:
            return self._parse_xml_fatturapa_text(stream.read(), path, body_number)

    def _parse_p7m_fatturapa(self, path: str, body_number: int = 0) -> dict:
        """Estrae il payload XML reale da una busta CAdES-BES (.xml.p7m) firmata digitalmente
        e la interpreta come FatturaPA, cosi l'agente legge anche le fatture firmate dai
        commercialisti senza doverle prima convertire manualmente in .xml!"""
        raw_bytes = open(path, "rb").read()
        xml_bytes = _extract_xml_from_p7m(raw_bytes)
        try:
            text_xml = xml_bytes.decode("utf-8")
        except Exception:
            text_xml = xml_bytes.decode("cp1252", errors="replace")
        if "fatturaelettronica" not in text_xml.lower():
            return {
                "ok": False,
                "error": "Payload XML FatturaPA non individuato nella busta .p7m (file non firmato CAdES o corrotto).",
            }
        result = self._parse_xml_fatturapa_text(text_xml, path, body_number)
        if isinstance(result, dict) and result.get("ok"):
            result["format"] = f"{result.get('format', 'xml')}_p7m"
            result["extractedFromP7m"] = True
        return result

    def _parse_xml_fatturapa_text(self, text_xml: str, path: str, body_number: int = 0) -> dict:
        root = ET.fromstring(text_xml)

        def _local(tag: str) -> str:
            return tag.split("}", 1)[-1] if "}" in tag else tag

        def _first_text(parent, names: tuple) -> str:
            if parent is None:
                return ""
            for el in parent.iter():
                if _local(el.tag) in names and el.text and el.text.strip():
                    return el.text.strip()
            return ""

        cedente = next((el for el in root.iter() if _local(el.tag) == "CedentePrestatore"), None)
        cessionario = next((el for el in root.iter() if _local(el.tag) == "CessionarioCommittente"), None)

        # Un file puo' contenere piu' fatture (un Body ciascuna): i riepiloghi IVA vanno letti per Body,
        # altrimenti gli importi di fatture diverse si sommano tra loro.
        bodies = [el for el in root.iter() if _local(el.tag) == "FatturaElettronicaBody"] or [root]

        def _party_name(party) -> str:
            name = _first_text(party, ("Denominazione",))
            if name:
                return name
            return f"{_first_text(party, ('Nome',))} {_first_text(party, ('Cognome',))}".strip()

        fatture = []
        for body_el in bodies:
            dati_gen = next((el for el in body_el.iter() if _local(el.tag) == "DatiGeneraliDocumento"), None)
            if dati_gen is None and cedente is None:
                continue
            raw_date = _first_text(dati_gen, ("Data",))
            it_date = raw_date
            if len(raw_date) >= 10 and raw_date[4] == "-" and raw_date[7] == "-":
                it_date = f"{raw_date[8:10]}/{raw_date[5:7]}/{raw_date[0:4]}"
            vat_rows = [
                {
                    "aliquotaIVA": _first_text(r, ("AliquotaIVA",)),
                    "natura": _first_text(r, ("Natura",)),
                    "imponibile": _first_text(r, ("ImponibileImporto",)),
                    "imposta": _first_text(r, ("Imposta",)),
                }
                for r in body_el.iter()
                if _local(r.tag) == "DatiRiepilogo"
            ]
            fatture.append(
                {
                    "tipoDocumento": _first_text(dati_gen, ("TipoDocumento",)),
                    "numero": _first_text(dati_gen, ("Numero",)),
                    "data": it_date,
                    "dataISO": raw_date,
                    "importoTotaleDocumento": _first_text(dati_gen, ("ImportoTotaleDocumento",)),
                    "cedenteDenominazione": _party_name(cedente),
                    "cedentePartitaIVA": _first_text(cedente, ("IdCodice",)),
                    "cedenteCodiceFiscale": _first_text(cedente, ("CodiceFiscale",)),
                    "cessionarioDenominazione": _party_name(cessionario),
                    "cessionarioPartitaIVA": _first_text(cessionario, ("IdCodice",)),
                    "cessionarioCodiceFiscale": _first_text(cessionario, ("CodiceFiscale",)),
                    "riepiloghiIVA": vat_rows,
                }
            )

        if body_number and not 1 <= body_number <= len(fatture):
            return {"ok": False, "error": "Numero corpo FatturaPA fuori intervallo."}
        if body_number:
            fatture = [fatture[body_number - 1]]
        if len(fatture) > 1:
            # L'elenco completo serve a compare_invoice, che sceglie la fattura dal numero.
            return {
                "ok": False,
                "error": f"File con {len(fatture)} documenti. Leggi ogni corpo con bodyNumber da 1 a {len(fatture)}.",
                "file": os.path.basename(path),
                "path": path,
                "fatture": fatture,
            }
        if fatture:
            shown = fatture[0]
            return {
                "ok": True,
                "format": "fatturapa_xml",
                "file": os.path.basename(path),
                "path": path,
                "fattura": fatture[0],
                "fatture": fatture,
                "preview": json.dumps(shown, ensure_ascii=False)[:6000],
            }

        flat = []
        for el in root.iter():
            if el.text and el.text.strip():
                flat.append(f"{_local(el.tag)}: {el.text.strip()}")
                if len(flat) >= 160:
                    break
        return {
            "ok": True,
            "format": "xml",
            "file": os.path.basename(path),
            "path": path,
            "preview": "\\n".join(flat)[:6000],
        }

    def read_local_file(self, file_path: str = "", sheet_name: str = "", max_rows: int = 120, body_number: int = 0) -> dict:
        """Legge file reali (.xlsx, .xml FatturaPA, .csv, .txt, .json) dal disco locale Windows con precisione 100%."""
        try:
            raw = str(file_path or "").strip()
            if not raw:
                return {"ok": False, "error": "Percorso file mancante."}
            candidate = os.path.expandvars(os.path.expanduser(raw))
            if not os.path.isfile(candidate):
                # Prova a cercare per nome file su Desktop / Download / Documenti
                for base_hint in ("desktop", "downloads", "documents"):
                    base_dir = self._resolve_user_folder(base_hint)
                    alt = os.path.join(base_dir, raw)
                    if os.path.isfile(alt):
                        candidate = alt
                        break
            if not os.path.isfile(candidate):
                return {"ok": False, "error": f"File non trovato: {raw}"}

            ext = os.path.splitext(candidate)[1].lower()
            if ext == ".xlsx":
                return self._parse_xlsx_native(candidate, sheet_name=sheet_name, max_rows=int(max_rows or 120))
            if ext == ".xml":
                return self._parse_xml_fatturapa(candidate, body_number)
            if ext == ".p7m":
                return self._parse_p7m_fatturapa(candidate, body_number)
            if ext in (".csv", ".tsv", ".txt", ".json", ".log", ".ini"):
                raw_bytes = open(candidate, "rb").read(250_000)
                try:
                    txt = raw_bytes.decode("utf-8-sig")
                except Exception:
                    txt = raw_bytes.decode("cp1252", errors="replace")
                lines = txt.splitlines()[: max(10, int(max_rows or 120))]
                return {
                    "ok": True,
                    "format": ext.lstrip("."),
                    "file": os.path.basename(candidate),
                    "path": candidate,
                    "lineCount": len(lines),
                    "preview": "\\n".join(lines)[:6000],
                }
            return {
                "ok": False,
                "error": f"Formato {ext} non leggibile direttamente come testo; aprilo sullo schermo o convertilo in .xlsx/.xml/.csv.",
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def excel_com_action(self, action: str = "read", updates: list = None, save: bool = False) -> dict:
        """Legge o scrive DIRETTAMENTE nel Microsoft Excel Desktop aperto tramite COM Windows (100% zero errori pixel, preserva zeri P.IVA!)."""
        try:
            act = str(action or "read").strip().lower()
            payload = {"action": act, "updates": updates if isinstance(updates, list) else [], "save": bool(save)}
            payload_b64 = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")

            ps_script = (
                "$ErrorActionPreference = 'Stop'; "
                "$raw = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('" + payload_b64 + "')); "
                "$req = ConvertFrom-Json $raw; "
                "$excel = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application'); "
                "$wb = $excel.ActiveWorkbook; "
                "if (-not $wb) { throw 'Nessuna cartella Excel attiva.' }; "
                "$ws = $excel.ActiveSheet; "
                "if ($req.action -eq 'write') { "
                "  $applied = 0; "
                "  foreach ($u in $req.updates) { "
                "    $addr = [string]$u.cell; "
                "    $val = [string]$u.value; "
                "    if ($addr) { "
                "      $rng = $ws.Range($addr); "
                "      if ($val.Length -gt 0 -and $val[0] -eq [char]39) { $rng.NumberFormat = '@'; $rng.Value2 = $val.Substring(1); } "
                "      elseif ($val -match '^0[0-9]+$') { $rng.NumberFormat = '@'; $rng.Value2 = $val; } "
                "      else { $rng.Value2 = $val; } "
                "      $applied++; "
                "    } "
                "  }; "
                "  if ($req.save) { $wb.Save() }; "
                "  $out = @{ ok = $true; workbook = [string]$wb.Name; sheet = [string]$ws.Name; applied = $applied; saved = [bool]$req.save }; "
                "  ConvertTo-Json $out -Compress; "
                "} else { "
                "  $used = $ws.UsedRange; "
                "  $rows = [Math]::Min([int]$used.Rows.Count, 120); "
                "  $cols = [Math]::Min([int]$used.Columns.Count, 26); "
                "  $r0 = [int]$used.Row; $c0 = [int]$used.Column; "
                "  $cells = @{}; "
                "  for ($r = 0; $r -lt $rows; $r++) { "
                "    for ($c = 0; $c -lt $cols; $c++) { "
                "      $cell = $ws.Cells.Item($r0 + $r, $c0 + $c); "
                "      $txt = [string]$cell.Text; "
                "      if ($txt -ne '') { "
                "        $addr = ([string]$cell.Address($false, $false)); "
                "        $cells[$addr] = $txt; "
                "      } "
                "    } "
                "  }; "
                "  $out = @{ ok = $true; workbook = [string]$wb.Name; sheet = [string]$ws.Name; cellCount = $cells.Count; cells = $cells }; "
                "  ConvertTo-Json $out -Depth 4 -Compress; "
                "}"
            )
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
                capture_output=True,
                text=True,
                timeout=12,
                creationflags=creation_flags,
            )
            stdout = (proc.stdout or "").strip()
            stderr = (proc.stderr or "").strip()
            if proc.returncode != 0 or not stdout:
                return {
                    "ok": False,
                    "error": (stderr or "Excel Desktop non aperto o non raggiungibile via COM")[:260],
                }
            # Estrai ultima riga JSON valida
            json_line = stdout.splitlines()[-1].strip()
            parsed = json.loads(json_line)
            return parsed if isinstance(parsed, dict) else {"ok": False, "error": "Risposta COM non valida."}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}



class ThreadingHTTPServerV6(ThreadingHTTPServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        except Exception:
            pass
        super().server_bind()


def _release_existing_instance(port: int) -> None:
    """Se una vecchia istanza di Ponte e-Bridge sta occupando la porta locale, chiede una chiusura ordinata."""
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/desktop/shutdown",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1.2):
            pass
        # Attendi il rilascio del socket
        for _ in range(20):
            time.sleep(0.12)
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.settimeout(0.2)
                if s.connect_ex(("127.0.0.1", port)) != 0:
                    break
    except Exception:
        pass


def _resolve_active_webapp_dir() -> str:
    if os.path.isfile(os.path.join(LIVE_WEBAPP_DIR, "index.html")):
        return os.path.realpath(LIVE_WEBAPP_DIR)
    if os.path.isfile(os.path.join(BUNDLED_WEBAPP_DIR, "index.html")):
        return os.path.realpath(BUNDLED_WEBAPP_DIR)
    return os.path.realpath(LIVE_WEBAPP_DIR)


def start_local_http_servers(api: DesktopBridgeApi) -> list:
    class LocalStandaloneHandler(BaseHTTPRequestHandler):
        def finish(self):
            try:
                super().finish()
            finally:
                api._release_thread_uia()

        def log_message(self, format, *args):
            return

        def _send_cors_headers(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Cache-Control", "no-store")

        def _send_json(self, code: int, payload: dict):
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _serve_static_spa(self, req_path: str):
            webapp_root = _resolve_active_webapp_dir()
            clean_rel = urllib.parse.unquote(req_path or "/").lstrip("/")
            if not clean_rel:
                clean_rel = "index.html"

            candidate = os.path.realpath(os.path.join(webapp_root, clean_rel))
            if not (candidate == webapp_root or candidate.startswith(webapp_root + os.sep)):
                self._send_json(403, {"ok": False, "error": "Accesso negato"})
                return

            target_file = candidate
            if not os.path.isfile(target_file):
                target_file = os.path.join(webapp_root, "index.html")
                if not os.path.isfile(target_file):
                    html = (
                        "<!doctype html><html lang='it'><body style='font-family:Segoe UI,sans-serif;padding:32px'>"
                        "<h2>Ponte e-Bridge</h2><p>File locali dell'applicazione non trovati. "
                        "Reinstalla il pacchetto completo Ponte e-Bridge.</p></body></html>"
                    ).encode("utf-8")
                    self.send_response(503)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(html)))
                    self.end_headers()
                    self.wfile.write(html)
                    return

            mime, _ = mimetypes.guess_type(target_file)
            if not mime:
                if target_file.endswith(".js") or target_file.endswith(".mjs"):
                    mime = "application/javascript"
                elif target_file.endswith(".css"):
                    mime = "text/css"
                else:
                    mime = "application/octet-stream"

            if mime.startswith("text/") or mime in ("application/javascript", "application/json", "image/svg+xml"):
                content_type = f"{mime}; charset=utf-8"
            else:
                content_type = mime

            with open(target_file, "rb") as f:
                data = f.read()

            is_index = target_file.endswith("index.html")
            if is_index:
                try:
                    html_text = data.decode("utf-8")
                    boot_meta = json.dumps(
                        {
                            "standalone": True,
                            "frameless": bool(api.frameless),
                            "port": int(api.active_port),
                            "version": str(api.cfg.get("installed_version") or APP_VERSION_DEFAULT),
                        }
                    )
                    inject = f"<script>window.__PONTE_DESKTOP__={boot_meta};</script>"
                    if "</head>" in html_text:
                        html_text = html_text.replace("</head>", f"{inject}</head>", 1)
                    data = html_text.encode("utf-8")
                except Exception:
                    pass

            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if is_index:
                self.send_header("Cache-Control", "no-store")
            else:
                self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.send_response(204)
            self._send_cors_headers()
            self.end_headers()

        def do_GET(self):
            parsed = urllib.parse.urlsplit(self.path)
            route = parsed.path

            if route == "/status":
                _, _, w, h = api._get_primary_monitor_rect()
                qs = urllib.parse.parse_qs(parsed.query)
                shortcut = (qs.get("shortcut") or [api.cfg.get("ptt_shortcut", "Ctrl+Space")])[0]
                # LONG-POLL (wait=secondi, lastPtt/lastEsc=stato gia' noto al client): il bridge resta
                # "appeso" finche' lo stato tasti cambia davvero, invece di rispondere subito. Senza
                # questo il browser doveva ripetere la richiesta con setInterval ogni ~65ms, e Chrome
                # rallenta drasticamente i setInterval quando la finestra non e' in primo piano: risultato,
                # Ctrl+Space smetteva di funzionare appena si passava a un'altra app (es. Chrome/e-Bridge).
                # Il fetch del client invece non viene rallentato, quindi un singolo long-poll "sveglia"
                # subito il browser anche a finestra non attiva.
                try:
                    wait_s = max(0.0, min(2.0, float((qs.get("wait") or ["0"])[0])))
                except Exception:
                    wait_s = 0.0
                last_ptt = (qs.get("lastPtt") or ["0"])[0] == "1"
                last_esc = (qs.get("lastEsc") or ["0"])[0] == "1"
                hk = get_global_hotkey_state(shortcut)
                if wait_s > 0:
                    deadline = time.monotonic() + wait_s
                    while hk["pttHeld"] == last_ptt and hk["escPressed"] == last_esc and time.monotonic() < deadline:
                        time.sleep(0.015)
                        hk = get_global_hotkey_state(shortcut)
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "connected": True,
                        "standalone": True,
                        "version": str(api.cfg.get("installed_version") or APP_VERSION_DEFAULT),
                        "nativeCapture": True,
                        "rdpSpeed": str(api.cfg.get("rdp_speed", "normal")),
                        "screenWidth": w,
                        "screenHeight": h,
                        "pttShortcut": shortcut,
                        "pttHeld": hk["pttHeld"],
                        "escPressed": hk["escPressed"],
                    },
                )
                return

            if route == "/windows":
                wins = api.list_user_windows()
                fg = api._get_foreground_info()
                self._send_json(200, {"ok": True, "windows": wins, "foreground": fg})
                return

            if route == "/windows/controls":
                res = api.get_foreground_controls(45)
                self._send_json(200 if res.get("ok") else 500, res)
                return

            if route == "/rdp/connection":
                state, retry = api._rdp_connection_dialog()
                self._send_json(200, {"ok": True, "state": state, "canRetry": retry is not None})
                return

            if route == "/apps/visible":
                qs = urllib.parse.parse_qs(parsed.query)
                matches = api._app_windows(str((qs.get("name") or [""])[0]))
                self._send_json(200, {"ok": True, "visible": any(not w.get("minimized") for w in matches)})
                return

            if route == "/windows/fields":
                qs = urllib.parse.parse_qs(parsed.query)
                res = api.get_window_fields(str((qs.get("title") or [""])[0]))
                self._send_json(200, res)
                return

            if route == "/screenshot":
                qs = urllib.parse.parse_qs(parsed.query)
                hd = "hd=1" in (parsed.query or "")
                try:
                    max_side = int((qs.get("maxSide") or [0])[0])
                except ValueError:
                    max_side = 0
                try:
                    quality = int((qs.get("quality") or [0])[0])
                except ValueError:
                    quality = 0
                res = api.capture_screen_jpeg(hd=hd, max_side_override=max_side, quality_override=quality)
                self._send_json(200 if res.get("ok") else 500, res)
                return

            if route == "/desktop/config":
                self._send_json(200, api.get_runtime_info())
                return

            if route == "/desktop/check-update":
                qs = urllib.parse.parse_qs(parsed.query)
                target_url = (qs.get("url") or [api.cfg.get("update_manifest_url") or ""])[0]
                res = api.fetch_remote_manifest(target_url)
                self._send_json(200, res)
                return

            if route == "/desktop/auth-poll":
                qs = urllib.parse.parse_qs(parsed.query)
                state = (qs.get("state") or [""])[0]
                res = api.poll_desktop_google_auth(state)
                self._send_json(200, res)
                return

            if route == "/ui/memory":
                self._send_json(200, api.get_ui_memory_summary())
                return

            self._serve_static_spa(route)

        def do_POST(self):
            parsed = urllib.parse.urlsplit(self.path)
            route = parsed.path
            if route == "/action/abort":
                self._send_json(200, api.abort_actions())
                return
            api._request.stops = api.stops
            try:
                self._handle_post(route)
            except ActionStopped as exc:
                self._send_json(409, {"ok": False, "error": str(exc)})

        def _handle_post(self, route: str):
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            except Exception:
                self._send_json(400, {"ok": False, "error": "JSON non valido"})
                return

            if route == "/desktop/config":
                res = api.update_remote_urls(
                    api_server_url=body.get("apiServerUrl"),
                    update_manifest_url=body.get("updateManifestUrl"),
                )
                self._send_json(200, res)
            elif route == "/config/speed":
                res = api.set_rdp_speed(str(body.get("rdpSpeed") or body.get("speed") or "normal"))
                self._send_json(200, res)
            elif route == "/desktop/auth-start":
                res = api.start_desktop_google_auth()
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/desktop/auth-complete":
                res = api.complete_desktop_google_auth(
                    state=str(body.get("state") or ""),
                    id_token=str(body.get("idToken") or ""),
                    access_token=str(body.get("accessToken") or ""),
                    error=str(body.get("error") or ""),
                )
                self._send_json(200 if res.get("ok") else 400, res)
            elif route == "/desktop/apply-update":
                res = api.apply_ota_update(
                    bundle_url=str(body.get("bundleUrl") or ""),
                    target_version=str(body.get("targetVersion") or ""),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/desktop/restart":
                res = api.restart_application()
                self._send_json(200, res)
            elif route == "/desktop/shutdown":
                res = api.shutdown_application()
                self._send_json(200, res)
            elif route == "/desktop/window":
                res = api.control_window(str(body.get("action") or ""))
                self._send_json(200 if res.get("ok") else 400, res)
            elif route == "/windows/lower-self":
                res = api.lower_self_behind()
                self._send_json(200, res)
            elif route == "/windows/read-value":
                res = api.read_value_at(float(body.get("x") or 0), float(body.get("y") or 0))
                self._send_json(200, res)
            elif route == "/windows/manage":
                res = api.manage_windows(
                    action=str(body.get("action") or "close"),
                    target=str(body.get("target") or ""),
                    close_all=bool(body.get("closeAll", False)),
                    include_minimized=bool(body.get("includeMinimized", True)),
                )
                self._send_json(200, res)
            elif route == "/rdp/recover":
                self._send_json(200, api.recover_rdp_connection())
            elif route == "/apps/open":
                res = api.open_direct_app(str(body.get("appName") or ""))
                self._send_json(200, res)
            elif route == "/ui/remember-location":
                if body.get("expectedAppKey") and api._derive_context_key_from_fg(api._get_foreground_info()) != body["expectedAppKey"]:
                    self._send_json(409, {"ok": False, "error": "Finestra cambiata"})
                    return
                res = api.remember_location(
                    label=str(body.get("label") or ""),
                    x=int(body.get("x", -1)),
                    y=int(body.get("y", -1)),
                    note=str(body.get("note") or ""),
                    verified=bool(body.get("verified", True)),
                )
                self._send_json(200, res)
            elif route == "/ui/forget-location":
                res = api.forget_location(
                    app_key=str(body.get("appKey") or ""),
                    label=str(body.get("label") or ""),
                )
                self._send_json(200, res)
            elif route == "/action/move":
                res = api.execute_move(
                    body.get("x", 0),
                    body.get("y", 0),
                    str(body.get("speed") or ""),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/click":
                res = api.execute_click(
                    body.get("x", 0),
                    body.get("y", 0),
                    bool(body.get("doubleClick", False)),
                    bool(body.get("rightClick", False)),
                    str(body.get("speed") or ""),
                    bool(body.get("tripleClick", False)),
                    body.get("inputTarget"),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/keys":
                res = api.execute_keys(
                    body.get("keys", []),
                    int(body.get("repeat", 1)),
                    str(body.get("speed") or ""),
                    body.get("inputTarget"),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/key-sequence":
                res = api.execute_key_sequence(
                    body.get("steps", []),
                    str(body.get("speed") or ""),
                    body.get("inputTarget"),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/type-ade-credential":
                res = api.type_ade_credential(body.get("name"), body.get("text"), body.get("x"), body.get("y"), bool(body.get("pressEnter")))
                self._send_json(200 if res.get("ok") else 409, res)
            elif route == "/action/type":
                res = api.execute_type(
                    body.get("text", ""),
                    bool(body.get("replaceExisting", True)),
                    bool(body.get("pressTabAfter", False)),
                    bool(body.get("pressEnter", False)),
                    str(body.get("speed") or ""),
                    bool(body.get("useUnicode", False)),
                    bool(body.get("excelSafe", True)),
                    bool(body.get("forcePaste", False)),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/excel-cell":
                res = api.execute_excel_cell(
                    body.get("text", ""),
                    body.get("x", None),
                    body.get("y", None),
                    str(body.get("cellRef") or ""),
                    str(body.get("confirmKey") or "enter"),
                    str(body.get("speed") or ""),
                    bool(body.get("useUnicode", False)),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/scroll":
                res = api.execute_scroll(
                    str(body.get("direction", "down")),
                    int(body.get("amount", 4)),
                    body.get("x", None),
                    body.get("y", None),
                    body.get("inputTarget"),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/screen/ebridge-review":
                res = api.capture_ebridge_review(body.get("inputTarget"))
                self._send_json(200 if res.get("ok") else 409, res)
            elif route == "/screen/crop-rect":
                res = api.capture_rect_crop(
                    body.get("left", 0), body.get("top", 0), body.get("width", 1000), body.get("height", 1000)
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/screen/text":
                self._send_json(200, api.read_screen_text(str(body.get("title") or ""), bool(body.get("fresh"))))
            elif route == "/screen/boxes":
                res = api.read_check_boxes(
                    int(body.get("x", 0)), int(body.get("y", 0)), int(body.get("w", 0)), int(body.get("h", 0)), int(body.get("colorX", 0))
                )
                self._send_json(200, res)
            elif route == "/screen/crop":
                res = api.capture_screen_crop(
                    body.get("x", 500),
                    body.get("y", 500),
                    body.get("radius", 120),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/drag":
                res = api.execute_drag(
                    body.get("fromX", 0),
                    body.get("fromY", 0),
                    body.get("toX", 0),
                    body.get("toY", 0),
                    body.get("duration", 0.35),
                    str(body.get("button") or "left"),
                    str(body.get("speed") or ""),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/read-selection":
                res = api.execute_read_selection(
                    body.get("x", None),
                    body.get("y", None),
                    bool(body.get("doubleClick", False)),
                    str(body.get("speed") or ""),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/files/tabellone-draft":
                res = api.tabellone_draft(body)
                self._send_json(200 if res.get("ok") else 400, res)
            elif route == "/files/list":
                res = api.list_local_files(
                    folder=str(body.get("folder") or ""),
                    pattern=str(body.get("pattern") or ""),
                    max_items=int(body.get("maxItems", 60)),
                )
                self._send_json(200 if res.get("ok") else 400, res)
            elif route == "/files/read":
                res = api.read_local_file(
                    file_path=str(body.get("filePath") or body.get("path") or ""),
                    body_number=int(body.get("bodyNumber") or 0),
                    sheet_name=str(body.get("sheetName") or ""),
                    max_rows=int(body.get("maxRows", 120)),
                )
                self._send_json(200 if res.get("ok") else 400, res)
            elif route == "/excel/com":
                res = api.excel_com_action(
                    action=str(body.get("action") or "read"),
                    updates=body.get("updates", []),
                    save=bool(body.get("save", False)),
                )
                self._send_json(200 if res.get("ok") else 400, res)
            elif route == "/overlay":
                if body.get("active"):
                    res = api.start_blue_border(
                        str(body.get("label") or "AI LIVE ATTIVA · ESC PER FERMARE")
                    )
                else:
                    res = api.stop_blue_border()
                self._send_json(200, res)
            else:
                self._send_json(404, {"ok": False, "error": "Endpoint sconosciuto"})

    # Libera eventualmente una precedente istanza di Ponte e-Bridge sulla porta 47821
    _release_existing_instance(BRIDGE_PORT)

    servers = []
    ThreadingHTTPServer.allow_reuse_address = True
    chosen_port = BRIDGE_PORT

    for candidate_port in range(BRIDGE_PORT, BRIDGE_PORT + 10):
        try:
            httpd_v4 = ThreadingHTTPServer((BRIDGE_HOST, candidate_port), LocalStandaloneHandler)
            threading.Thread(target=httpd_v4.serve_forever, daemon=True).start()
            servers.append(httpd_v4)
            chosen_port = candidate_port
            break
        except OSError as exc:
            log_diag(f"Porta {candidate_port} occupata ({exc}), provo la successiva...")

    api.active_port = chosen_port

    # Ascolta anche su ::1 cosi http://localhost:<port> risponde istantaneamente sia su IPv4 che IPv6!
    try:
        ThreadingHTTPServerV6.allow_reuse_address = True
        httpd_v6 = ThreadingHTTPServerV6(("::1", chosen_port), LocalStandaloneHandler)
        threading.Thread(target=httpd_v6.serve_forever, daemon=True).start()
        servers.append(httpd_v6)
    except Exception:
        pass

    # Verifica attiva che il server locale risponda prima di aprire Edge WebView2
    for _ in range(20):
        try:
            with socket.create_connection(("127.0.0.1", chosen_port), timeout=0.3):
                break
        except OSError:
            time.sleep(0.05)

    api.bridge_ready = len(servers) > 0
    log_diag(f"HTTP locale avviato su http://localhost:{chosen_port}/ (servers={len(servers)})")
    return servers


def resolve_app_icon_path() -> str:
    """Trova l'icona ufficiale .ico dell'app (anche dopo aggiornamenti OTA)."""
    candidates = [
        os.path.join(LIVE_WEBAPP_DIR, "app-icon.ico"),
        os.path.join(APP_DATA_DIR, "app_icon.ico"),
        os.path.join(RESOURCE_DIR, "app_icon.ico"),
        os.path.join(RESOURCE_DIR, "webapp", "app-icon.ico"),
        os.path.join(LIVE_WEBAPP_DIR, "favicon.ico"),
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return ""


_KEEP_HICONS = []


def patch_winforms_default_icon(icon_path: str) -> None:
    """Imposta l'icona ufficiale NEL COSTRUTTORE WinForms di pywebview PRIMA che la finestra appaia!
    In questo modo la barra delle applicazioni mostra subito il logo Ponte e-Bridge (zero flash icona generica)."""
    if not icon_path or not os.path.isfile(icon_path):
        return
    try:
        import clr  # type: ignore
        clr.AddReference("System.Drawing")
        import System.Drawing  # type: ignore
        from webview.platforms import winforms  # type: ignore

        ico = System.Drawing.Icon(icon_path)
        _KEEP_HICONS.append(ico)

        browser_form_cls = getattr(getattr(winforms, "BrowserView", None), "BrowserForm", None)
        if browser_form_cls is None:
            return
        if getattr(browser_form_cls, "_ponte_icon_patched", False):
            return

        orig_init = browser_form_cls.__init__

        def _patched_init(self, *args, **kwargs):
            orig_init(self, *args, **kwargs)
            try:
                self.Icon = ico
                self.ShowIcon = True
                self.Text = "Ponte e-Bridge"
            except Exception:
                pass

        browser_form_cls.__init__ = _patched_init
        browser_form_cls._ponte_icon_patched = True
    except Exception as exc:
        log_diag(f"patch_winforms_default_icon skipped: {exc}")


def apply_winforms_icon_ui_safe(icon_path: str) -> None:
    """Applica l'icona al Form WinForms in modo sicuro sul thread UI (mai cross-thread diretto)."""
    if not icon_path or not os.path.isfile(icon_path):
        return
    try:
        import clr  # type: ignore
        clr.AddReference("System")
        clr.AddReference("System.Drawing")
        clr.AddReference("System.Windows.Forms")
        import System  # type: ignore
        import System.Drawing  # type: ignore
        import System.Windows.Forms as WinForms  # type: ignore

        ico = System.Drawing.Icon(icon_path)
        _KEEP_HICONS.append(ico)

        for form in list(WinForms.Application.OpenForms):
            try:
                def _apply(target_form=form, target_ico=ico):
                    try:
                        target_form.Icon = target_ico
                        target_form.ShowIcon = True
                        target_form.Text = "Ponte e-Bridge"
                    except Exception:
                        pass

                if form.InvokeRequired:
                    form.BeginInvoke(System.Action(_apply))
                else:
                    _apply()
            except Exception:
                pass
    except Exception:
        pass


def apply_win32_window_polish_async(icon_path: str, api_ref=None) -> None:
    """Applica Win32 thread-safe WM_SETICON + SetClassLongPtrW + angoli arrotondati Win11."""
    def _worker() -> None:
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            user32.LoadImageW.argtypes = [
                wintypes.HINSTANCE,
                wintypes.LPCWSTR,
                wintypes.UINT,
                ctypes.c_int,
                ctypes.c_int,
                wintypes.UINT,
            ]
            user32.LoadImageW.restype = wintypes.HANDLE
            user32.SendMessageW.argtypes = [
                wintypes.HWND,
                wintypes.UINT,
                wintypes.WPARAM,
                wintypes.LPARAM,
            ]
            user32.SendMessageW.restype = ctypes.c_ssize_t
            user32.GetWindowThreadProcessId.argtypes = [
                wintypes.HWND,
                ctypes.POINTER(wintypes.DWORD),
            ]
            user32.GetWindowThreadProcessId.restype = wintypes.DWORD
            user32.IsWindowVisible.argtypes = [wintypes.HWND]
            user32.IsWindowVisible.restype = wintypes.BOOL

            set_class_long = getattr(user32, "SetClassLongPtrW", None) or getattr(user32, "SetClassLongW", None)
            if set_class_long is not None:
                set_class_long.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
                set_class_long.restype = ctypes.c_ssize_t

            IMAGE_ICON = 1
            LR_LOADFROMFILE = 0x0010
            WM_SETICON = 0x0080
            ICON_SMALL = 0
            ICON_BIG = 1
            GCLP_HICON = -14
            GCLP_HICONSM = -34

            hicon_big = None
            hicon_small = None
            if icon_path and os.path.isfile(icon_path):
                hicon_big = user32.LoadImageW(None, icon_path, IMAGE_ICON, 256, 256, LR_LOADFROMFILE)
                hicon_small = user32.LoadImageW(None, icon_path, IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
                if hicon_big:
                    _KEEP_HICONS.append(hicon_big)
                if hicon_small:
                    _KEEP_HICONS.append(hicon_small)

            my_pid = os.getpid()
            ENUM_CB = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

            for _ in range(120):
                found_hwnds = []

                def _cb(hwnd, _lparam):
                    pid = wintypes.DWORD(0)
                    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                    if pid.value == my_pid and user32.IsWindowVisible(hwnd):
                        found_hwnds.append(hwnd)
                    return True

                user32.EnumWindows(ENUM_CB(_cb), 0)
                if found_hwnds:
                    if api_ref is not None:
                        api_ref.main_hwnd = found_hwnds[0]
                    for hwnd in found_hwnds:
                        if hicon_small:
                            user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, hicon_small)
                            if set_class_long is not None:
                                try:
                                    set_class_long(hwnd, GCLP_HICONSM, hicon_small)
                                except Exception:
                                    pass
                        if hicon_big:
                            user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, hicon_big)
                            if set_class_long is not None:
                                try:
                                    set_class_long(hwnd, GCLP_HICON, hicon_big)
                                except Exception:
                                    pass
                        # Angoli arrotondati nativi Windows 11 anche su finestra frameless!
                        try:
                            dwmapi = ctypes.windll.dwmapi
                            DWMWA_WINDOW_CORNER_PREFERENCE = 33
                            DWMWCP_ROUND = ctypes.c_int(2)
                            dwmapi.DwmSetWindowAttribute(
                                wintypes.HWND(hwnd),
                                ctypes.c_uint(DWMWA_WINDOW_CORNER_PREFERENCE),
                                ctypes.byref(DWMWCP_ROUND),
                                ctypes.sizeof(DWMWCP_ROUND),
                            )
                        except Exception:
                            pass
                    break
                time.sleep(0.05)
        except Exception as exc:
            log_diag(f"apply_win32_window_polish_async error: {exc}")

    threading.Thread(target=_worker, daemon=True).start()


def launch_browser_app_fallback(url: str) -> bool:
    """Fallback di emergenza solo se Microsoft Edge WebView2 Runtime manca dal PC: apre Edge/Chrome in modalita app nativa."""
    browser_candidates = [
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
    ]
    for exe in browser_candidates:
        if exe and os.path.isfile(exe):
            try:
                proc = subprocess.Popen(
                    [
                        exe,
                        f"--app={url}",
                        f"--user-data-dir={os.path.join(APP_DATA_DIR, 'edge_app_profile')}",
                        "--window-size=1360,860",
                    ]
                )
                proc.wait()
                return True
            except Exception as exc:
                log_diag(f"Fallback browser launch error ({exe}): {exc}")
    webbrowser.open(url)
    return True


def main() -> None:
    log_diag(f"Avvio Ponte e-Bridge v{APP_VERSION_DEFAULT} (frozen={FROZEN}, exe={sys.executable})")
    sync_webapp_from_bundle()
    api = DesktopBridgeApi()
    servers = start_local_http_servers(api)
    api.servers = servers
    icon_path = resolve_app_icon_path()

    # Applica l'icona ufficiale PRIMA della creazione della finestra WinForms (zero icona generica!)
    patch_winforms_default_icon(icon_path)

    # Apre i file LOCALI dell'app Ponte e-Bridge su http://localhost:<port>/
    local_app_url = f"http://localhost:{api.active_port}/"

    try:
        webview.settings["ALLOW_DOWNLOADS"] = True
    except Exception:
        pass

    js_bridge = DesktopJsBridge(api)
    window = webview.create_window(
        "Ponte e-Bridge",
        url=local_app_url,
        js_api=js_bridge,
        width=1360,
        height=860,
        min_size=(960, 640),
        frameless=True,
        easy_drag=False,
        resizable=True,
        background_color="#f8fafc",
    )
    api.window = window

    def on_shown() -> None:
        apply_winforms_icon_ui_safe(icon_path)

    def on_closed() -> None:
        api.stop_blue_border()
        for srv in servers:
            try:
                srv.shutdown()
            except Exception:
                pass

    try:
        window.events.shown += on_shown
    except Exception:
        pass
    window.events.closed += on_closed
    apply_win32_window_polish_async(icon_path, api)

    started_ok = False
    try:
        webview.start(
            gui="edgechromium",
            private_mode=False,
            storage_path=WEBVIEW_PROFILE_DIR,
        )
        started_ok = True
    except Exception as exc1:
        log_diag(f"WebView2 avvio primario fallito: {exc1}\\n{traceback.format_exc()}")
        # Riprova con un profilo WebView2 secondario se il principale era temporaneamente bloccato
        alt_profile = os.path.join(APP_DATA_DIR, "webview_profile_live")
        os.makedirs(alt_profile, exist_ok=True)
        try:
            webview.start(
                gui="edgechromium",
                private_mode=False,
                storage_path=alt_profile,
            )
            started_ok = True
        except Exception as exc2:
            log_diag(f"WebView2 avvio secondario fallito: {exc2}\\n{traceback.format_exc()}")

    if not started_ok:
        api.frameless = False
        log_diag("Fallback su Microsoft Edge/Chrome --app (Edge WebView2 Runtime non disponibile).")
        launch_browser_app_fallback(local_app_url)
        on_closed()


if __name__ == "__main__":
    main()
`;
}
