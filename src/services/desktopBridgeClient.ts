import { openDesktopApps } from './desktopAppSequence';
import { isRunningInsideStandaloneExe, resolveApiUrl } from './apiConfig';
import {
  findFieldByLabel,
  formatFieldMapForModel,
  valuesMatch,
  type WindowField,
  type WindowFieldMap,
} from '../utils/fieldMap';
import { compareInvoice, readFormInFront, type FormIo } from './formRunner';

export const DESKTOP_BRIDGE_URL = 'http://127.0.0.1:47821';

function getDesktopBridgeBaseUrl(): string {
  if (typeof window !== 'undefined' && isRunningInsideStandaloneExe()) {
    return window.location.origin;
  }
  return DESKTOP_BRIDGE_URL;
}

export interface DesktopBridgeStatus {
  connected: boolean;
  standalone?: boolean;
  nativeCapture?: boolean;
  screenWidth?: number;
  screenHeight?: number;
  pttHeld?: boolean;
  escPressed?: boolean;
  pttShortcut?: string;
  version?: string;
}

export interface LiveToolCallPayload {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}

export interface ExecutedActionLog {
  id: string;
  time: string;
  ok: boolean;
  toolName: string;
  label: string;
}

export interface DesktopToolCallbacks {
  shouldStop?: () => boolean;
  abortSignal?: AbortSignal;
  onAppStep?: (message: string, ok: boolean) => void;
  speedMode?: 'safe' | 'normal' | 'fast';
  onTargetLocated?: (target: { x: number; y: number; label: string; ok: boolean }) => void;
  onAfterFrame?: (dataUrl: string) => void;
}

interface LocateTargetResult {
  found: boolean;
  x: number;
  y: number;
  confidence: number;
  matchedLabel: string;
  reason: string;
}

function createLinkedAbort(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

function sleep(ms: number, abortSignal?: AbortSignal): Promise<void> {
  if (abortSignal?.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossibile decodificare screenshot'));
    img.src = dataUrl;
  });
}

/**
 * Draws a crisp 0..1000 coordinate ruler grid onto an offscreen canvas copy of the HD screenshot.
 * Labels are placed away from top-right window controls (X, -, □) so nothing is ever obscured!
 */
export async function renderCoordinateGridOnImage(dataUrl: string): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width || 1280;
  const h = img.naturalHeight || img.height || 720;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  ctx.drawImage(img, 0, 0, w, h);

  // Minor 50-unit subtle dashed lines (never obscures Excel cells or fine text)
  ctx.save();
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.11)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 8]);
  for (let v = 50; v < 1000; v += 100) {
    const px = Math.round((v / 1000) * w) + 0.5;
    const py = Math.round((v / 1000) * h) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }
  ctx.restore();

  // Major 100-unit subtle solid lines
  ctx.save();
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.25)';
  ctx.lineWidth = 1;
  for (let v = 100; v < 1000; v += 100) {
    const px = Math.round((v / 1000) * w) + 0.5;
    const py = Math.round((v / 1000) * h) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }

  // Precision crosshair markers at major 200-unit interior intersections (zero text occlusion, dramatic coordinate accuracy!)
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.62)';
  ctx.lineWidth = 1.25;
  const crossArm = Math.max(4, Math.round(w * 0.004));
  for (let gx = 200; gx <= 800; gx += 200) {
    const px = Math.round((gx / 1000) * w) + 0.5;
    for (let gy = 200; gy <= 800; gy += 200) {
      const py = Math.round((gy / 1000) * h) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px - crossArm, py);
      ctx.lineTo(px + crossArm, py);
      ctx.moveTo(px, py - crossArm);
      ctx.lineTo(px, py + crossArm);
      ctx.stroke();
    }
  }

  // Crisp 25-unit ticks strictly on the 4 outer edges (X top/bottom + Y left/right)
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
  ctx.lineWidth = 1.5;
  for (let v = 25; v < 1000; v += 25) {
    const px = Math.round((v / 1000) * w) + 0.5;
    const py = Math.round((v / 1000) * h) + 0.5;
    const tickLen = v % 100 === 0 ? 11 : v % 50 === 0 ? 7 : 4;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, tickLen);
    ctx.moveTo(px, h - tickLen);
    ctx.lineTo(px, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(tickLen, py);
    ctx.moveTo(w - tickLen, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }

  // Edge-only coordinate badges (strictly along outer margins — NEVER covering center Excel cells or buttons!)
  const fontSize = Math.max(10, Math.round(w * 0.0078));
  const smallFontSize = Math.max(8, Math.round(w * 0.0062));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const drawLabel = (text: string, cx: number, cy: number, small = false) => {
    const fs = small ? smallFontSize : fontSize;
    ctx.font = `700 ${fs}px ui-monospace, Consolas, monospace`;
    const padX = small ? 2.5 : 3.5;
    const tw = ctx.measureText(text).width + padX * 2;
    const th = fs + 3;
    ctx.fillStyle = small ? 'rgba(2, 6, 23, 0.72)' : 'rgba(2, 6, 23, 0.86)';
    ctx.fillRect(cx - tw / 2, cy - th / 2, tw, th);
    ctx.fillStyle = small ? '#7dd3fc' : '#fde047';
    ctx.fillText(text, cx, cy + 0.5);
  };

  // X coordinate labels strictly at top & bottom outer edges (avoiding top-right X/- controls at x>=900)
  const yTop = Math.max(10, Math.round(h * 0.012));
  const yBottom = Math.min(h - 10, Math.round(h * 0.945));
  for (let x = 50; x <= 950; x += 50) {
    const px = Math.round((x / 1000) * w);
    if (x % 100 === 0) {
      if (x <= 850) drawLabel(`X${x}`, px, yTop, false);
      drawLabel(`X${x}`, px, yBottom, false);
    } else {
      drawLabel(`${x}`, px, yBottom, true);
    }
  }

  // Y coordinate labels strictly at far left & far right outer edges (NEVER across x=50%!)
  const xLeft = Math.max(18, Math.round(w * 0.014));
  const xRight = Math.min(w - 18, Math.round(w * 0.986));
  for (let y = 50; y <= 950; y += 50) {
    const py = Math.round((y / 1000) * h);
    if (y % 100 === 0) {
      drawLabel(`Y${y}`, xLeft, py, false);
      if (y >= 100) drawLabel(`Y${y}`, xRight, py, false);
    } else {
      drawLabel(`${y}`, xLeft, py, true);
    }
  }

  ctx.restore();
  return canvas.toDataURL('image/jpeg', 0.82);
}

/**
 * Draws a crisp local 0..1000 micro-grid onto a 4x zoomed crop image for sub-pixel target localization.
 */
export async function renderMicroZoomGridOnImage(dataUrl: string): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width || 720;
  const h = img.naturalHeight || img.height || 720;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  ctx.drawImage(img, 0, 0, w, h);

  ctx.save();
  // Subtle 50-unit micro-guide lines
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 6]);
  for (let v = 50; v < 1000; v += 100) {
    const px = Math.round((v / 1000) * w) + 0.5;
    const py = Math.round((v / 1000) * h) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }

  // Crisp 100-unit dashed lines
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.42)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (let v = 100; v < 1000; v += 100) {
    const px = Math.round((v / 1000) * w) + 0.5;
    const py = Math.round((v / 1000) * h) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Center reference crosshair at (500,500)
  const cx500 = Math.round(w * 0.5) + 0.5;
  const cy500 = Math.round(h * 0.5) + 0.5;
  ctx.strokeStyle = 'rgba(248, 113, 113, 0.72)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx500 - 10, cy500);
  ctx.lineTo(cx500 + 10, cy500);
  ctx.moveTo(cx500, cy500 - 10);
  ctx.lineTo(cx500, cy500 + 10);
  ctx.stroke();

  const fs = Math.max(10, Math.round(w * 0.017));
  ctx.font = `700 ${fs}px ui-monospace, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const drawBadge = (text: string, cx: number, cy: number) => {
    const tw = ctx.measureText(text).width + 6;
    const th = fs + 4;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.86)';
    ctx.fillRect(cx - tw / 2, cy - th / 2, tw, th);
    ctx.fillStyle = '#fde047';
    ctx.fillText(text, cx, cy + 0.5);
  };

  for (let v = 100; v <= 900; v += 100) {
    if (v % 200 === 0 || v === 100 || v === 900) {
      drawBadge(`X${v}`, Math.round((v / 1000) * w), Math.round(h * 0.94));
      drawBadge(`Y${v}`, Math.max(22, Math.round(w * 0.05)), Math.round((v / 1000) * h));
    }
  }

  ctx.restore();
  return canvas.toDataURL('image/jpeg', 0.92);
}

/**
 * Computes % of visibly changed pixels between two screenshots (takes ~12ms).
 * Used to verify whether a click/shortcut/close ACTUALLY had an effect on Windows!
 */
export async function computeScreenDiffPercent(
  beforeDataUrl: string | null,
  afterDataUrl: string | null
): Promise<{ changePercent: number; changed: boolean }> {
  if (!beforeDataUrl || !afterDataUrl) {
    return { changePercent: 0, changed: true };
  }
  try {
    const [imgA, imgB] = await Promise.all([
      loadImageElement(beforeDataUrl),
      loadImageElement(afterDataUrl),
    ]);
    const sampleW = 160;
    const sampleH = 90;
    const cA = document.createElement('canvas');
    const cB = document.createElement('canvas');
    cA.width = sampleW;
    cA.height = sampleH;
    cB.width = sampleW;
    cB.height = sampleH;
    const ctxA = cA.getContext('2d');
    const ctxB = cB.getContext('2d');
    if (!ctxA || !ctxB) return { changePercent: 0, changed: true };

    ctxA.drawImage(imgA, 0, 0, sampleW, sampleH);
    ctxB.drawImage(imgB, 0, 0, sampleW, sampleH);
    const dataA = ctxA.getImageData(0, 0, sampleW, sampleH).data;
    const dataB = ctxB.getImageData(0, 0, sampleW, sampleH).data;

    let diffPixels = 0;
    const totalPixels = sampleW * sampleH;
    for (let i = 0; i < dataA.length; i += 4) {
      const dist =
        Math.abs(dataA[i] - dataB[i]) +
        Math.abs(dataA[i + 1] - dataB[i + 1]) +
        Math.abs(dataA[i + 2] - dataB[i + 2]);
      if (dist > 38) diffPixels++;
    }
    const pct = Number(((diffPixels / totalPixels) * 100).toFixed(2));
    return { changePercent: pct, changed: pct >= 0.45 };
  } catch {
    return { changePercent: 0, changed: true };
  }
}

async function locateElementWithHdVision(
  hdDataUrl: string,
  targetDescription: string,
  hintX?: number,
  hintY?: number,
  avoidX?: number,
  avoidY?: number
): Promise<LocateTargetResult | null> {
  try {
    const griddedDataUrl = await renderCoordinateGridOnImage(hdDataUrl);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch(resolveApiUrl('/api/locate-target'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: griddedDataUrl,
          mimeType: 'image/jpeg',
          targetDescription,
          ...(typeof hintX === 'number' && Number.isFinite(hintX) ? { hintX } : {}),
          ...(typeof hintY === 'number' && Number.isFinite(hintY) ? { hintY } : {}),
          ...(typeof avoidX === 'number' && Number.isFinite(avoidX) ? { avoidX } : {}),
          ...(typeof avoidY === 'number' && Number.isFinite(avoidY) ? { avoidY } : {}),
        }),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as Partial<LocateTargetResult>;
      return {
        found: Boolean(data.found),
        x: Math.max(0, Math.min(1000, Math.round(Number(data.x ?? 0)))),
        y: Math.max(0, Math.min(1000, Math.round(Number(data.y ?? 0)))),
        confidence: Number(data.confidence ?? 0),
        matchedLabel: String(data.matchedLabel || targetDescription),
        reason: String(data.reason || ''),
      };
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export async function checkDesktopBridgeStatus(
  timeoutMs = 1200,
  shortcut?: string,
  longPoll?: { waitSeconds: number; lastPtt: boolean; lastEsc: boolean }
): Promise<DesktopBridgeStatus> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const params = new URLSearchParams();
    if (shortcut) params.set('shortcut', shortcut);
    if (longPoll) {
      params.set('wait', String(longPoll.waitSeconds));
      params.set('lastPtt', longPoll.lastPtt ? '1' : '0');
      params.set('lastEsc', longPoll.lastEsc ? '1' : '0');
    }
    const query = params.toString() ? `?${params.toString()}` : '';
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}/status${query}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!resp.ok) return { connected: false };
    const data = (await resp.json()) as Partial<DesktopBridgeStatus> & { ok?: boolean };
    if (!data.ok && !data.connected) return { connected: false };
    return {
      connected: true,
      standalone: Boolean(data.standalone),
      nativeCapture: Boolean(data.nativeCapture),
      screenWidth: data.screenWidth,
      screenHeight: data.screenHeight,
      pttHeld: Boolean(data.pttHeld),
      escPressed: Boolean(data.escPressed),
      pttShortcut: data.pttShortcut,
      version: data.version,
    };
  } catch {
    return { connected: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export interface DesktopScreenshotMeta {
  dataUrl: string;
  width?: number;
  height?: number;
  cursorX?: number;
  cursorY?: number;
}

export async function fetchDesktopScreenshotWithMeta(
  hd = false,
  timeoutMs = 2800,
  opts?: { maxSide?: number; quality?: number },
  abortSignal?: AbortSignal
): Promise<DesktopScreenshotMeta | null> {
  if (abortSignal?.aborted) return null;
  const linked = createLinkedAbort(timeoutMs, abortSignal);
  try {
    const params = new URLSearchParams();
    if (hd) params.set('hd', '1');
    if (opts?.maxSide) params.set('maxSide', String(opts.maxSide));
    if (opts?.quality) params.set('quality', String(opts.quality));
    const qs = params.toString();
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}/screenshot${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      signal: linked.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      ok?: boolean;
      dataUrl?: string;
      width?: number;
      height?: number;
      cursorX?: number;
      cursorY?: number;
    };
    if (!data.ok || !data.dataUrl) return null;
    return {
      dataUrl: data.dataUrl,
      width: typeof data.width === 'number' ? data.width : undefined,
      height: typeof data.height === 'number' ? data.height : undefined,
      cursorX: typeof data.cursorX === 'number' ? data.cursorX : undefined,
      cursorY: typeof data.cursorY === 'number' ? data.cursorY : undefined,
    };
  } catch {
    return null;
  } finally {
    linked.cleanup();
  }
}

export async function fetchDesktopScreenshot(
  hd = false,
  timeoutMs = 2800,
  opts?: { maxSide?: number; quality?: number },
  abortSignal?: AbortSignal
): Promise<string | null> {
  const meta = await fetchDesktopScreenshotWithMeta(hd, timeoutMs, opts, abortSignal);
  return meta?.dataUrl || null;
}

export async function syncDesktopSpeed(rdpSpeed: 'safe' | 'normal' | 'fast'): Promise<boolean> {
  try {
    const res = await postBridgeAction('/config/speed', { rdpSpeed });
    return res.ok;
  } catch {
    return false;
  }
}

export async function setDesktopBlueBorder(active: boolean, label?: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1500);
  try {
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}/overlay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active, label: label || '' }),
      signal: controller.signal,
    });
    return resp.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getBridgeJson(
  path: string,
  timeoutMs = 3000,
  abortSignal?: AbortSignal
): Promise<{ ok: boolean; status?: number; error?: string; [key: string]: unknown }> {
  if (abortSignal?.aborted) {
    return { ok: false, error: 'Operazione interrotta dall’utente.' };
  }
  const linked = createLinkedAbort(timeoutMs, abortSignal);
  try {
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}${path}`, {
      method: 'GET',
      cache: 'no-store',
      signal: linked.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      [key: string]: unknown;
    };
    if (!resp.ok) {
      return { ok: false, status: resp.status, error: data.error || `HTTP ${resp.status}` };
    }
    return { ok: data.ok !== false, status: resp.status, ...data };
  } catch {
    return { ok: false, error: abortSignal?.aborted ? 'Operazione interrotta dall’utente.' : 'Ponte Windows non raggiungibile.' };
  } finally {
    linked.cleanup();
  }
}

export async function postBridgeAction(
  path: string,
  payload: Record<string, unknown>,
  timeoutMs = 6000,
  abortSignal?: AbortSignal
): Promise<{ ok: boolean; status?: number; error?: string; [key: string]: unknown }> {
  if (abortSignal?.aborted) {
    return { ok: false, error: 'Operazione interrotta dall’utente.' };
  }
  const linked = createLinkedAbort(timeoutMs, abortSignal);
  try {
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: linked.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      [key: string]: unknown;
    };
    if (!resp.ok || data.ok === false) {
      return {
        ok: false,
        status: resp.status,
        ...data,
        error: data.error || 'Azione rifiutata dal Ponte Windows.',
      };
    }
    return { ok: true, status: resp.status, ...data };
  } catch {
    return {
      ok: false,
      error: abortSignal?.aborted
        ? 'Operazione interrotta dall’utente.'
        : 'App Windows Ponte e-Bridge non raggiungibile (127.0.0.1:47821). Avvia Ponte_eBridge.exe sul PC per muovere mouse e tastiera.',
    };
  } finally {
    linked.cleanup();
  }
}

/** Signals the local Windows bridge to immediately stop any running key sequence or typing loop. */
export async function abortDesktopBridgeActions(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 800);
  try {
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}/action/abort`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    });
    return resp.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function captureAndPublishAfterFrame(
  beforeDataUrl: string | null,
  callbacks?: DesktopToolCallbacks,
  waitMs = 190
): Promise<{ afterUrl: string | null; changePercent: number; changed: boolean }> {
  if (waitMs > 0) await sleep(waitMs);
  const afterUrl = await fetchDesktopScreenshot(false);
  if (afterUrl) {
    callbacks?.onAfterFrame?.(afterUrl);
  }
  const diff = await computeScreenDiffPercent(beforeDataUrl, afterUrl);
  return { afterUrl, ...diff };
}

function buildVerificationNote(changed: boolean, changePercent: number, actionSummary: string): string {
  if (changed) {
    return `VERIFICA VISIVA: riuscito (${changePercent}% schermo cambiato) dopo "${actionSummary}". Rispondi SUBITO a voce in 3-8 parole ("Fatto!", "Chiuso!", "Aperto!").`;
  }
  return `ATTENZIONE: lo schermo non è cambiato (${changePercent}%) dopo "${actionSummary}". Cambia strategia (es. usa list_open_windows o close_or_manage_window o una scorciatoia diversa) oppure spiega in 1 frase perché non è riuscito.`;
}

/** Field map of a window (foreground if title is empty), read from Win32/UIA text: no screenshot, no AI. */
export async function getWindowFields(title = ''): Promise<WindowFieldMap> {
  const q = title.trim() ? `?title=${encodeURIComponent(title.trim())}` : '';
  const res = await getBridgeJson(`/windows/fields${q}`, 4000);
  if (!Array.isArray(res.fields)) {
    return {
      ok: false,
      error: res.error || 'Lettura campi non disponibile: aggiorna l app Windows.',
      fields: [],
      texts: [],
      buttons: [],
    };
  }
  return res as unknown as WindowFieldMap;
}

/**
 * Field map for a Remote Desktop window: Windows sees only pixels there, so the window is cropped at
 * full resolution and read ONCE by vision. Coordinates come back in screen 0..1000 like the text path.
 */
export async function readRemoteWindowFieldsByVision(
  map: WindowFieldMap & { rect?: { left: number; top: number; width: number; height: number } | null },
  hint = '',
  retry = true
): Promise<WindowFieldMap> {
  const rect = map.rect || { left: 0, top: 0, width: 1000, height: 1000 };
  const crop = await postBridgeAction('/screen/crop-rect', rect, 5000);
  if (!crop.ok || typeof crop.dataUrl !== 'string' || !crop.bounds) {
    return { ...map, ok: false, error: crop.error || 'Ritaglio finestra non riuscito: aggiorna l app Windows.' };
  }
  const bounds = crop.bounds as { left: number; top: number; width: number; height: number };
  try {
    const resp = await fetch(resolveApiUrl('/api/read-form-fields'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: crop.dataUrl, mimeType: 'image/jpeg', hint }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      header?: string;
      fields?: Array<{ label?: string; value?: string; x?: number; y?: number }>;
    };
    if (!resp.ok || !data.ok || !Array.isArray(data.fields)) {
      return { ...map, ok: false, error: data.error || `Lettura modulo HTTP ${resp.status}` };
    }
    // The read takes seconds: if the form moved meanwhile (popup, banner, scroll) its coordinates are stale.
    if (retry) {
      const now = await postBridgeAction('/screen/crop-rect', rect, 5000);
      if (now.ok && typeof now.dataUrl === 'string' && (await computeScreenDiffPercent(crop.dataUrl, now.dataUrl)).changed) {
        return readRemoteWindowFieldsByVision(map, hint, false);
      }
    }
    const clampN = (n: number) => Math.max(0, Math.min(1000, Math.round(n)));
    const fields: WindowField[] = data.fields
      .filter((f) => typeof f.x === 'number' && typeof f.y === 'number')
      .slice(0, 120)
      .map((f, i) => ({
        id: `v${i + 1}`,
        label: String(f.label || '').slice(0, 80),
        value: String(f.value ?? '').slice(0, 200),
        type: 'vision',
        x: clampN(bounds.left + (Number(f.x) / 1000) * bounds.width),
        y: clampN(bounds.top + (Number(f.y) / 1000) * bounds.height),
        w: 0,
        h: 0,
        enabled: true,
      }));
    return {
      ...map,
      ok: true,
      source: 'vision',
      fields,
      texts: data.header ? [{ text: String(data.header), x: bounds.left, y: bounds.top }] : [],
      buttons: [],
    };
  } catch (err: unknown) {
    return { ...map, ok: false, error: err instanceof Error ? err.message : 'Errore lettura modulo.' };
  }
}

const liveFormIo: FormIo = { getBridgeJson, postBridgeAction, readVision: readRemoteWindowFieldsByVision, sleep };

/** Text map when Windows can read the window, vision map (one AI call) when it is Remote Desktop. */
export async function getWindowFieldsAnyKind(title = '', hint = ''): Promise<WindowFieldMap> {
  const map = await getWindowFields(title);
  // Remote Desktop is read from pixels: bring it to the front first, or we would read what covers it.
  if (map.ok && map.remote) return readFormInFront(liveFormIo, title || 'remote desktop', hint);
  return map;
}

/** Re-reads the field under a point (0..1000). value is null when nothing readable is there (RDP, image). */
export async function readValueAt(x: number, y: number): Promise<{ value: string | null; source?: string }> {
  const res = await postBridgeAction('/windows/read-value', { x, y }, 1500);
  if (!res.ok || typeof res.value !== 'string') return { value: null };
  if (res.source === 'uia' && res.hasValue === false) return { value: null };
  return { value: res.value, source: String(res.source || '') };
}

/**
 * Fast grounding for the live tools: if Windows itself lists a control whose text IS the
 * description, click its exact center and skip the 1-3 s vision call. Unique strict match only.
 */
async function findWindowsTarget(desc: string, wantField: boolean): Promise<{ x: number; y: number; label: string } | null> {
  if (!desc.trim()) return null;
  if (wantField) {
    const map = await getWindowFields('');
    if (!map.ok || map.remote) return null;
    const hit = findFieldByLabel(map.fields.filter((f) => f.enabled), desc, true).field;
    return hit ? { x: hit.x, y: hit.y, label: hit.label } : null;
  }
  const res = await getBridgeJson('/windows/controls', 1200);
  const controls = Array.isArray(res.controls) ? (res.controls as Array<{ text?: string; x: number; y: number; enabled?: boolean }>) : [];
  const asFields: WindowField[] = controls
    .filter((c) => c.enabled !== false && c.text)
    .map((c, i) => ({ id: `c${i}`, label: String(c.text), value: '', x: c.x, y: c.y, w: 0, h: 0, enabled: true }));
  const hit = findFieldByLabel(asFields, desc, true).field;
  return hit ? { x: hit.x, y: hit.y, label: hit.label } : null;
}

// Last field map per window query, so the model can address a field by the id it just read.
const lastFieldMaps = new Map<string, WindowFieldMap & { readAt?: number }>();

export async function executeDesktopToolCall(
  call: LiveToolCallPayload,
  callbacks?: DesktopToolCallbacks
): Promise<{ ok: boolean; label: string; response: Record<string, unknown> }> {
  const name = call.name || '';
  const args = call.args || {};
  const speedMode = callbacks?.speedMode || 'normal';

  const sig = callbacks?.abortSignal;
  if (callbacks?.shouldStop?.() || sig?.aborted) {
    return {
      ok: false,
      label: 'Azione interrotta dall’utente',
      response: { success: false, error: 'Operazione interrotta dall’utente.' },
    };
  }

  // -1. FULL HD SCREEN READER (1920px crisp OCR for Excel, Remote Desktop, e-Bridge, small tables)
  if (name === 'read_screen_hd') {
    const question = String(
      args.question || 'Leggi tutti i dati, tabelle e valori visibili sullo schermo con precisione esatta.'
    ).trim();
    const hdImg = await fetchDesktopScreenshot(true, 4500, { maxSide: 1920, quality: 90 }, sig);
    if (!hdImg) {
      return {
        ok: false,
        label: sig?.aborted ? 'Lettura interrotta' : 'Impossibile catturare schermo HD',
        response: { success: false, error: sig?.aborted ? 'Operazione interrotta.' : 'Cattura schermo HD non riuscita.' },
      };
    }
    callbacks?.onAfterFrame?.(hdImg);
    try {
      const resp = await fetch(resolveApiUrl('/api/read-screen-hd'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: hdImg,
          mimeType: 'image/jpeg',
          question,
          rdpSpeed: speedMode,
        }),
        signal: sig,
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; answer?: string; error?: string };
      if (!resp.ok || !data.ok || !data.answer) {
        return {
          ok: false,
          label: `Lettura HD fallita: ${data.error || resp.status}`,
          response: { success: false, error: data.error || 'Errore lettura schermo HD.' },
        };
      }
      return {
        ok: true,
        label: `Lettura Full HD completata (${question.slice(0, 42)})`,
        response: {
          success: true,
          hdReading: data.answer,
          note: 'Questi sono i dati letti in Full HD 1920px direttamente dallo schermo. Ora rispondi subito all utente oppure chiama run_autonomous_task per applicare le modifiche!',
        },
      };
    } catch (err: unknown) {
      return {
        ok: false,
        label: 'Errore rete lettura HD',
        response: { success: false, error: err instanceof Error ? err.message : 'Errore lettura HD.' },
      };
    }
  }

  // FAST PATH (like UFO2 "API first, GUI fallback"): read a form as text, no screenshot, no AI.
  if (name === 'read_window_fields') {
    const windowTitle = String(args.windowTitle || '').trim();
    const map = await getWindowFieldsAnyKind(windowTitle);
    if (!map.ok) {
      return { ok: false, label: `Lettura campi fallita: ${map.error || ''}`, response: { success: false, error: map.error } };
    }
    lastFieldMaps.set(windowTitle.toLowerCase(), { ...map, readAt: Date.now() });
    const isVision = map.source === 'vision';
    return {
      ok: true,
      label: `Letti ${map.fields.length} campi da "${(map.title || '').slice(0, 40)}"${isVision ? ' (Remote Desktop, visione)' : ''}`,
      response: {
        success: true,
        remote: Boolean(map.remote),
        fieldMap: formatFieldMapForModel(map),
        note: isVision
          ? 'Remote Desktop: valori letti dall immagine ad alta risoluzione in una sola chiamata. Correggi con set_field_value (fieldId), poi rileggi UNA volta alla fine per verificare.'
          : 'Valori ESATTI presi da Windows, non da OCR. Per correggere un campo usa set_field_value (label o fieldId), è istantaneo e verificato.',
      },
    };
  }

  if (name === 'compare_invoice') {
    const res = await compareInvoice(liveFormIo, {
      target: String(args.windowTitle || 'e-Bridge').trim(),
      filePath: String(args.filePath || 'ultimo'),
      numero: args.numero ? String(args.numero) : undefined,
      direction: args.invoiceDirection === 'passiva' || args.invoiceDirection === 'attiva' ? args.invoiceDirection : undefined,
      fix: args.fix === true,
      speed: speedMode,
    });
    return {
      ok: res.ok,
      label: res.detail,
      response: { success: Boolean(res.map), tuttoOk: res.ok, report: res.text, note: 'Di le differenze in breve. Per salvare serve la conferma dell utente.' },
    };
  }

  if (name === 'set_field_value') {
    const windowTitle = String(args.windowTitle || '').trim();
    const value = String(args.value ?? '');
    const fieldId = String(args.fieldId || '').trim().toLowerCase();
    const wantedLabel = String(args.label || '').trim();
    if (windowTitle) {
      const front = await postBridgeAction('/windows/manage', { action: 'focus', target: windowTitle }, 2500);
      if (front.verifiedForeground === false) {
        const error = `"${windowTitle}" non è andata in primo piano: niente scritto.`;
        return { ok: false, label: error, response: { success: false, error } };
      }
      await sleep(speedMode === 'safe' ? 220 : 120);
    }
    // Text windows: always re-read (cheap, fresh positions). Remote Desktop: reuse the vision map read
    // just before (a new read costs an AI call per field); only read again if there is none.
    const cached = lastFieldMaps.get(windowTitle.toLowerCase());
    let map = await getWindowFields(windowTitle);
    if (map.ok && map.remote) {
      map =
        cached && cached.source === 'vision' && Date.now() - (cached.readAt || 0) < 120000
          ? cached
          : await readRemoteWindowFieldsByVision(map);
      if (map.ok && map !== cached) lastFieldMaps.set(windowTitle.toLowerCase(), { ...map, readAt: Date.now() });
    }
    if (!map.ok) {
      return { ok: false, label: 'Campi non leggibili', response: { success: false, error: map.error } };
    }
    let field: WindowField | undefined;
    let lookupError = '';
    let candidates: string[] | undefined;
    if (fieldId) {
      const prev = cached;
      const old = prev?.fields.find((f) => f.id.toLowerCase() === fieldId);
      // Same id AND same spot (±8) in the fresh read, so a reordered form never gets the wrong field.
      field = map.fields.find(
        (f) => f.id.toLowerCase() === fieldId && (!old || (Math.abs(f.x - old.x) <= 8 && Math.abs(f.y - old.y) <= 8))
      );
      if (!field) lookupError = `Il campo ${fieldId} non è più nella finestra: rileggi con read_window_fields.`;
    } else {
      // Strict: a loose match would write a real value in the wrong box.
      const found = findFieldByLabel(map.fields, wantedLabel, true);
      field = found.field;
      lookupError = found.error || '';
      candidates = found.candidates;
    }
    if (!field) {
      return { ok: false, label: lookupError, response: { success: false, error: lookupError, candidates } };
    }
    if (!field.enabled) {
      return { ok: false, label: `Campo "${field.label}" disattivato`, response: { success: false, error: 'Campo disattivato.' } };
    }
    callbacks?.onTargetLocated?.({ x: field.x, y: field.y, label: field.label || field.id, ok: true });
    const clickRes = await postBridgeAction('/action/click', { x: field.x, y: field.y, speed: speedMode });
    if (!clickRes.ok) {
      return { ok: false, label: `Errore click: ${clickRes.error}`, response: { success: false, error: clickRes.error } };
    }
    await sleep(speedMode === 'safe' ? 120 : 50);
    const typeRes = await postBridgeAction('/action/type', {
      text: value,
      replaceExisting: true,
      pressTabAfter: Boolean(args.pressTabAfter),
      pressEnter: false,
      speed: speedMode,
      excelSafe: true,
    });
    if (!typeRes.ok) {
      return { ok: false, label: `Errore scrittura: ${typeRes.error}`, response: { success: false, error: typeRes.error } };
    }
    await sleep(60);
    const after = await readValueAt(field.x, field.y);
    const verified = after.value === null ? null : valuesMatch(value, after.value);
    // Vision map is reused for the next fields: keep it in step with what was just typed.
    if (map.source === 'vision' && verified !== false) field.value = value;
    return {
      ok: verified !== false,
      label:
        verified === false
          ? `"${field.label}" contiene "${after.value}" invece di "${value}"`
          : `"${field.label}" = "${value}"${verified ? ' ✓' : ''}`,
      response: {
        success: verified !== false,
        field: field.label || field.id,
        before: field.value,
        after: after.value,
        verified,
        note:
          verified === false
            ? 'Il campo NON ha il valore voluto (forse formato diverso o campo protetto): dillo all utente o riprova.'
            : 'Fatto. Rispondi in 3-6 parole e passa al campo successivo.',
      },
    };
  }

  // 0. INSTANT NATIVE WINDOWS INVENTORY (visible + minimized windows in ~10ms!)
  if (name === 'list_open_windows') {
    const res = await getBridgeJson('/windows', 2000);
    if (!res.ok) {
      return {
        ok: false,
        label: 'Impossibile leggere elenco finestre (aggiorna App Windows)',
        response: {
          success: false,
          error: res.error || 'Endpoint /windows non disponibile su questa versione .exe.',
        },
      };
    }
    const rawWins = Array.isArray(res.windows)
      ? (res.windows as Array<{
          title?: string;
          className?: string;
          processName?: string;
          minimized?: boolean;
          isForeground?: boolean;
          isSelf?: boolean;
        }>)
      : [];
    const others = rawWins.filter((w) => !w.isSelf);
    const explorerWins = others.filter(
      (w) => w.className === 'CabinetWClass' || w.className === 'ExploreWClass'
    );
    const visibleCount = others.filter((w) => !w.minimized).length;
    const minimizedCount = others.filter((w) => w.minimized).length;
    const compactList = others.slice(0, 25).map((w) => ({
      title: w.title || '',
      app:
        w.className === 'CabinetWClass' || w.className === 'ExploreWClass'
          ? 'Esplora file'
          : w.processName || w.className || '',
      state: w.minimized ? 'ridotta_a_icona' : w.isForeground ? 'primo_piano' : 'visibile',
    }));

    return {
      ok: true,
      label: `Finestre Windows: ${others.length} (${visibleCount} visibili, ${minimizedCount} ridotte a icona)`,
      response: {
        success: true,
        totalOpenWindows: others.length,
        visibleCount,
        minimizedCount,
        fileExplorerCount: explorerWins.length,
        fileExplorerMinimized: explorerWins.filter((w) => w.minimized).length,
        windows: compactList,
        note: 'Queste sono TUTTE le finestre reali aperte su Windows (esclusa Ponte e-Bridge, che è protetta). Puoi chiuderle anche se ridotte a icona usando close_or_manage_window con closeAll: true e includeMinimized: true.',
      },
    };
  }

  // 1. ULTRA-FAST NATIVE WIN32 WINDOW MANAGER (handles visible + minimized + batch close + self-protection!)
  if (name === 'close_or_manage_window') {
    const action = String(args.action || 'close').toLowerCase().trim();
    const winDesc = String(args.windowDescription || '').trim();
    const closeAll = Boolean(args.closeAll);
    const includeMinimized = args.includeMinimized !== false;
    const isSpecificWindow =
      winDesc.length > 0 && !/^(attiva|corrente|in primo piano|questa finestra|finestra attiva)$/i.test(winDesc);

    if (action === 'show_desktop') {
      const beforeImg = await fetchDesktopScreenshot(false);
      const res = await postBridgeAction('/action/keys', { keys: ['win', 'd'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 200);
      return {
        ok: res.ok,
        label: res.ok ? `Mostra Desktop (Win+D · Δ${post.changePercent}%)` : `Errore Win+D: ${res.error}`,
        response: {
          success: res.ok,
          screenChanged: post.changed,
          changePercent: post.changePercent,
          verificationNote: buildVerificationNote(post.changed, post.changePercent, 'Mostra Desktop'),
        },
      };
    }

    if (action === 'switch_window') {
      const beforeImg = await fetchDesktopScreenshot(false);
      const res = await postBridgeAction('/action/keys', { keys: ['alt', 'tab'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 180);
      return {
        ok: res.ok,
        label: res.ok ? `Cambio finestra (Alt+Tab · Δ${post.changePercent}%)` : `Errore Alt+Tab: ${res.error}`,
        response: {
          success: res.ok,
          screenChanged: post.changed,
          changePercent: post.changePercent,
          verificationNote: buildVerificationNote(post.changed, post.changePercent, 'Cambio finestra Alt+Tab'),
        },
      };
    }

    if (action === 'close_tab') {
      const beforeImg = await fetchDesktopScreenshot(false);
      if (isSpecificWindow) {
        // Focus the browser window natively in 5ms instead of slow HD clicking!
        await postBridgeAction('/windows/manage', {
          action: 'focus',
          target: winDesc,
          includeMinimized: true,
        });
        await sleep(90);
      }
      const res = await postBridgeAction('/action/keys', { keys: ['ctrl', 'w'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 190);
      return {
        ok: res.ok,
        label: res.ok
          ? `Chiusa scheda (${winDesc || 'browser'} · Δ${post.changePercent}%)`
          : `Errore Ctrl+W: ${res.error}`,
        response: {
          success: res.ok,
          screenChanged: post.changed,
          changePercent: post.changePercent,
          verificationNote: buildVerificationNote(post.changed, post.changePercent, 'Chiusura scheda Ctrl+W'),
        },
      };
    }

    // FAST PATH: Native Win32 window control (close / minimize / maximize / focus) in ~20ms!
    // Handles BOTH visible AND minimized windows, supports closing ALL matching windows at once,
    // and NEVER closes Ponte e-Bridge itself!
    if (['close', 'minimize', 'maximize', 'focus', 'restore', 'snap_left', 'snap_right'].includes(action)) {
      const nativeRes = await postBridgeAction('/windows/manage', {
        action,
        target: winDesc,
        closeAll,
        includeMinimized,
      });

      if (nativeRes.ok) {
        const afterUrl = await fetchDesktopScreenshot(false);
        if (afterUrl) callbacks?.onAfterFrame?.(afterUrl);

        if (action === 'close') {
          const closedCount = Number(nativeRes.closedCount ?? nativeRes.actedCount ?? 1);
          const minClosed = Number(nativeRes.minimizedClosed ?? 0);
          const remaining = Number(nativeRes.remainingMatchingCount ?? 0);
          const stillOpenTitles = Array.isArray(nativeRes.stillOpenTitles)
            ? (nativeRes.stillOpenTitles as string[])
            : [];
          const labelDetail =
            minClosed > 0
              ? `Chiuse ${closedCount} finestre "${winDesc || 'attiva'}" (incluse ${minClosed} ridotte a icona)`
              : `Chiuse ${closedCount} finestre "${winDesc || 'attiva'}" (Win32 istantaneo)`;
          return {
            ok: true,
            label: labelDetail,
            response: {
              success: true,
              methodUsed: 'Native Win32 WM_CLOSE (istantaneo)',
              closedCount,
              minimizedClosed: minClosed,
              remainingMatchingCount: remaining,
              stillOpenTitles,
              verificationNote:
                stillOpenTitles.length > 0
                  ? `Chiuse ${closedCount} finestre, ma restano aperte: ${stillOpenTitles.join(', ')} (forse chiedono conferma salvataggio). Avvisa l'utente!`
                  : remaining > 0
                  ? `Chiusa 1 finestra, ne restano ancora ${remaining} dello stesso programma (se l'utente voleva chiuderle tutte richiama close_or_manage_window con closeAll: true).`
                  : `FATTO! Chiuse tutte le ${closedCount} finestre richieste${minClosed > 0 ? ` (comprese ${minClosed} ridotte a icona)` : ''}. Rispondi subito a voce in 4-8 parole!`,
            },
          };
        }

        const actedCount = Number(nativeRes.actedCount ?? 1);
        const titles = Array.isArray(nativeRes.titles) ? (nativeRes.titles as string[]) : [];
        const verb =
          action === 'minimize'
            ? 'Ridotta a icona'
            : action === 'maximize'
            ? 'Ingrandita'
            : action === 'snap_left'
            ? 'Affiancata a sinistra'
            : action === 'snap_right'
            ? 'Affiancata a destra'
            : action === 'restore'
            ? 'Ripristinata'
            : 'Portata in primo piano';
        return {
          ok: true,
          label: `${verb} "${titles[0] || winDesc || 'finestra'}"${actedCount > 1 ? ` (×${actedCount})` : ''} (Win32)`,
          response: {
            success: true,
            methodUsed: `Native Win32 ${action}`,
            actedCount,
            titles,
            verificationNote: `FATTO (${verb}: ${titles.join(', ')}). Rispondi subito a voce in 3-7 parole!`,
          },
        };
      }

      // If Win32 endpoint worked (not 404) and found 0 matching host windows AND NO Remote Desktop is open,
      // don't waste 5 seconds clicking random pixels — tell the AI the exact list of real open windows immediately!
      const isLegacy404 = nativeRes.status === 404;
      const rdpOpen = Boolean(nativeRes.rdpOpen);
      if (!isLegacy404 && !rdpOpen) {
        const openWins = Array.isArray(nativeRes.openWindows) ? (nativeRes.openWindows as string[]) : [];
        return {
          ok: false,
          label: `Nessuna finestra trovata per "${winDesc || 'attiva'}"`,
          response: {
            success: false,
            matchedCount: 0,
            openWindows: openWins,
            verificationNote:
              openWins.length > 0
                ? `Non esiste nessuna finestra aperta chiamata "${winDesc}". Le finestre realmente aperte su Windows sono: ${openWins.join(' | ')}. Scegli quella giusta dalla lista oppure di' subito all'utente che non ce ne sono più aperte!`
                : `Non ci sono altre finestre aperte su Windows oltre a Ponte e-Bridge! Di' subito all'utente che sono già tutte chiuse.`,
          },
        };
      }
    }

    // VISUAL FALLBACK (only used for windows INSIDE Remote Desktop / mstsc.exe or older .exe pre-v2.5.7)
    const beforeHd = await fetchDesktopScreenshot(true);
    if (action === 'minimize' && beforeHd) {
      const minTarget = isSpecificWindow
        ? `pulsante Riduci a icona (—) in alto a destra della finestra "${winDesc}"`
        : `pulsante Riduci a icona (—) in alto a destra della finestra attiva`;
      const minLoc = await locateElementWithHdVision(beforeHd, minTarget);
      if (minLoc?.found && minLoc.confidence >= 0.55) {
        callbacks?.onTargetLocated?.({ x: minLoc.x, y: minLoc.y, label: minLoc.matchedLabel, ok: true });
        const clickRes = await postBridgeAction('/action/click', { x: minLoc.x, y: minLoc.y });
        const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 220);
        return {
          ok: clickRes.ok && post.changed,
          label: `Ridotta a icona "${winDesc || 'finestra'}" (RDP HD · Δ${post.changePercent}%)`,
          response: {
            success: clickRes.ok && post.changed,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, 'Riduzione a icona'),
          },
        };
      }
    }

    if (action === 'maximize' && beforeHd) {
      const maxLoc = await locateElementWithHdVision(
        beforeHd,
        `pulsante quadrato Ingrandisci (□) in alto a destra della finestra "${winDesc || 'attiva'}"`
      );
      if (maxLoc?.found && maxLoc.confidence >= 0.6) {
        callbacks?.onTargetLocated?.({ x: maxLoc.x, y: maxLoc.y, label: maxLoc.matchedLabel, ok: true });
        const cRes = await postBridgeAction('/action/click', { x: maxLoc.x, y: maxLoc.y });
        const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 220);
        return {
          ok: cRes.ok && post.changed,
          label: `Ingrandita "${winDesc || 'finestra'}" (RDP HD · Δ${post.changePercent}%)`,
          response: {
            success: cRes.ok && post.changed,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, `Ingrandimento ${winDesc}`),
          },
        };
      }
    }

    // Visual close fallback (for windows inside Remote Desktop): click exact X button (never blindly Alt+F4!)
    if (beforeHd) {
      const xLoc = await locateElementWithHdVision(
        beforeHd,
        `pulsante Chiudi con la X (✕) nell'angolo in alto a destra della finestra "${winDesc || 'interna'}" (NON cliccare la X di Ponte e-Bridge!)`
      );
      if (xLoc?.found && xLoc.confidence >= 0.58) {
        callbacks?.onTargetLocated?.({ x: xLoc.x, y: xLoc.y, label: xLoc.matchedLabel, ok: true });
        await postBridgeAction('/action/click', { x: xLoc.x, y: xLoc.y });
        const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 240);
        return {
          ok: post.changed,
          label: post.changed
            ? `Chiusa "${winDesc || 'finestra'}" (HD Click X · Δ${post.changePercent}%)`
            : `Click X su "${winDesc}" senza effetto (Δ${post.changePercent}%)`,
          response: {
            success: post.changed,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, `Chiusura ${winDesc}`),
          },
        };
      }
    }

    return {
      ok: false,
      label: `Finestra "${winDesc || 'richiesta'}" non trovata`,
      response: {
        success: false,
        screenChanged: false,
        verificationNote: `Non trovo la finestra "${winDesc}". Usa list_open_windows per vedere cosa è davvero aperto.`,
      },
    };
  }

  if (name === 'open_windows_app') {
    const names = Array.isArray(args.appNames) ? args.appNames.filter((value): value is string => typeof value === 'string') : String(args.appName || '');
    const result = await openDesktopApps(
      names,
      {
        postBridgeAction: (p, payload, timeoutMs) => postBridgeAction(p, payload, timeoutMs, sig),
        getBridgeJson: (p, timeoutMs) => getBridgeJson(p, timeoutMs, sig),
        sleep: (ms) => sleep(ms, sig),
      },
      () => Boolean(callbacks?.shouldStop?.() || sig?.aborted),
      callbacks?.onAppStep
    );
    if (!callbacks?.shouldStop?.() && !sig?.aborted) {
      const after = await fetchDesktopScreenshot(false, 2800, undefined, sig);
      if (after) callbacks?.onAfterFrame?.(after);
    }
    return {
      ok: result.ok,
      label: result.detail,
      response: { success: result.ok, apps: result.outcomes, verificationNote: result.detail },
    };
  }

  // 3. CLICK + TYPE IN ONE ATOMIC HD-GROUNDED ACTION
  if (name === 'click_and_type') {
    const desc = String(args.targetDescription || 'campo di testo').trim();
    const text = String(args.text ?? '');
    const replaceExisting = args.replaceExisting !== false;
    const pressEnter = Boolean(args.pressEnter);
    const pressTabAfter = Boolean(args.pressTabAfter);
    const hintX = typeof args.x === 'number' ? args.x : undefined;
    const hintY = typeof args.y === 'number' ? args.y : undefined;

    const [beforeHd, winTarget] = await Promise.all([
      fetchDesktopScreenshot(true),
      args.targetDescription ? findWindowsTarget(desc, true) : Promise.resolve(null),
    ]);
    let targetX = winTarget?.x ?? hintX ?? 0;
    let targetY = winTarget?.y ?? hintY ?? 0;
    let matchedLabel = winTarget?.label ?? desc;

    if (beforeHd && !winTarget) {
      const loc = await locateElementWithHdVision(beforeHd, desc, hintX, hintY);
      if (loc) {
        if (!loc.found) {
          return {
            ok: false,
            label: `Campo non trovato: "${desc}"`,
            response: {
              success: false,
              found: false,
              screenChanged: false,
              reason: loc.reason || `Non trovo "${desc}" sullo schermo.`,
              verificationNote: `Campo "${desc}" NON visibile sullo schermo: dillo chiaramente all'utente o chiedi dove si trova.`,
            },
          };
        }
        targetX = loc.x;
        targetY = loc.y;
        matchedLabel = loc.matchedLabel || desc;
      }
    }

    callbacks?.onTargetLocated?.({ x: targetX, y: targetY, label: matchedLabel, ok: true });
    const clickRes = await postBridgeAction('/action/click', { x: targetX, y: targetY, speed: speedMode });
    if (!clickRes.ok) {
      return {
        ok: false,
        label: `Errore click su "${desc}": ${clickRes.error}`,
        response: { success: false, error: clickRes.error },
      };
    }
    await sleep(speedMode === 'safe' ? 160 : speedMode === 'fast' ? 60 : 95);
    const typeRes = await postBridgeAction('/action/type', {
      text,
      replaceExisting,
      pressTabAfter: pressEnter ? false : pressTabAfter,
      pressEnter,
      speed: speedMode,
      excelSafe: true,
    });
    const post = await captureAndPublishAfterFrame(beforeHd, callbacks, speedMode === 'safe' ? 280 : 190);
    const preview = text.length > 30 ? `${text.slice(0, 30)}…` : text;
    return {
      ok: typeRes.ok,
      label: typeRes.ok
        ? `Scritto "${preview}" in "${matchedLabel}" (${targetX},${targetY} · Δ${post.changePercent}%)`
        : `Errore scrittura: ${typeRes.error}`,
      response: {
        success: typeRes.ok,
        groundedX: targetX,
        groundedY: targetY,
        matchedElement: matchedLabel,
        screenChanged: post.changed,
        changePercent: post.changePercent,
        verificationNote: buildVerificationNote(post.changed, post.changePercent, `Scrittura in ${matchedLabel}`),
      },
    };
  }

  // 4. HD COORDINATE-GRID GROUNDED CLICK + AUTOMATIC SELF-VERIFYING RETRY
  if (name === 'click_on_screen') {
    const hintX = typeof args.x === 'number' && Number.isFinite(args.x) ? Number(args.x) : undefined;
    const hintY = typeof args.y === 'number' && Number.isFinite(args.y) ? Number(args.y) : undefined;
    const doubleClick = Boolean(args.doubleClick);
    const rightClick = Boolean(args.rightClick);
    const desc = String(
      args.targetDescription ||
        (hintX !== undefined && hintY !== undefined
          ? `elemento a (${Math.round(hintX)}, ${Math.round(hintY)})`
          : 'pulsante richiesto')
    ).trim();

    const [beforeHd, winTarget] = await Promise.all([
      fetchDesktopScreenshot(true),
      args.targetDescription ? findWindowsTarget(desc, false) : Promise.resolve(null),
    ]);
    let targetX = winTarget?.x ?? hintX ?? 500;
    let targetY = winTarget?.y ?? hintY ?? 500;
    let matchedLabel = winTarget?.label ?? desc;
    let confidence = winTarget ? 0.99 : 0.5;
    let grounded = Boolean(winTarget);

    if (beforeHd && desc && !winTarget) {
      const loc = await locateElementWithHdVision(beforeHd, desc, hintX, hintY);
      if (loc) {
        if (!loc.found) {
          return {
            ok: false,
            label: `Non trovato sullo schermo: "${desc}"`,
            response: {
              success: false,
              found: false,
              screenChanged: false,
              reason: loc.reason || `Elemento "${desc}" non visibile sullo schermo.`,
              verificationNote: `NON HO CLICCATO perché "${desc}" non è visibile sullo schermo (${loc.reason}). Avvisa sinceramente l'utente oppure chiedi chiarimenti.`,
            },
          };
        }
        targetX = loc.x;
        targetY = loc.y;
        matchedLabel = loc.matchedLabel || desc;
        confidence = loc.confidence;
        grounded = true;
      }
    }

    callbacks?.onTargetLocated?.({ x: targetX, y: targetY, label: matchedLabel, ok: true });
    let res = await postBridgeAction('/action/click', {
      x: targetX,
      y: targetY,
      doubleClick,
      rightClick,
      speed: speedMode,
      targetDescription: matchedLabel,
    });
    let attempts = 1;
    let post = await captureAndPublishAfterFrame(beforeHd, callbacks, speedMode === 'safe' ? 280 : 200);

    // Self-verifying automatic retry if click produced zero visual change!
    if (res.ok && !post.changed && grounded) {
      const retryHd = await fetchDesktopScreenshot(true);
      if (retryHd) {
        const retryLoc = await locateElementWithHdVision(
          retryHd,
          desc,
          undefined,
          undefined,
          targetX,
          targetY
        );
        if (
          retryLoc?.found &&
          (Math.abs(retryLoc.x - targetX) >= 4 || Math.abs(retryLoc.y - targetY) >= 4)
        ) {
          attempts = 2;
          targetX = retryLoc.x;
          targetY = retryLoc.y;
          matchedLabel = retryLoc.matchedLabel || matchedLabel;
          callbacks?.onTargetLocated?.({ x: targetX, y: targetY, label: `${matchedLabel} (retry)`, ok: true });
          res = await postBridgeAction('/action/click', {
            x: targetX,
            y: targetY,
            doubleClick,
            rightClick,
            speed: speedMode,
            targetDescription: matchedLabel,
          });
          post = await captureAndPublishAfterFrame(beforeHd, callbacks, speedMode === 'safe' ? 280 : 200);
        }
      }
    }

    const clickType = rightClick ? 'Click destro' : doubleClick ? 'Doppio click' : 'Click HD';
    return {
      ok: res.ok,
      label: res.ok
        ? `${clickType} su "${matchedLabel}" (${targetX},${targetY} · Δ${post.changePercent}%)`
        : `Errore click su "${desc}": ${res.error}`,
      response: res.ok
        ? {
            success: true,
            grounded,
            groundedX: targetX,
            groundedY: targetY,
            confidence,
            attempts,
            matchedElement: matchedLabel,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, `${clickType} su ${matchedLabel}`),
          }
        : { success: false, error: res.error },
    };
  }

  // 5. KEYBOARD SHORTCUT WITH POST-ACTION VERIFICATION
  if (name === 'press_keyboard_shortcut') {
    const keys = Array.isArray(args.keys) ? args.keys.map((k) => String(k)) : [];
    const repeat = Math.max(1, Math.min(15, Number(args.repeat ?? 1)));
    const desc = String(args.targetDescription || keys.join('+'));
    const beforeImg = await fetchDesktopScreenshot(false);
    const res = await postBridgeAction('/action/keys', {
      keys,
      repeat,
      speed: speedMode,
      targetDescription: desc,
    });
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, speedMode === 'safe' ? 240 : 170);
    const keyCombo = keys.join('+').toUpperCase();
    return {
      ok: res.ok,
      label: res.ok
        ? `Tastiera ${keyCombo}${repeat > 1 ? ` ×${repeat}` : ''} (${desc} · Δ${post.changePercent}%)`
        : `Errore tasti ${keyCombo}: ${res.error}`,
      response: res.ok
        ? {
            success: true,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, `Tasti ${keyCombo}`),
          }
        : {
            success: false,
            blockedSelfClose: Boolean(res.blockedSelfClose),
            error: res.error,
          },
    };
  }

  // 6. TYPE TEXT IN ACTIVE FIELD WITH OPTIONAL ENTER / TAB + VERIFICATION
  if (name === 'type_text_in_field') {
    const text = String(args.text ?? '');
    const replaceExisting = args.replaceExisting !== false;
    const pressTabAfter = Boolean(args.pressTabAfter);
    const pressEnter = Boolean(args.pressEnter);
    const beforeImg = await fetchDesktopScreenshot(false);
    const res = await postBridgeAction('/action/type', {
      text,
      replaceExisting,
      pressTabAfter: pressEnter ? false : pressTabAfter,
      pressEnter,
      speed: speedMode,
      excelSafe: true,
    });
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, speedMode === 'safe' ? 240 : 170);
    const preview = text.length > 36 ? `${text.slice(0, 36)}…` : text;
    return {
      ok: res.ok,
      label: res.ok
        ? `Scritto "${preview}"${pressEnter ? ' + Invio' : pressTabAfter ? ' + Tab' : ''} (Δ${post.changePercent}%)`
        : `Errore scrittura: ${res.error}`,
      response: res.ok
        ? {
            success: true,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, `Inserimento testo "${preview}"`),
          }
        : { success: false, error: res.error },
    };
  }

  // 7. PANE-TARGETED SCROLL SCREEN WITH VERIFICATION
  if (name === 'scroll_screen') {
    const direction = String(args.direction || 'down').toLowerCase() === 'up' ? 'up' : 'down';
    const amount = Math.max(1, Math.min(12, Number(args.amount ?? 5)));
    const x = typeof args.x === 'number' && Number.isFinite(args.x) ? Number(args.x) : undefined;
    const y = typeof args.y === 'number' && Number.isFinite(args.y) ? Number(args.y) : undefined;
    const desc = String(args.targetDescription || 'schermo');
    const beforeImg = await fetchDesktopScreenshot(false);
    const res = await postBridgeAction('/action/scroll', {
      direction,
      amount,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      targetDescription: desc,
    });
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 180);
    return {
      ok: res.ok,
      label: res.ok
        ? `Scorrimento ${direction === 'up' ? 'su' : 'giù'} (${desc} · Δ${post.changePercent}%)`
        : `Errore scorrimento: ${res.error}`,
      response: res.ok
        ? {
            success: true,
            screenChanged: post.changed,
            changePercent: post.changePercent,
            verificationNote: buildVerificationNote(post.changed, post.changePercent, `Scorrimento ${direction}`),
          }
        : { success: false, error: res.error },
    };
  }

  return {
    ok: false,
    label: `Strumento sconosciuto: ${name}`,
    response: { success: false, error: `Strumento non supportato: ${name}` },
  };
}
