"""Runs the REAL generated Windows bridge (app_desktop.py) with fake Win32/pyautogui modules underneath.
Usage: python3 bridge_check.py <app_desktop.py> <work dir>. Prints one JSON object of results."""
import ctypes
import importlib.util
import json
import os
import sys
from unittest.mock import MagicMock

app_path, work = sys.argv[1], sys.argv[2]
os.environ["LOCALAPPDATA"] = work
os.environ["USERPROFILE"] = work
ctypes.windll = MagicMock()
keys = []
gui = MagicMock()
gui.FailSafeException = type("FailSafeException", (Exception,), {})
gui.press.side_effect = lambda k, *a, **kw: keys.append(k)
gui.hotkey.side_effect = lambda *k, **kw: keys.append("+".join(k))
clip = MagicMock()
clip.copy.side_effect = lambda v: keys.append(f"copy:{v}")
for name, mod in {"pyautogui": gui, "pyperclip": clip}.items():
    sys.modules[name] = mod
for name in ("mss", "webview", "PIL", "PIL.Image", "PIL.ImageGrab", "keyboard", "comtypes", "comtypes.client"):
    sys.modules.setdefault(name, MagicMock())

spec = importlib.util.spec_from_file_location("app_desktop", app_path)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)
api = app.DesktopBridgeApi()
out = {}

for key, fname in (("xml", "f.xml"), ("p7m", "f.xml.p7m"), ("lotto", "lotto.xml")):
    out[key] = api.read_local_file(os.path.join(work, fname))
out["list"] = api.list_local_files(work, ".xml")

# Use the shipped Excel template and an invented company to verify the generated bridge.
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

template = Path(__file__).resolve().parents[1] / "public" / "Ponte_Aziende.xlsx"
source = Path(work) / template.name
ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
with ZipFile(template) as src, ZipFile(source, "w") as dst:
    for item in src.infolist():
        data = src.read(item)
        if item.filename == "xl/worksheets/sheet1.xml":
            root = ET.fromstring(data)
            row = root.find(f".//{ns}row[@r='3']")
            for addr, value in {"A3":"Impresa prova", "B3":"00042", "L3":"Nota precedente"}.items():
                cell = row.find(f"{ns}c[@r='{addr}']")
                if cell is None:
                    cell = ET.SubElement(row, ns + "c", {"r":addr})
                cell.set("t","inlineStr")
                ET.SubElement(ET.SubElement(cell, ns+"is"), ns+"t").text = value
            data = ET.tostring(root, encoding="utf-8")
        dst.writestr(item,data)
original = source.read_bytes()
folders = api._resolve_user_folder
api._resolve_user_folder = lambda _: work
request = dict(codice="42", nome="Impresa prova", numero="306", data="12122026", controllo="21122026", buchi=[301])
draft = api.tabellone_draft(request)
again = api.tabellone_draft(request)
wrong = api.tabellone_draft(dict(request, nome="Altra ditta"))
out["draft"] = dict(result=draft, repeated=draft == again, intact=source.read_bytes() == original,
                    rejected=not wrong["ok"], cells=api.read_local_file(draft["path"])["cells"] if draft["ok"] else {})
api._resolve_user_folder = folders

win = lambda title, proc, **kw: dict(title=title, processName=proc, hwnd=len(title), **kw)
rdp = win("SRV01 - Connessione", "mstsc.exe")
tab = win("ponte-e-bridge - Google Chrome", "chrome.exe")
local = win("Buffetti e-Bridge", "ebridge.exe")
pick = lambda q, wins: (api._ebridge_window(q, wins) or {}).get("title")
out["windows"] = {
    "rdp_not_browser_tab": pick("e-Bridge", [tab, rdp]),
    "local_first": pick("e-bridge", [tab, rdp, local]),
    "other_query": pick("chrome", [tab, rdp]),
}
api.list_user_windows = lambda: [dict(rdp, isSelf=False, minimized=False, className="TscShellContainerClass")]
out["close_ebridge_keeps_rdp"] = api.manage_windows("close", "e-Bridge").get("ok") is False

ctl = lambda name, cls, x, y: {"text": name, "className": cls, "x": x, "y": y, "id": "?"}
bar = [ctl(f"Preferito {i}", "Button", 10 + i, 20) for i in range(50)]
page = [ctl("Cerca", "Button", 300, 400), ctl("Totale", "Text", 300, 500), ctl("P.IVA", "Edit", 300, 450)]
kept = api._rank_controls(bar + page, (0, 80, 500, 1000), 45)
out["rank"] = {"n": len(kept), "names": [c["text"] for c in kept if c["y"] > 80], "ids": len({c["id"] for c in kept})}

real_unicode = api._send_unicode_text
api._send_unicode_text = lambda v, char_delay=0: keys.append(f"unicode:{v}")
api._focused_control_type_id = lambda: 0
api._get_foreground_info = lambda: {"processName": "mstsc.exe"}
keys.clear()
api.execute_type("100,00", True, True)
out["rdp_type"] = list(keys)
keys.clear()
api.execute_type("100,00", True, True, force_paste=True)
out["rdp_paste"] = list(keys)

# The page-goes-blue bug: a click that missed the field must never end in Ctrl+A.
app.time.sleep = lambda s: None
chrome = {"processName": "chrome.exe", "isBrowser": True, "title": "Prova - Google Chrome"}
api._get_foreground_info = lambda: chrome


def run(focus, fn):
    api._focused_control_type_id = lambda: focus
    keys.clear()
    res = fn()
    return {"ok": res.get("ok"), "missed": bool(res.get("focusMissed")), "keys": list(keys)}


DOCUMENT, EDIT = 50030, 50004
out["page"] = {
    "type_missed": run(DOCUMENT, lambda: api.execute_type("Rossi", True)),
    "type_field": run(EDIT, lambda: api.execute_type("Rossi", True)),
    "read_missed": run(DOCUMENT, lambda: api.execute_read_selection()),
    "keys_missed": run(DOCUMENT, lambda: api.execute_keys(["ctrl", "a"])),
    "keys_field": run(EDIT, lambda: api.execute_keys(["ctrl", "a"])),
    "sequence_missed": run(DOCUMENT, lambda: api.execute_key_sequence([{"keys": ["ctrl", "a"]}, {"text": "x"}])),
}
own = lambda title, proc: api._is_self_hwnd(1, 1, title, proc)
out["self"] = {
    "studio_tab": own("Ponte FatturaPA — Workspace e-Bridge | Google AI Studio - Google Chrome", "chrome.exe"),
    "pages_tab": own("Ponte e-Bridge - Google Chrome", "chrome.exe"),
    "app_mode": own("Ponte e-Bridge", "msedge.exe"),
    "exe": own("qualsiasi", "Ponte_eBridge.exe"),
}


class FakeImage:
    """Grey pixels: 255 paper, 0 ink."""

    def __init__(self, rows):
        self.rows, self.size = rows, (len(rows[0]), len(rows))

    def crop(self, b):
        return FakeImage([r[b[0]:b[2]] for r in self.rows[b[1]:b[3]]])

    def convert(self, _mode):
        return self

    def resize(self, size, *_a):
        return FakeImage([[255] * size[0]] * size[1])

    def tobytes(self):
        return bytes(v for r in self.rows for v in r)

    def getcolors(self, _n):
        return [(1, (255, 255, 255))]


paper = [[255] * 60 for _ in range(60)]
for top, ticked in ((5, False), (35, True)):
    for i in range(13):
        for y, x in ((top, 10 + i), (top + 12, 10 + i), (top + i, 10), (top + i, 22)):
            paper[y][x] = 0
        if ticked and 2 < i < 10:
            paper[top + i][10 + i] = paper[top + i][11 + i] = 0
api._grab_primary = lambda: FakeImage(paper)
out["boxes"] = api.read_check_boxes(0, 0, 60, 60, 40)

# Wide screen: read in slices, a word in the overlap must come out once and in the right place.
tiles = []
api._grab_primary = lambda: FakeImage([[255] * 1920] * 1080)
api._ocr_image = lambda img: tiles.append(img.size) or ([["Conferma", 2 * 1100, 200, 100, 20]] if len(tiles) == 1 else [["Conferma", 2 * 50, 200, 100, 20]])
out["text"] = {**api.read_screen_text(""), "tiles": tiles}
# Stop: cuts the text half way, never presses Enter, drops what was queued, and the next command works.
api._send_unicode_text = real_unicode
api._get_foreground_info = lambda: {"processName": "mstsc.exe"}
api._focused_control_type_id = lambda: 0
sent = ctypes.windll.user32.SendInput


def stop_after(n, fn):
    """Like one HTTP request, with the stop arriving after n characters."""
    api._request.stops = api.stops
    sent.reset_mock()
    sent.side_effect = lambda *a: api.abort_actions() if sent.call_count == n else None
    keys.clear()
    res = fn()
    return {"ok": res["ok"], "chars": sent.call_count, "keys": list(keys)}


typing = lambda: api.execute_type("ABCDEFGHIJ", True, False, True)
out["stop"] = {
    "type": stop_after(3, typing),
    "last_char": stop_after(10, typing),
    "sequence": stop_after(3, lambda: api.execute_key_sequence([{"text": "ABCDEFGHIJ"}, {"keys": ["tab"]}])),
    "after": stop_after(0, typing),
}
api._request.stops = api.stops
api.abort_actions()  # pressed while this one was waiting its turn
mouse = []
api._win32_mouse_event = mouse.append
try:
    api.execute_click(500, 500)
    out["stop"]["queued"] = "partita"
except app.ActionStopped:
    out["stop"]["queued"] = "scartata"
api._request.stops = api.stops
api._win32_move_physical = lambda *a, **k: api.abort_actions()  # pressed while the mouse travels
api._ensure_self_not_covering = lambda *a: False
api._norm_to_px = lambda x, y: (int(x), int(y))
out["stop"]["click"] = [api.execute_click(500, 500)["ok"], len(mouse)]

# Two screens: the main one starts at 0,0 even when Windows lists it second.
screens = MagicMock(monitors=[{"left": -1920, "top": 0}, {"left": -1920, "top": 0, "n": 2}, {"left": 0, "top": 0, "n": 1}])
out["primary"] = app._primary_monitor(screens)["n"]


def reads_only_changes(Image, ImageChops, ImageFilter):
    """Every word is a box with its own grey: the fake reader finds the greys. A partial read must equal a full one."""
    app.Image, app.ImageChops = Image, ImageChops
    seen = []

    def reader(tile):
        seen.append(tile.size[0] * tile.size[1] / 4)
        grey = tile.convert("L")
        found, count = [], grey.histogram()
        for shade in range(10, 200, 5):
            if count[shade] < 1000:
                continue
            # The enlarged edges blend into other greys: only solid areas are words.
            b = grey.point(lambda v: 255 if v == shade else 0).filter(ImageFilter.MinFilter(3)).getbbox()
            if b:
                found.append([str(shade), b[0] - 1, b[1] - 1, b[2] - b[0] + 2, b[3] - b[1] + 2])
        return found

    def screen(words):
        img = Image.new("RGB", (1400, 500), "white")
        for shade, (x, y) in words.items():
            img.paste((shade,) * 3, (x, y, x + 60, y + 14))
        return img

    api._ocr_image = reader
    api.ocr_lock = app.threading.RLock()

    def read(words, fresh=False):
        seen.clear()
        api._grab_primary = lambda: screen(words)
        res = api.read_screen_text("", fresh)
        return sorted((w["t"], w["x"], w["y"], w["w"]) for w in res["words"]), sum(seen) / 7e5

    words = {10 + 5 * i: (30 + 220 * (i % 6), 40 + 120 * (i // 6)) for i in range(20)}
    read(words)
    same = read(words)
    words[180] = (400, 340)  # added between two rows
    del words[45]  # removed
    words[60] = (words[60][0] + 25, words[60][1])  # moved over its own old place
    words[190] = words.pop(100)  # rewritten in place
    part, full = read(words), read(words, True)
    return {"same": same[1], "equal": part[0] == full[0], "n": len(part[0]), "part": round(part[1], 3), "full": round(full[1], 2)}


for name in ("PIL", "PIL.Image", "PIL.ImageGrab"):
    sys.modules.pop(name, None)
try:
    from PIL import Image as RealImage, ImageChops as RealChops, ImageFilter as RealFilter
except ImportError:
    out["changes"] = None  # no Pillow on this PC: nothing to test with
else:
    out["changes"] = reads_only_changes(RealImage, RealChops, RealFilter)
guarded = app.DesktopBridgeApi()
rect = {"left": 0, "top": 0, "width": 1000, "height": 1000}
target = {"hwnd": 82, "rect": rect}
guarded._hwnd_rect_norm = lambda _: rect
guarded._get_foreground_info = lambda: {"hwnd": 81}
guarded._get_root_hwnd_at = lambda *_: 83
guarded._norm_to_px = lambda *_: (500,500)
keys.clear()
wrong_keys = guarded.execute_keys(["enter"], input_target=target)
guarded._get_foreground_info = lambda: {"hwnd": 82}
covered_click = guarded.execute_click(500,500,input_target=target)
guarded._hwnd_rect_norm = lambda _: dict(rect, left=10)
moved_keys = guarded.execute_key_sequence([{"keys":["tab"]}],input_target=target)
out["inputGuard"] = not any(x["ok"] for x in (wrong_keys,covered_click,moved_keys)) and not keys

print(json.dumps(out))
