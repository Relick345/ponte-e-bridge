import { isRunningInsideStandaloneExe, resolveApiUrl } from './apiConfig';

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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
async function renderCoordinateGridOnImage(dataUrl: string): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width || 1280;
  const h = img.naturalHeight || img.height || 720;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  ctx.drawImage(img, 0, 0, w, h);

  // Minor 50-unit dashed lines
  ctx.save();
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.22)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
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

  // Major 100-unit solid lines
  ctx.save();
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.48)';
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

  // Tiny non-intrusive top-edge & bottom-edge ticks every 25 units (especially useful for top-right X/- buttons)
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
  ctx.lineWidth = 1.5;
  for (let v = 25; v < 1000; v += 25) {
    const px = Math.round((v / 1000) * w) + 0.5;
    const tickLen = v % 100 === 0 ? 10 : v % 50 === 0 ? 7 : 4;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, tickLen);
    ctx.stroke();
  }

  // High-contrast coordinate badges (positioned at safe zones: mid-height & above taskbar)
  const fontSize = Math.max(11, Math.round(w * 0.0095));
  ctx.font = `700 ${fontSize}px ui-monospace, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const drawLabel = (text: string, cx: number, cy: number) => {
    const padX = 4;
    const tw = ctx.measureText(text).width + padX * 2;
    const th = fontSize + 5;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.84)';
    ctx.fillRect(cx - tw / 2, cy - th / 2, tw, th);
    ctx.fillStyle = '#fde047';
    ctx.fillText(text, cx, cy + 0.5);
  };

  // X coordinate labels at y=50% and y=92% (never covering top window title bars or bottom taskbar!)
  const yBand1 = Math.round(h * 0.5);
  const yBand2 = Math.round(h * 0.92);
  for (let x = 100; x <= 900; x += 100) {
    const px = Math.round((x / 1000) * w);
    drawLabel(`X${x}`, px, yBand1);
    drawLabel(`X${x}`, px, yBand2);
  }
  // Extra precision marker at X950 in safe lower band
  drawLabel('X950', Math.round(0.95 * w), yBand2);

  // Y coordinate labels at x=2.5% and x=50%
  const xBand1 = Math.max(24, Math.round(w * 0.024));
  const xBand2 = Math.round(w * 0.5);
  for (let y = 100; y <= 900; y += 100) {
    const py = Math.round((y / 1000) * h);
    drawLabel(`Y${y}`, xBand1, py);
    drawLabel(`Y${y}`, xBand2, py);
  }
  drawLabel('Y50', xBand2, Math.round(0.05 * h));
  drawLabel('Y950', xBand2, Math.round(0.95 * h));

  ctx.restore();
  return canvas.toDataURL('image/jpeg', 0.86);
}

/**
 * Computes % of visibly changed pixels between two screenshots (takes ~12ms).
 * Used to verify whether a click/shortcut/close ACTUALLY had an effect on Windows!
 */
async function computeScreenDiffPercent(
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
  shortcut?: string
): Promise<DesktopBridgeStatus> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const query = shortcut ? `?shortcut=${encodeURIComponent(shortcut)}` : '';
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

export async function fetchDesktopScreenshot(hd = false, timeoutMs = 2400): Promise<string | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}/screenshot${hd ? '?hd=1' : ''}`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { ok?: boolean; dataUrl?: string };
    return data.ok && data.dataUrl ? data.dataUrl : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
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

async function postBridgeAction(
  path: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; error?: string; [key: string]: unknown }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(`${getDesktopBridgeBaseUrl()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      [key: string]: unknown;
    };
    if (!resp.ok || data.ok === false) {
      return { ok: false, error: data.error || 'Azione rifiutata dal Ponte Windows.' };
    }
    return { ok: true, ...data };
  } catch {
    return {
      ok: false,
      error:
        'App Windows Ponte e-Bridge non raggiungibile (127.0.0.1:47821). Avvia Ponte_eBridge_AI.exe sul PC per muovere mouse e tastiera.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

async function captureAndPublishAfterFrame(
  beforeDataUrl: string | null,
  callbacks?: DesktopToolCallbacks,
  waitMs = 340
): Promise<{ afterUrl: string | null; changePercent: number; changed: boolean }> {
  await sleep(waitMs);
  const afterUrl = await fetchDesktopScreenshot(false);
  if (afterUrl) {
    callbacks?.onAfterFrame?.(afterUrl);
  }
  const diff = await computeScreenDiffPercent(beforeDataUrl, afterUrl);
  return { afterUrl, ...diff };
}

function buildVerificationNote(changed: boolean, changePercent: number, actionSummary: string): string {
  if (changed) {
    return `VERIFICA VISIVA: lo schermo è cambiato (${changePercent}% modificato) dopo "${actionSummary}" e hai appena ricevuto il nuovo screenshot aggiornato. Conferma visivamente se l'obiettivo è riuscito e rispondi SUBITO a voce ("Fatto!" / "Chiuso!" / "Aperto!").`;
  }
  return `ATTENZIONE VERIFICA VISIVA: lo schermo NON è quasi cambiato (${changePercent}%) dopo "${actionSummary}". Controlla il nuovo screenshot: se l'azione non ha avuto effetto, RIPROVA con un altro metodo (es. Alt+F4 o clic diverso) oppure di' chiaramente all'utente "Non ci riesco perché...".`;
}

export async function executeDesktopToolCall(
  call: LiveToolCallPayload,
  callbacks?: DesktopToolCallbacks
): Promise<{ ok: boolean; label: string; response: Record<string, unknown> }> {
  const name = call.name || '';
  const args = call.args || {};

  // 1. SMART WINDOW MANAGER (close, minimize, maximize, close_tab, show_desktop, switch_window)
  if (name === 'close_or_manage_window') {
    const action = String(args.action || 'close').toLowerCase().trim();
    const winDesc = String(args.windowDescription || '').trim();
    const isSpecificWindow =
      winDesc.length > 0 && !/^(attiva|corrente|in primo piano|questa finestra|finestra attiva)$/i.test(winDesc);

    const beforeHd = await fetchDesktopScreenshot(true);

    if (action === 'show_desktop') {
      const res = await postBridgeAction('/action/keys', { keys: ['win', 'd'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 380);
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
      const res = await postBridgeAction('/action/keys', { keys: ['alt', 'tab'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 360);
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
      if (isSpecificWindow && beforeHd) {
        const winLoc = await locateElementWithHdVision(
          beforeHd,
          `area sicura o barra del titolo della finestra "${winDesc}" per portarla in primo piano`
        );
        if (winLoc?.found && winLoc.confidence >= 0.55) {
          await postBridgeAction('/action/click', { x: winLoc.x, y: winLoc.y });
          await sleep(140);
        }
      }
      const res = await postBridgeAction('/action/keys', { keys: ['ctrl', 'w'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 360);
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

    if (action === 'maximize') {
      if (isSpecificWindow && beforeHd) {
        const winLoc = await locateElementWithHdVision(
          beforeHd,
          `pulsante quadrato Ingrandisci (□) in alto a destra della finestra "${winDesc}"`
        );
        if (winLoc?.found && winLoc.confidence >= 0.65) {
          callbacks?.onTargetLocated?.({ x: winLoc.x, y: winLoc.y, label: winLoc.matchedLabel, ok: true });
          const cRes = await postBridgeAction('/action/click', { x: winLoc.x, y: winLoc.y });
          const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 380);
          if (cRes.ok && post.changed) {
            return {
              ok: true,
              label: `Ingrandita "${winDesc}" (${winLoc.x},${winLoc.y} · Δ${post.changePercent}%)`,
              response: {
                success: true,
                screenChanged: true,
                changePercent: post.changePercent,
                verificationNote: buildVerificationNote(true, post.changePercent, `Ingrandimento ${winDesc}`),
              },
            };
          }
        }
      }
      const res = await postBridgeAction('/action/keys', { keys: ['win', 'up'], repeat: 1 });
      const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 360);
      return {
        ok: res.ok,
        label: res.ok ? `Ingrandita finestra (Win+Su · Δ${post.changePercent}%)` : `Errore Win+Su: ${res.error}`,
        response: {
          success: res.ok,
          screenChanged: post.changed,
          changePercent: post.changePercent,
          verificationNote: buildVerificationNote(post.changed, post.changePercent, 'Ingrandimento finestra'),
        },
      };
    }

    if (action === 'minimize') {
      let methodUsed = 'HD click "-"';
      let post = { afterUrl: null as string | null, changePercent: 0, changed: false };
      if (beforeHd) {
        const minTarget = isSpecificWindow
          ? `pulsante Riduci a icona con simbolo meno (—) in alto a destra della finestra "${winDesc}" (è il primo dei 3 pulsanti [—] [□] [✕])`
          : `pulsante Riduci a icona con simbolo meno (—) in alto a destra della finestra in primo piano (è il primo dei 3 pulsanti [—] [□] [✕])`;
        const minLoc = await locateElementWithHdVision(beforeHd, minTarget);
        if (minLoc?.found && minLoc.confidence >= 0.55) {
          callbacks?.onTargetLocated?.({ x: minLoc.x, y: minLoc.y, label: minLoc.matchedLabel, ok: true });
          const clickRes = await postBridgeAction('/action/click', { x: minLoc.x, y: minLoc.y });
          post = await captureAndPublishAfterFrame(beforeHd, callbacks, 380);
          if (clickRes.ok && post.changePercent >= 0.8) {
            return {
              ok: true,
              label: `Ridotta a icona "${winDesc || 'finestra'}" (${minLoc.x},${minLoc.y} · Δ${post.changePercent}%)`,
              response: {
                success: true,
                methodUsed,
                screenChanged: true,
                changePercent: post.changePercent,
                verificationNote: buildVerificationNote(true, post.changePercent, 'Riduzione a icona'),
              },
            };
          }
        }
      }
      // Automatic smart fallback: Win+Down x2
      methodUsed = 'Win+Giù (fallback automatico)';
      const kRes = await postBridgeAction('/action/keys', { keys: ['win', 'down'], repeat: 2 });
      post = await captureAndPublishAfterFrame(beforeHd, callbacks, 380);
      return {
        ok: kRes.ok,
        label: kRes.ok
          ? `Ridotta a icona (${methodUsed} · Δ${post.changePercent}%)`
          : `Errore riduzione a icona: ${kRes.error}`,
        response: {
          success: kRes.ok,
          methodUsed,
          screenChanged: post.changed,
          changePercent: post.changePercent,
          verificationNote: buildVerificationNote(post.changed, post.changePercent, 'Riduzione a icona'),
        },
      };
    }

    // Default: action === 'close' (smart 2-stage self-verifying close!)
    let attempts = 0;
    let methodUsed = 'Alt+F4';
    let lastPost = { afterUrl: null as string | null, changePercent: 0, changed: false };

    if (isSpecificWindow && beforeHd) {
      // Stage 1: Locate exact X close button of that specific window in HD
      attempts++;
      const xLoc = await locateElementWithHdVision(
        beforeHd,
        `pulsante Chiudi con la X (✕) nell'angolo in alto a destra della finestra "${winDesc}" (è l'ultimo pulsante a destra dei 3 [—] [□] [✕])`
      );
      if (xLoc?.found && xLoc.confidence >= 0.6) {
        methodUsed = `HD Click X (${xLoc.x},${xLoc.y})`;
        callbacks?.onTargetLocated?.({ x: xLoc.x, y: xLoc.y, label: xLoc.matchedLabel, ok: true });
        await postBridgeAction('/action/click', { x: xLoc.x, y: xLoc.y });
        lastPost = await captureAndPublishAfterFrame(beforeHd, callbacks, 420);
        if (lastPost.changePercent >= 1.0) {
          return {
            ok: true,
            label: `Chiusa "${winDesc}" (${methodUsed} · Δ${lastPost.changePercent}%)`,
            response: {
              success: true,
              methodUsed,
              attempts,
              screenChanged: true,
              changePercent: lastPost.changePercent,
              verificationNote: buildVerificationNote(true, lastPost.changePercent, `Chiusura ${winDesc}`),
            },
          };
        }
      }

      // Stage 2 (Self-verifying retry): click window title bar to focus it, then press Alt+F4!
      attempts++;
      const retryHd = (await fetchDesktopScreenshot(true)) || beforeHd;
      const titleLoc = await locateElementWithHdVision(
        retryHd,
        `barra del titolo vuota in alto della finestra "${winDesc}" (lontano dai pulsanti) per attivarla`
      );
      if (titleLoc?.found && titleLoc.confidence >= 0.5) {
        await postBridgeAction('/action/click', { x: titleLoc.x, y: titleLoc.y });
        await sleep(160);
      }
      methodUsed = 'Focus finestra + Alt+F4 (retry automatico)';
      await postBridgeAction('/action/keys', { keys: ['alt', 'f4'], repeat: 1 });
      lastPost = await captureAndPublishAfterFrame(beforeHd, callbacks, 440);
      return {
        ok: lastPost.changed,
        label: lastPost.changed
          ? `Chiusa "${winDesc}" (${methodUsed} · Δ${lastPost.changePercent}%)`
          : `Tentata chiusura "${winDesc}" ma schermo invariato (Δ${lastPost.changePercent}%)`,
        response: {
          success: lastPost.changed,
          methodUsed,
          attempts,
          screenChanged: lastPost.changed,
          changePercent: lastPost.changePercent,
          verificationNote: buildVerificationNote(lastPost.changed, lastPost.changePercent, `Chiusura ${winDesc}`),
        },
      };
    }

    // Active window close: Alt+F4 first, then HD X button retry if screen didn't change!
    attempts++;
    await postBridgeAction('/action/keys', { keys: ['alt', 'f4'], repeat: 1 });
    lastPost = await captureAndPublishAfterFrame(beforeHd, callbacks, 420);
    if (lastPost.changePercent >= 1.0) {
      return {
        ok: true,
        label: `Chiusa finestra attiva (Alt+F4 · Δ${lastPost.changePercent}%)`,
        response: {
          success: true,
          methodUsed: 'Alt+F4',
          attempts,
          screenChanged: true,
          changePercent: lastPost.changePercent,
          verificationNote: buildVerificationNote(true, lastPost.changePercent, 'Chiusura finestra Alt+F4'),
        },
      };
    }

    // Retry with HD X button click if Alt+F4 didn't visibly change screen
    attempts++;
    const retryHd = (await fetchDesktopScreenshot(true)) || beforeHd;
    if (retryHd) {
      const xLoc = await locateElementWithHdVision(
        retryHd,
        'pulsante Chiudi con la X (✕) nell angolo in alto a destra della finestra in primo piano'
      );
      if (xLoc?.found && xLoc.confidence >= 0.55) {
        methodUsed = `HD Click X (${xLoc.x},${xLoc.y}) retry`;
        callbacks?.onTargetLocated?.({ x: xLoc.x, y: xLoc.y, label: xLoc.matchedLabel, ok: true });
        await postBridgeAction('/action/click', { x: xLoc.x, y: xLoc.y });
        lastPost = await captureAndPublishAfterFrame(beforeHd, callbacks, 420);
      }
    }
    return {
      ok: lastPost.changed,
      label: lastPost.changed
        ? `Chiusa finestra (${methodUsed} · Δ${lastPost.changePercent}%)`
        : `Chiusura non riuscita (Δ${lastPost.changePercent}%)`,
      response: {
        success: lastPost.changed,
        methodUsed,
        attempts,
        screenChanged: lastPost.changed,
        changePercent: lastPost.changePercent,
        verificationNote: buildVerificationNote(lastPost.changed, lastPost.changePercent, 'Chiusura finestra'),
      },
    };
  }

  // 2. OPEN ANY WINDOWS APP RELIABLY VIA START MENU
  if (name === 'open_windows_app') {
    const appName = String(args.appName || '').trim();
    if (!appName) {
      return {
        ok: false,
        label: 'Nome app mancante',
        response: { success: false, error: 'Specifica il nome del programma da aprire.' },
      };
    }
    const beforeImg = await fetchDesktopScreenshot(false);
    const winRes = await postBridgeAction('/action/keys', { keys: ['win'], repeat: 1 });
    if (!winRes.ok) {
      return {
        ok: false,
        label: `Errore apertura Start: ${winRes.error}`,
        response: { success: false, error: winRes.error },
      };
    }
    await sleep(420);
    await postBridgeAction('/action/type', {
      text: appName,
      replaceExisting: false,
      pressTabAfter: false,
    });
    await sleep(420);
    await postBridgeAction('/action/keys', { keys: ['enter'], repeat: 1 });
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 750);
    return {
      ok: true,
      label: `Avviato "${appName}" via Start (Δ${post.changePercent}%)`,
      response: {
        success: true,
        appName,
        screenChanged: post.changed,
        changePercent: post.changePercent,
        verificationNote: buildVerificationNote(post.changed, post.changePercent, `Apertura ${appName}`),
      },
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

    const beforeHd = await fetchDesktopScreenshot(true);
    let targetX = hintX ?? 0;
    let targetY = hintY ?? 0;
    let matchedLabel = desc;

    if (beforeHd) {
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
    const clickRes = await postBridgeAction('/action/click', { x: targetX, y: targetY });
    if (!clickRes.ok) {
      return {
        ok: false,
        label: `Errore click su "${desc}": ${clickRes.error}`,
        response: { success: false, error: clickRes.error },
      };
    }
    await sleep(140);
    const typeRes = await postBridgeAction('/action/type', {
      text,
      replaceExisting,
      pressTabAfter: pressEnter ? false : pressTabAfter,
    });
    if (pressEnter && typeRes.ok) {
      await sleep(90);
      await postBridgeAction('/action/keys', { keys: ['enter'], repeat: 1 });
    }
    const post = await captureAndPublishAfterFrame(beforeHd, callbacks, 380);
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

    const beforeHd = await fetchDesktopScreenshot(true);
    let targetX = hintX ?? 500;
    let targetY = hintY ?? 500;
    let matchedLabel = desc;
    let confidence = 0.5;
    let grounded = false;

    if (beforeHd && desc) {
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
      targetDescription: matchedLabel,
    });
    let attempts = 1;
    let post = await captureAndPublishAfterFrame(beforeHd, callbacks, 360);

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
            targetDescription: matchedLabel,
          });
          post = await captureAndPublishAfterFrame(beforeHd, callbacks, 360);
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
    const repeat = Math.max(1, Math.min(10, Number(args.repeat ?? 1)));
    const desc = String(args.targetDescription || keys.join('+'));
    const beforeImg = await fetchDesktopScreenshot(false);
    const res = await postBridgeAction('/action/keys', {
      keys,
      repeat,
      targetDescription: desc,
    });
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 340);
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
        : { success: false, error: res.error },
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
    });
    if (pressEnter && res.ok) {
      await sleep(90);
      await postBridgeAction('/action/keys', { keys: ['enter'], repeat: 1 });
    }
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 320);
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

  // 7. SCROLL SCREEN WITH VERIFICATION
  if (name === 'scroll_screen') {
    const direction = String(args.direction || 'down').toLowerCase() === 'up' ? 'up' : 'down';
    const amount = Math.max(1, Math.min(10, Number(args.amount ?? 4)));
    const desc = String(args.targetDescription || 'schermo');
    const beforeImg = await fetchDesktopScreenshot(false);
    const res = await postBridgeAction('/action/scroll', {
      direction,
      amount,
      targetDescription: desc,
    });
    const post = await captureAndPublishAfterFrame(beforeImg, callbacks, 320);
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
