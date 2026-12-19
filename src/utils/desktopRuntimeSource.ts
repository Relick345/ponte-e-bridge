// Pure zero-import module shared safely by Vite frontend and Node.js server.ts (Cloud Run)

export function buildLauncherBootPy(): string {
  return `"""
Ponte e-Bridge — Native Windows Executable Bootstrapper (Auto-Updating)
Compilato in Ponte_eBridge.exe con icona ufficiale incorporata; esegue
dinamicamente %LOCALAPPDATA%\\PonteEBridgeAI\\app_desktop.py cosi anche gli
aggiornamenti OTA 1-clic possono aggiornare finestra, icona e scorciatoie!
"""
import ctypes
import os
import runpy
import shutil
import sys
import traceback

# 1. DPI Awareness + AppUserModelID dedicato PRIMA di qualunque finestra Win32/WinForms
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
from PIL import Image  # noqa: F401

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
- Profilo persistente in %LOCALAPPDATA%\\PonteEBridgeAI\\webview_profile (login Firebase sempre ricordato).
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
    POST /windows/manage        -> chiude/riduce/ingrandisce/porta in primo piano 1 o TUTTE le finestre (anche ridotte a icona, mai se stesso!)
    POST /apps/open             -> avvio istantaneo app Windows comuni senza attesa Menu Start
    GET  /screenshot            -> cattura schermo nativo Windows 1:1 senza popup browser
    POST /action/click          -> clic sinistro / doppio / destro ad alta precisione
    POST /action/keys           -> Tab, scorciatoie Windows / Remote Desktop (con blocco anti-autochiusura Alt+F4)
    POST /action/type           -> Ctrl+A + Ctrl+V (preserva accenti italiani) + Tab opzionale
    POST /action/scroll         -> scorrimento rotella mouse su/giu
    POST /overlay               -> attiva/disattiva bordo blu Win32 click-through su tutto il monitor
"""
import base64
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

# 1. Abilita Per-Monitor DPI Awareness PRIMA di importare pyautogui / tkinter / mss
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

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
    """Processo figlio (--overlay): illumina di blu tutto il monitor Windows senza bloccare i clic."""
    import tkinter as tk

    GWL_EXSTYLE = -20
    WS_EX_LAYERED = 0x00080000
    WS_EX_TRANSPARENT = 0x00000020
    WS_EX_TOPMOST = 0x00000008
    WS_EX_TOOLWINDOW = 0x00000080

    CHROMA_KEY = "#00ff00"
    BORDER_COLOR = "#0ea5e9"
    BORDER_PX = 6

    root = tk.Tk()
    root.overrideredirect(True)
    root.attributes("-topmost", True)
    root.configure(bg=CHROMA_KEY)
    root.wm_attributes("-transparentcolor", CHROMA_KEY)

    w = root.winfo_screenwidth()
    h = root.winfo_screenheight()
    root.geometry(f"{w}x{h}+0+0")

    canvas = tk.Canvas(root, width=w, height=h, bg=CHROMA_KEY, highlightthickness=0)
    canvas.pack(fill="both", expand=True)

    canvas.create_rectangle(0, 0, w, BORDER_PX, fill=BORDER_COLOR, outline="")
    canvas.create_rectangle(0, h - BORDER_PX, w, h, fill=BORDER_COLOR, outline="")
    canvas.create_rectangle(0, 0, BORDER_PX, h, fill=BORDER_COLOR, outline="")
    canvas.create_rectangle(w - BORDER_PX, 0, w, h, fill=BORDER_COLOR, outline="")

    pill_w = 410
    pill_h = 28
    px1 = w - pill_w - 18
    py1 = h - pill_h - 54
    canvas.create_rectangle(
        px1, py1, px1 + pill_w, py1 + pill_h, fill="#020617", outline=BORDER_COLOR, width=2
    )
    canvas.create_text(
        px1 + pill_w // 2,
        py1 + pill_h // 2,
        text=status_text,
        fill="#e0f2fe",
        font=("Segoe UI", 9, "bold"),
    )

    root.update_idletasks()
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(root.winfo_id())
        style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        user32.SetWindowLongW(
            hwnd,
            GWL_EXSTYLE,
            style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
        )
    except Exception:
        pass

    root.mainloop()


# Entrypoint rapido per il processo figlio del bordo blu (funziona sia in .exe --onedir sia in Python)
if "--overlay" in sys.argv:
    idx = sys.argv.index("--overlay")
    lbl = sys.argv[idx + 1] if len(sys.argv) > idx + 1 else "AI ATTIVA SU WINDOWS · ESC PER FERMARE"
    run_border_overlay(lbl)
    sys.exit(0)


import mss
import pyautogui
import pyperclip
import webview
from PIL import Image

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

KEY_ALIASES = {
    "control": "ctrl",
    "return": "enter",
    "escape": "esc",
    "windows": "win",
    "super": "win",
    "delete": "del",
    "arrowdown": "down",
    "arrowup": "up",
    "arrowleft": "left",
    "arrowright": "right",
}


def log_diag(msg: str) -> None:
    try:
        with open(STARTUP_LOG_PATH, "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\\n")
    except Exception:
        pass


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


class DesktopBridgeApi:
    def __init__(self) -> None:
        self.cfg = load_config()
        self.overlay_proc = None
        self.stop_event = threading.Event()
        self.action_lock = threading.Lock()
        self.update_lock = threading.Lock()
        self.auth_lock = threading.Lock()
        self.pending_auth = None
        self.bridge_ready = False
        self.active_port = BRIDGE_PORT
        self.frameless = True
        self.window = None
        self.main_hwnd = None
        self.servers = []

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

    def capture_screen_jpeg(self, hd: bool = False, max_side_override: int = 0, quality_override: int = 0) -> dict:
        try:
            with mss.mss() as sct:
                monitor = sct.monitors[1]
                shot = sct.grab(monitor)
                img = Image.frombytes("RGB", shot.size, shot.rgb)

            orig_w, orig_h = img.size
            if max_side_override and max_side_override >= 640:
                max_side = min(2560, int(max_side_override))
            else:
                max_side = 1920 if hd else 1024
            if quality_override and 40 <= quality_override <= 96:
                quality = int(quality_override)
            else:
                quality = 88 if hd else 68
            if orig_w > max_side or orig_h > max_side:
                img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return {
                "ok": True,
                "dataUrl": f"data:image/jpeg;base64,{b64}",
                "width": orig_w,
                "height": orig_h,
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

            # Mantieni finestra di zoom ampia anche vicino ai bordi dello schermo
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
                monitor = sct.monitors[1]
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

    def get_foreground_controls(self, max_controls: int = 45) -> dict:
        """Ispezione nativa Win32 (EnumChildWindows) dei controlli della finestra in primo piano
        (pulsanti, caselle di testo, combobox, elenchi su Buffetti e-Bridge, Esplora File e dialoghi Windows)."""
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            fg = self._get_foreground_info()
            fg_hwnd = int(fg.get("hwnd") or 0)
            if not fg_hwnd or fg.get("isSelf"):
                return {"ok": True, "controls": [], "foreground": fg}

            screen_w, screen_h = pyautogui.size()
            if screen_w <= 0 or screen_h <= 0:
                return {"ok": True, "controls": [], "foreground": fg}

            controls = []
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
                    if w_px < 10 or h_px < 10 or rect.right <= 0 or rect.bottom <= 0:
                        return True
                    if rect.left >= screen_w or rect.top >= screen_h:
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

                    cls_low = cls_name.lower()
                    is_interactive = any(
                        tok in cls_low
                        for tok in ("edit", "button", "combo", "list", "tree", "tab", "grid", "toolbar", "menu")
                    )
                    if not is_interactive and not text_val:
                        return True

                    cx = int(round(((rect.left + rect.right) / 2.0 / screen_w) * 1000.0))
                    cy = int(round(((rect.top + rect.bottom) / 2.0 / screen_h) * 1000.0))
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
            return {"ok": True, "controls": controls, "foreground": fg}
        except Exception as exc:
            return {"ok": False, "controls": [], "error": str(exc)}

    def _get_speed_profile(self, speed_override: str = "") -> dict:
        sp = str(speed_override or self.cfg.get("rdp_speed", "normal") or "normal").strip().lower()
        if sp == "safe":
            return {"name": "safe", "move": 0.06, "settle": 0.16, "key_gap": 0.085, "paste_gap": 0.12}
        if sp == "fast":
            return {"name": "fast", "move": 0.015, "settle": 0.045, "key_gap": 0.025, "paste_gap": 0.045}
        return {"name": "normal", "move": 0.03, "settle": 0.09, "key_gap": 0.05, "paste_gap": 0.075}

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
            return {
                "hwnd": fg,
                "title": title,
                "processName": proc,
                "isExcel": is_excel,
                "isDesktopExcel": is_desktop_excel,
                "isBrowser": is_browser,
                "isSelf": self._is_self_hwnd(fg, fg_pid.value, title, proc),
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

    def _send_unicode_text(self, text: str, char_delay: float = 0.008) -> None:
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

    def execute_click(
        self,
        x_norm: float,
        y_norm: float,
        double_click: bool = False,
        right_click: bool = False,
        speed: str = "",
    ) -> dict:
        with self.action_lock:
            try:
                prof = self._get_speed_profile(speed)
                screen_w, screen_h = pyautogui.size()
                px = max(2, min(screen_w - 2, int((float(x_norm) / 1000.0) * screen_w)))
                py = max(2, min(screen_h - 2, int((float(y_norm) / 1000.0) * screen_h)))
                self._ensure_self_not_covering(px, py)
                pyautogui.moveTo(px, py, duration=prof["move"])
                if right_click:
                    pyautogui.rightClick(px, py)
                elif double_click:
                    pyautogui.doubleClick(px, py)
                else:
                    pyautogui.click(px, py)
                return {"ok": True, "px": px, "py": py}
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
            t_low = (title or "").lower()
            if "ponte e-bridge" in t_low or "ponte fatturapa" in t_low:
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
            (("teams",), ("ms-teams.exe", "teams.exe"), ("teams",)),
            (("paint",), ("mspaint.exe",), ("paint",)),
            (("impostazioni", "settings"), ("systemsettings.exe",), ("impostazioni", "settings")),
            (("acrobat", "pdf", "adobe"), ("acrobat.exe", "acrord32.exe"), ("acrobat", ".pdf")),
            (("spotify",), ("spotify.exe",), ("spotify",)),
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
            matched = [w for w in other_wins if self._matches_window_target(w, tgt)]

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
                    user32.SetForegroundWindow(hwnd)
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
            try:
                if user32.IsIconic(hwnd):
                    user32.ShowWindow(hwnd, SW_RESTORE)
                user32.SetForegroundWindow(hwnd)
            except Exception:
                pass
            return {
                "ok": True,
                "action": "focus",
                "actedCount": 1,
                "titles": [selected[0]["title"]],
            }

        return {"ok": False, "error": f"Azione finestra non supportata: {act}"}

    def open_direct_app(self, app_name: str) -> dict:
        """Avvia istantaneamente (<50ms) le app Windows piu comuni senza dover aprire il Menu Start."""
        raw = str(app_name or "").strip()
        low = raw.lower()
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
            "chrome": ["cmd", "/c", "start", "", "chrome"],
            "google chrome": ["cmd", "/c", "start", "", "chrome"],
            "google": ["cmd", "/c", "start", "", "chrome"],
            "edge": ["cmd", "/c", "start", "", "msedge"],
            "microsoft edge": ["cmd", "/c", "start", "", "msedge"],
            "excel": ["cmd", "/c", "start", "", "excel"],
            "word": ["cmd", "/c", "start", "", "winword"],
            "impostazioni": ["cmd", "/c", "start", "", "ms-settings:"],
        }
        cmd = direct_map.get(low)
        if not cmd:
            for k, v in direct_map.items():
                if k in low and len(k) >= 4:
                    cmd = v
                    break
        if not cmd:
            return {"ok": False, "useStartMenuFallback": True}
        try:
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if cmd[0] == "cmd" else 0
            subprocess.Popen(cmd, creationflags=creation_flags)
            return {"ok": True, "launchedDirectly": True, "appName": raw}
        except Exception as exc:
            return {"ok": False, "useStartMenuFallback": True, "error": str(exc)}

    def execute_keys(self, keys: list, repeat: int = 1, speed: str = "") -> dict:
        with self.action_lock:
            try:
                normalized = [
                    KEY_ALIASES.get(str(k).strip().lower(), str(k).strip().lower())
                    for k in keys
                    if str(k).strip()
                ]
                if not normalized:
                    return {"ok": False, "error": "Nessun tasto specificato."}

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
                for idx in range(reps):
                    if len(normalized) == 1:
                        pyautogui.press(normalized[0])
                    else:
                        pyautogui.hotkey(*normalized)
                    if idx < reps - 1:
                        time.sleep(prof["key_gap"])
                return {"ok": True, "keys": normalized, "repeat": reps}
            except pyautogui.FailSafeException:
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza attivo."}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def execute_type(
        self,
        text: str,
        replace_existing: bool = True,
        press_tab_after: bool = False,
        press_enter: bool = False,
        speed: str = "",
        use_unicode: bool = False,
        excel_safe: bool = True,
    ) -> dict:
        with self.action_lock:
            try:
                prof = self._get_speed_profile(speed)
                fg = self._get_foreground_info()
                if fg.get("isSelf"):
                    self.lower_self_behind()
                    time.sleep(0.08)
                    fg = self._get_foreground_info()
                is_excel = bool(excel_safe and fg.get("isExcel"))
                is_browser = bool(fg.get("isBrowser"))
                val = str(text if text is not None else "")

                if is_excel:
                    # SICUREZZA EXCEL: MAI premere Ctrl+A sul foglio (selezionerebbe tutta la tabella!).
                    # Usa Delete (svuota SOLO la cella selezionata) -> F2 (modifica in cella) -> incolla/Unicode!
                    if replace_existing:
                        pyautogui.press("delete")
                        time.sleep(prof["key_gap"])
                    should_unicode = bool(use_unicode or is_browser)
                    if val != "":
                        pyautogui.press("f2")
                        time.sleep(prof["key_gap"])
                        if should_unicode:
                            self._send_unicode_text(val, char_delay=0.010 if prof["name"] == "safe" else 0.004)
                        else:
                            pyperclip.copy(val)
                            time.sleep(0.02)
                            pyautogui.hotkey("ctrl", "v")
                        time.sleep(prof["paste_gap"])
                    if press_enter:
                        pyautogui.press("enter")
                    elif press_tab_after:
                        pyautogui.press("tab")
                    return {"ok": True, "excelSafe": True, "usedUnicode": should_unicode}

                if replace_existing:
                    pyautogui.hotkey("ctrl", "a")
                    time.sleep(prof["key_gap"])
                    pyautogui.press("backspace")
                    time.sleep(max(0.02, prof["key_gap"] * 0.6))

                if use_unicode:
                    self._send_unicode_text(val, char_delay=0.012 if prof["name"] == "safe" else 0.005)
                else:
                    pyperclip.copy(val)
                    time.sleep(0.02)
                    pyautogui.hotkey("ctrl", "v")
                time.sleep(prof["paste_gap"])

                if press_enter:
                    pyautogui.press("enter")
                elif press_tab_after:
                    pyautogui.press("tab")
                return {"ok": True, "excelSafe": False, "usedUnicode": bool(use_unicode)}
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
        1) Abbassa automaticamente Ponte e-Bridge se copre (x,y).
        2) Se la finestra target non era attiva, fa focus-click + select-click per agganciare davvero la cella!
        3) Usa Ctrl+G (cellRef) SOLO su Excel Desktop nativo (MAI nei browser dove Ctrl+G apre Trova!).
        4) Usa Delete -> F2 -> digitazione Unicode pulita su Excel Online/browser (zero popup clipboard!) o Ctrl+V/Unicode su Desktop/RDP -> Enter!"""
        with self.action_lock:
            try:
                user32 = ctypes.windll.user32
                prof = self._get_speed_profile(speed)
                screen_w, screen_h = pyautogui.size()
                val = str(text if text is not None else "")
                ref = str(cell_ref or "").strip().upper()
                ck = str(confirm_key or "enter").strip().lower()

                if x_norm is not None and y_norm is not None:
                    px = max(2, min(screen_w - 2, int((float(x_norm) / 1000.0) * screen_w)))
                    py = max(2, min(screen_h - 2, int((float(y_norm) / 1000.0) * screen_h)))
                    self._ensure_self_not_covering(px, py)
                    fg_before = int(user32.GetForegroundWindow() or 0)
                    target_root = self._get_root_hwnd_at(px, py)

                    pyautogui.moveTo(px, py, duration=prof["move"])
                    pyautogui.click(px, py)
                    time.sleep(max(0.09, prof["settle"]))

                    # Se la finestra sotto (px,py) NON era in primo piano, il primo click l'ha solo attivata:
                    # un secondo click lento garantisce che la cella specifica sia davvero selezionata!
                    if target_root and target_root != fg_before:
                        time.sleep(max(0.10, prof["settle"]))
                        pyautogui.click(px, py)
                        time.sleep(max(0.09, prof["settle"]))

                fg_after = self._get_foreground_info()
                is_browser = bool(fg_after.get("isBrowser"))
                is_desktop_excel = bool(fg_after.get("isDesktopExcel"))

                # Ctrl+G SOLO su Excel Desktop nativo (MAI su Chrome/Brave/Edge dove Ctrl+G è "Trova successivo"!)
                if (
                    ref
                    and len(ref) <= 10
                    and any(c.isalpha() for c in ref)
                    and any(c.isdigit() for c in ref)
                    and (is_desktop_excel or (not is_browser and x_norm is None))
                ):
                    pyautogui.hotkey("ctrl", "g")
                    time.sleep(max(0.14, prof["settle"] * 1.4))
                    self._send_unicode_text(ref, char_delay=0.006)
                    time.sleep(prof["key_gap"])
                    pyautogui.press("enter")
                    time.sleep(max(0.10, prof["settle"]))

                # Svuota SOLO questa singola cella (sicuro su Excel Desktop, Online, Sheets, RDP!)
                pyautogui.press("delete")
                time.sleep(prof["key_gap"])

                # Su Excel Online / Google Sheets nel browser digita direttamente in Unicode SENZA F2
                # (nei browser F2 puo essere intercettato, mentre scrivere sulla cella selezionata apre sempre la modifica pulita!).
                should_unicode = bool(use_unicode or is_browser)
                if val != "":
                    if not is_browser:
                        pyautogui.press("f2")
                        time.sleep(max(0.05, prof["key_gap"]))
                    if should_unicode:
                        char_gap = 0.008 if prof["name"] == "safe" else 0.003 if prof["name"] == "fast" else 0.005
                        self._send_unicode_text(val, char_delay=char_gap)
                    else:
                        pyperclip.copy(val)
                        time.sleep(0.025)
                        pyautogui.hotkey("ctrl", "v")
                    time.sleep(prof["paste_gap"])

                if ck in ("enter", "tab", "down", "up", "left", "right"):
                    pyautogui.press(ck)
                    time.sleep(prof["key_gap"])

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
        """Trascinamento fluido mouse Win32 (spostamento file tra cartelle, selezione testo, ridimensionamento finestre)."""
        with self.action_lock:
            try:
                prof = self._get_speed_profile(speed)
                screen_w, screen_h = pyautogui.size()
                sx = max(2, min(screen_w - 2, int((float(from_x) / 1000.0) * screen_w)))
                sy = max(2, min(screen_h - 2, int((float(from_y) / 1000.0) * screen_h)))
                tx = max(2, min(screen_w - 2, int((float(to_x) / 1000.0) * screen_w)))
                ty = max(2, min(screen_h - 2, int((float(to_y) / 1000.0) * screen_h)))
                btn = "right" if str(button or "left").lower() == "right" else "left"
                dur = max(0.12, min(1.5, float(duration or (0.45 if prof["name"] == "safe" else 0.28))))

                self._ensure_self_not_covering(sx, sy)
                self._ensure_self_not_covering(tx, ty)

                pyautogui.moveTo(sx, sy, duration=prof["move"])
                time.sleep(0.05)
                pyautogui.mouseDown(x=sx, y=sy, button=btn)
                time.sleep(0.06)
                pyautogui.moveTo(tx, ty, duration=dur)
                time.sleep(0.06)
                pyautogui.mouseUp(x=tx, y=ty, button=btn)
                return {"ok": True, "from": [sx, sy], "to": [tx, ty], "button": btn}
            except pyautogui.FailSafeException:
                try:
                    pyautogui.mouseUp()
                except Exception:
                    pass
                self.stop_blue_border()
                return {"ok": False, "error": "Arresto d'emergenza attivo."}
            except Exception as exc:
                try:
                    pyautogui.mouseUp()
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
        preservando gli appunti precedenti dell'utente."""
        with self.action_lock:
            prev_clip = None
            try:
                prof = self._get_speed_profile(speed)
                try:
                    prev_clip = pyperclip.paste()
                except Exception:
                    prev_clip = None

                if x_norm is not None and y_norm is not None:
                    screen_w, screen_h = pyautogui.size()
                    px = max(2, min(screen_w - 2, int((float(x_norm) / 1000.0) * screen_w)))
                    py = max(2, min(screen_h - 2, int((float(y_norm) / 1000.0) * screen_h)))
                    self._ensure_self_not_covering(px, py)
                    pyautogui.moveTo(px, py, duration=prof["move"])
                    if double_click:
                        pyautogui.doubleClick(px, py)
                    else:
                        pyautogui.click(px, py)
                    time.sleep(max(0.10, prof["settle"]))

                fg = self._get_foreground_info()
                is_excel = bool(fg.get("isExcel"))

                marker = f"__PONTE_RB_{secrets.token_hex(4)}__"
                try:
                    pyperclip.copy(marker)
                except Exception:
                    pass
                time.sleep(0.03)

                if not is_excel and not double_click:
                    pyautogui.hotkey("ctrl", "a")
                    time.sleep(max(0.04, prof["key_gap"]))

                pyautogui.hotkey("ctrl", "c")
                time.sleep(max(0.11, prof["paste_gap"] * 1.4))

                copied = ""
                try:
                    raw_clip = pyperclip.paste()
                    if raw_clip != marker:
                        copied = str(raw_clip or "").strip()
                except Exception:
                    copied = ""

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

    def execute_scroll(self, direction: str = "down", amount: int = 4, x_norm=None, y_norm=None) -> dict:
        with self.action_lock:
            try:
                if x_norm is not None and y_norm is not None:
                    screen_w, screen_h = pyautogui.size()
                    px = max(2, min(screen_w - 2, int((float(x_norm) / 1000.0) * screen_w)))
                    py = max(2, min(screen_h - 2, int((float(y_norm) / 1000.0) * screen_h)))
                    self._ensure_self_not_covering(px, py)
                    pyautogui.moveTo(px, py, duration=0.025)
                    time.sleep(0.03)
                steps = max(1, min(12, int(amount or 4))) * 140
                delta = steps if str(direction).lower() == "up" else -steps
                pyautogui.scroll(delta)
                return {"ok": True, "delta": delta}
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
                w, h = pyautogui.size()
                qs = urllib.parse.parse_qs(parsed.query)
                shortcut = (qs.get("shortcut") or [api.cfg.get("ptt_shortcut", "Ctrl+Space")])[0]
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

            self._serve_static_spa(route)

        def do_POST(self):
            parsed = urllib.parse.urlsplit(self.path)
            route = parsed.path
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
            elif route == "/windows/manage":
                res = api.manage_windows(
                    action=str(body.get("action") or "close"),
                    target=str(body.get("target") or ""),
                    close_all=bool(body.get("closeAll", False)),
                    include_minimized=bool(body.get("includeMinimized", True)),
                )
                self._send_json(200, res)
            elif route == "/apps/open":
                res = api.open_direct_app(str(body.get("appName") or ""))
                self._send_json(200, res)
            elif route == "/action/click":
                res = api.execute_click(
                    body.get("x", 0),
                    body.get("y", 0),
                    bool(body.get("doubleClick", False)),
                    bool(body.get("rightClick", False)),
                    str(body.get("speed") or ""),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/keys":
                res = api.execute_keys(
                    body.get("keys", []),
                    int(body.get("repeat", 1)),
                    str(body.get("speed") or ""),
                )
                self._send_json(200 if res.get("ok") else 500, res)
            elif route == "/action/type":
                res = api.execute_type(
                    body.get("text", ""),
                    bool(body.get("replaceExisting", True)),
                    bool(body.get("pressTabAfter", False)),
                    bool(body.get("pressEnter", False)),
                    str(body.get("speed") or ""),
                    bool(body.get("useUnicode", False)),
                    bool(body.get("excelSafe", True)),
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
                )
                self._send_json(200 if res.get("ok") else 500, res)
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
