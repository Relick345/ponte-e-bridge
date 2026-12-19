import { ControlMode, RdpSpeed } from '../types/invoice';
import { AgentQueueItem, ForegroundControlBox } from '../utils/agentSkills';
import { CropBoundsNorm, mapCropLocalToGlobal } from '../utils/microZoomMath';
import { resolveApiUrl } from './apiConfig';
import {
  computeScreenDiffPercent,
  DesktopScreenshotMeta,
  fetchDesktopScreenshot,
  fetchDesktopScreenshotWithMeta,
  getBridgeJson,
  postBridgeAction,
  renderCoordinateGridOnImage,
  renderMicroZoomGridOnImage,
} from './desktopBridgeClient';

const CHECKPOINT_STORAGE_KEY = 'ponte_autonomous_checkpoint_v1';

export type AutonomousTaskStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'awaiting_confirm'
  | 'completed'
  | 'blocked';

export interface AutonomousTaskCheckpoint {
  taskId: string;
  goal: string;
  details: string;
  speedMode: RdpSpeed;
  controlMode: ControlMode;
  requireSaveConfirm: boolean;
  stepCount: number;
  maxSteps: number;
  scratchpad: string;
  recentHistory: string[];
  lastStepFeedback: string;
  progressSummary: string;
  status: AutonomousTaskStatus;
  pauseReason: string;
  updatedAt: string;
  queueState?: AgentQueueItem[];
  stuckCount?: number;
  episodicMemory?: string[];
  lastReadBack?: string;
  lastFileContent?: string;
  activeSkills?: string[];
}

export interface AgentActionItem {
  type:
    | 'list_local_files'
    | 'read_local_file'
    | 'excel_com_read'
    | 'excel_com_write'
    | 'tab_fill'
    | 'zoom_click'
    | 'zoom_set_cell'
    | 'excel_set_cell'
    | 'click_and_type'
    | 'click'
    | 'drag'
    | 'read_selection'
    | 'wait_until_settled'
    | 'type_text'
    | 'press_keys'
    | 'scroll'
    | 'manage_window'
    | 'remember_location'
    | 'open_app'
    | 'wait';
  label: string;
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  duration?: number;
  button?: 'left' | 'right';
  cellRef?: string;
  text?: string;
  confirmKey?: 'enter' | 'tab' | 'down' | 'none';
  replaceExisting?: boolean;
  pressEnter?: boolean;
  pressTabAfter?: boolean;
  doubleClick?: boolean;
  rightClick?: boolean;
  keys?: string[];
  repeat?: number;
  direction?: 'up' | 'down';
  amount?: number;
  windowAction?: 'focus' | 'maximize' | 'minimize' | 'close' | 'snap_left' | 'snap_right';
  target?: string;
  closeAll?: boolean;
  note?: string;
  waitMs?: number;
  maxWaitMs?: number;
  expectChange?: boolean;
  useUnicode?: boolean;
  folder?: string;
  pattern?: string;
  filePath?: string;
  sheetName?: string;
  updates?: Array<{ cell: string; value: string }>;
  save?: boolean;
  fields?: Array<{
    text: string;
    tabsBefore?: number;
    confirmKey?: 'tab' | 'enter' | 'down' | 'none';
    replaceExisting?: boolean;
  }>;
}

export interface AgentStepApiResponse {
  status: 'continue' | 'done' | 'needs_user_confirmation' | 'wait_and_retry' | 'blocked';
  thought: string;
  progressSummary: string;
  scratchpad: string;
  queueState?: AgentQueueItem[];
  activeSkills?: string[];
  finalAuditPassed: boolean;
  userMessage: string;
  actions: AgentActionItem[];
  /** Which AI provider actually answered this step ('gemini' normally, 'claude' only on automatic fallback). */
  plannerProvider?: 'gemini' | 'claude';
}

export interface AutonomousRunCallbacks {
  shouldStopOrPause: () => 'none' | 'pause' | 'stop';
  onCheckpointUpdate: (checkpoint: AutonomousTaskCheckpoint) => void;
  onActionLog: (entry: { ok: boolean; toolName: string; label: string }) => void;
  onTargetLocated?: (target: { x: number; y: number; label: string; ok: boolean }) => void;
  onFrame?: (dataUrl: string) => void;
}

export interface AutonomousRunResult {
  ok: boolean;
  status: AutonomousTaskStatus;
  stepsExecuted: number;
  summary: string;
  userMessage: string;
  checkpoint: AutonomousTaskCheckpoint;
}

export interface AutonomousEngineDeps {
  sleep: (ms: number) => Promise<void>;
  fetchScreenshot: (
    hd?: boolean,
    timeoutMs?: number,
    opts?: { maxSide?: number; quality?: number }
  ) => Promise<string | null>;
  fetchScreenshotWithMeta?: (
    hd?: boolean,
    timeoutMs?: number,
    opts?: { maxSide?: number; quality?: number }
  ) => Promise<DesktopScreenshotMeta | null>;
  getBridgeJson: (
    path: string,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status?: number; error?: string; [key: string]: unknown }>;
  postBridgeAction: (
    path: string,
    payload: Record<string, unknown>,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; status?: number; error?: string; [key: string]: unknown }>;
  renderGrid: (dataUrl: string) => Promise<string>;
  renderMicroZoomGrid: (dataUrl: string) => Promise<string>;
  computeDiff: (
    beforeDataUrl: string | null,
    afterDataUrl: string | null
  ) => Promise<{ changePercent: number; changed: boolean }>;
  requestAgentStep: (
    payload: Record<string, unknown>,
    timeoutMs: number
  ) => Promise<{ ok: boolean; data?: AgentStepApiResponse; error?: string }>;
  requestMicroZoomLocate: (payload: {
    imageBase64: string;
    mimeType: string;
    targetDescription: string;
    bounds: CropBoundsNorm;
  }) => Promise<{ found: boolean; x: number; y: number; confidence: number; matchedLabel?: string } | null>;
  saveCheckpoint: (cp: AutonomousTaskCheckpoint | null) => void;
  pollIntervalMs: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

export function loadSavedAutonomousCheckpoint(): AutonomousTaskCheckpoint | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutonomousTaskCheckpoint>;
    if (!parsed || !parsed.goal || !parsed.taskId) return null;
    return {
      taskId: String(parsed.taskId),
      goal: String(parsed.goal),
      details: String(parsed.details || ''),
      speedMode: parsed.speedMode === 'safe' || parsed.speedMode === 'fast' ? parsed.speedMode : 'normal',
      controlMode: parsed.controlMode || 'hybrid_tab',
      requireSaveConfirm: parsed.requireSaveConfirm !== false,
      stepCount: Number(parsed.stepCount || 0),
      maxSteps: Number(parsed.maxSteps || 60),
      scratchpad: String(parsed.scratchpad || ''),
      recentHistory: Array.isArray(parsed.recentHistory) ? parsed.recentHistory.slice(-15) : [],
      lastStepFeedback: String(parsed.lastStepFeedback || ''),
      progressSummary: String(parsed.progressSummary || ''),
      status: (parsed.status as AutonomousTaskStatus) || 'paused',
      pauseReason: String(parsed.pauseReason || ''),
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
      queueState: Array.isArray(parsed.queueState) ? parsed.queueState.slice(0, 40) : [],
      stuckCount: Number(parsed.stuckCount || 0),
      episodicMemory: Array.isArray(parsed.episodicMemory) ? parsed.episodicMemory.slice(-8) : [],
      lastReadBack: String(parsed.lastReadBack || ''),
      lastFileContent: String(parsed.lastFileContent || ''),
      activeSkills: Array.isArray(parsed.activeSkills) ? parsed.activeSkills : [],
    };
  } catch {
    return null;
  }
}

export function saveAutonomousCheckpoint(cp: AutonomousTaskCheckpoint | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!cp) {
      window.localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(cp));
  } catch {
    // ignore storage quota errors
  }
}

async function defaultRequestAgentStep(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<{ ok: boolean; data?: AgentStepApiResponse; error?: string }> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(resolveApiUrl('/api/agent-step'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (resp.ok) {
      const data = (await resp.json()) as AgentStepApiResponse;
      return { ok: true, data };
    }
    const rawBody = await resp.text().catch(() => '');
    let errMsg = `HTTP ${resp.status}`;
    try {
      const errJson = JSON.parse(rawBody) as { error?: string };
      if (errJson?.error) errMsg = `${resp.status}: ${errJson.error}`;
    } catch {
      if (rawBody.trim()) errMsg = `${resp.status}: ${rawBody.trim().slice(0, 140)}`;
    }
    return { ok: false, error: `Errore server pianificatore (${errMsg})` };
  } catch (err: unknown) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || /aborted/i.test(err.message));
    return {
      ok: false,
      error: isAbort
        ? 'Timeout richiesta al server AI (nessuna risposta entro il limite)'
        : `Errore rete pianificatore: ${err instanceof Error ? err.message : 'errore di rete'}`,
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function defaultRequestMicroZoomLocate(payload: {
  imageBase64: string;
  mimeType: string;
  targetDescription: string;
  bounds: CropBoundsNorm;
}): Promise<{ found: boolean; x: number; y: number; confidence: number; matchedLabel?: string } | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 18000);
  try {
    const resp = await fetch(resolveApiUrl('/api/micro-zoom-locate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      found?: boolean;
      x?: number;
      y?: number;
      confidence?: number;
      matchedLabel?: string;
    };
    return {
      found: Boolean(data.found),
      x: Math.max(0, Math.min(1000, Math.round(Number(data.x ?? 0)))),
      y: Math.max(0, Math.min(1000, Math.round(Number(data.y ?? 0)))),
      confidence: Number(data.confidence ?? 0),
      matchedLabel: data.matchedLabel,
    };
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function createDefaultDeps(): AutonomousEngineDeps {
  return {
    sleep: defaultSleep,
    fetchScreenshot: fetchDesktopScreenshot,
    fetchScreenshotWithMeta: fetchDesktopScreenshotWithMeta,
    getBridgeJson,
    postBridgeAction,
    renderGrid: renderCoordinateGridOnImage,
    renderMicroZoomGrid: renderMicroZoomGridOnImage,
    computeDiff: computeScreenDiffPercent,
    requestAgentStep: defaultRequestAgentStep,
    requestMicroZoomLocate: defaultRequestMicroZoomLocate,
    saveCheckpoint: saveAutonomousCheckpoint,
    pollIntervalMs: 420,
  };
}

function getSpeedTimings(speed: RdpSpeed) {
  if (speed === 'safe') {
    return {
      maxSide: 1600,
      quality: 85,
      betweenActionsMs: 160,
      postStepWaitMs: 320,
      clickSettleMs: 150,
    };
  }
  if (speed === 'fast') {
    return {
      maxSide: 1280,
      quality: 78,
      betweenActionsMs: 55,
      postStepWaitMs: 190,
      clickSettleMs: 65,
    };
  }
  return {
    maxSide: 1440,
    quality: 82,
    betweenActionsMs: 100,
    postStepWaitMs: 240,
    clickSettleMs: 100,
  };
}

/**
 * Autonomous Screen Stability Watcher:
 * Monitors screen frames until a loading/opening transition starts (when expectChange=true)
 * and then settles for 2 consecutive calm frames (<0.25% pixel delta), then automatically resumes!
 */
export async function waitUntilScreenSettled(
  baselineFrame: string | null,
  options: {
    expectChange?: boolean;
    maxWaitMs?: number;
    shouldStopOrPause: () => 'none' | 'pause' | 'stop';
  },
  deps: Pick<AutonomousEngineDeps, 'sleep' | 'fetchScreenshot' | 'computeDiff' | 'pollIntervalMs'>
): Promise<{ settled: boolean; sawChange: boolean; waitedMs: number; interrupted: boolean; lastFrame: string | null }> {
  const maxWaitMs = Math.max(1200, Math.min(25000, Number(options.maxWaitMs || 12000)));
  const expectChange = options.expectChange !== false;
  const pollMs = Math.max(10, deps.pollIntervalMs || 420);

  let elapsed = 0;
  let sawChange = !expectChange;
  let calmStreak = 0;
  let prevFrame = baselineFrame;
  let lastFrame = baselineFrame;

  while (elapsed < maxWaitMs) {
    const sig = options.shouldStopOrPause();
    if (sig === 'pause' || sig === 'stop') {
      return { settled: false, sawChange, waitedMs: elapsed, interrupted: true, lastFrame };
    }

    await deps.sleep(pollMs);
    elapsed += pollMs;

    const current = await deps.fetchScreenshot(false, 2500);
    if (!current) continue;
    lastFrame = current;

    if (!sawChange && baselineFrame) {
      const fromStart = await deps.computeDiff(baselineFrame, current);
      if (fromStart.changePercent >= 0.55 || fromStart.changed) {
        sawChange = true;
        calmStreak = 0;
        prevFrame = current;
        continue;
      }
    }

    if (sawChange && prevFrame) {
      const stepDiff = await deps.computeDiff(prevFrame, current);
      if (stepDiff.changePercent < 0.25) {
        calmStreak++;
        if (calmStreak >= 2) {
          return { settled: true, sawChange, waitedMs: elapsed, interrupted: false, lastFrame };
        }
      } else {
        calmStreak = 0;
      }
    }

    prevFrame = current;
  }

  return { settled: false, sawChange, waitedMs: elapsed, interrupted: false, lastFrame };
}

/**
 * 2-Stage Micro-Zoom Grounding:
 * Captures a lossless 4x zoomed crop around coarse (x, y), overlays a local 0..1000 grid,
 * queries /api/micro-zoom-locate, and maps back to pinpoint global screen coordinates (±2px).
 */
async function resolveMicroZoomCoords(
  coarseX: number,
  coarseY: number,
  targetDescription: string,
  deps: AutonomousEngineDeps
): Promise<{ x: number; y: number; zoomed: boolean; confidence: number }> {
  const cropRes = await deps.postBridgeAction(
    '/screen/crop',
    { x: coarseX, y: coarseY, radius: 120 },
    4500
  );
  if (!cropRes.ok || typeof cropRes.dataUrl !== 'string' || !cropRes.bounds) {
    return { x: coarseX, y: coarseY, zoomed: false, confidence: 0.5 };
  }
  const bounds = cropRes.bounds as CropBoundsNorm;
  const griddedCrop = await deps.renderMicroZoomGrid(cropRes.dataUrl);
  const located = await deps.requestMicroZoomLocate({
    imageBase64: griddedCrop,
    mimeType: 'image/jpeg',
    targetDescription,
    bounds,
  });
  if (located && located.found && located.confidence >= 0.5) {
    // Sanity check: located point must lie inside the crop bounds
    const clampedX = Math.max(Math.floor(bounds.xmin), Math.min(Math.ceil(bounds.xmax), located.x));
    const clampedY = Math.max(Math.floor(bounds.ymin), Math.min(Math.ceil(bounds.ymax), located.y));
    return { x: clampedX, y: clampedY, zoomed: true, confidence: located.confidence };
  }
  // Fallback safely to coarse point mapped through bounds center if needed
  const fallback = mapCropLocalToGlobal(bounds, 500, 500);
  return {
    x: Number.isFinite(coarseX) ? coarseX : fallback.x,
    y: Number.isFinite(coarseY) ? coarseY : fallback.y,
    zoomed: false,
    confidence: located?.confidence || 0.4,
  };
}

interface ActionExecutionResult {
  ok: boolean;
  detail: string;
  usedUnicode?: boolean;
  readBackText?: string;
  fileContentText?: string;
  settledInfo?: { settled: boolean; sawChange: boolean; waitedMs: number; interrupted: boolean };
}

async function executeSingleAgentAction(
  action: AgentActionItem,
  speedMode: RdpSpeed,
  baselineFrame: string | null,
  callbacks: AutonomousRunCallbacks,
  deps: AutonomousEngineDeps
): Promise<ActionExecutionResult> {
  const timings = getSpeedTimings(speedMode);
  const label = action.label || action.type;

  if (action.type === 'list_local_files') {
    const res = await deps.postBridgeAction(
      '/files/list',
      {
        folder: action.folder || 'desktop',
        pattern: action.pattern || '',
        maxItems: 50,
      },
      5000
    );
    if (res.ok) {
      const files = Array.isArray(res.files)
        ? (res.files as Array<{ name?: string; path?: string; isDir?: boolean; ext?: string }>)
        : [];
      const listing = files
        .slice(0, 35)
        .map((f) => `${f.isDir ? '[DIR]' : '[FILE]'} ${f.name} -> ${f.path}`)
        .join('\n');
      return {
        ok: true,
        detail: `Trovati ${files.length} file in ${String(res.folder || action.folder || 'Desktop')}`,
        fileContentText: `CARTELLA: ${String(res.folder || '')}\n${listing}`,
      };
    }
    return { ok: false, detail: `Errore elenco file: ${res.error || 'aggiorna App Windows v2.10.0'}` };
  }

  if (action.type === 'read_local_file') {
    const filePath = String(action.filePath || action.target || '').trim();
    const res = await deps.postBridgeAction(
      '/files/read',
      {
        filePath,
        sheetName: action.sheetName || '',
        maxRows: 120,
      },
      7000
    );
    if (res.ok) {
      const preview = String(res.preview || '');
      const header = `FILE LETTO (${String(res.format || '')}): ${String(res.file || filePath)}${
        res.sheet ? ` [Foglio: ${String(res.sheet)}]` : ''
      }`;
      return {
        ok: true,
        detail: `${header} (${preview.length} char)`,
        fileContentText: `${header}\n${preview.slice(0, 3800)}`,
      };
    }
    return { ok: false, detail: `Impossibile leggere "${filePath}": ${res.error || ''}` };
  }

  if (action.type === 'excel_com_read') {
    const res = await deps.postBridgeAction('/excel/com', { action: 'read' }, 10000);
    if (res.ok) {
      const cellsObj = (res.cells && typeof res.cells === 'object' ? res.cells : {}) as Record<string, string>;
      const entries = Object.entries(cellsObj).slice(0, 220);
      const formatted = entries.map(([addr, val]) => `${addr}=${val}`).join(' | ');
      return {
        ok: true,
        detail: `Excel COM letto: ${String(res.workbook || 'Excel')} [${String(res.sheet || '')}] (${entries.length} celle)`,
        fileContentText: `EXCEL DESKTOP LIVE (${String(res.workbook || '')} / ${String(res.sheet || '')}):\n${formatted.slice(0, 3800)}`,
      };
    }
    return {
      ok: false,
      detail: `Excel Desktop COM non disponibile (${res.error || 'usa excel_set_cell su Excel Online/browser'})`,
    };
  }

  if (action.type === 'excel_com_write') {
    const updates = Array.isArray(action.updates) ? action.updates : [];
    const res = await deps.postBridgeAction(
      '/excel/com',
      {
        action: 'write',
        updates,
        save: Boolean(action.save),
      },
      12000
    );
    if (res.ok) {
      return {
        ok: true,
        detail: `Excel COM scritte ${Number(res.applied ?? updates.length)} celle su ${String(res.workbook || 'Excel')}${
          res.saved ? ' (salvato)' : ''
        }`,
      };
    }
    return {
      ok: false,
      detail: `Excel COM write non riuscito (${res.error || 'usa excel_set_cell'})`,
    };
  }

  if (action.type === 'tab_fill') {
    const fields = Array.isArray(action.fields) ? action.fields : [];
    if (typeof action.x === 'number' && typeof action.y === 'number') {
      callbacks.onTargetLocated?.({ x: action.x, y: action.y, label: `Tab-Fill start: ${label}`, ok: true });
      const cRes = await deps.postBridgeAction('/action/click', { x: action.x, y: action.y, speed: speedMode });
      if (!cRes.ok) {
        return { ok: false, detail: `Errore click iniziale Tab-Fill (${action.x},${action.y}): ${cRes.error || ''}` };
      }
      await deps.sleep(timings.clickSettleMs);
    }
    let filled = 0;
    for (const item of fields.slice(0, 20)) {
      const tabsBefore = Math.max(0, Math.min(12, Number(item.tabsBefore || 0)));
      if (tabsBefore > 0) {
        await deps.postBridgeAction('/action/keys', { keys: ['tab'], repeat: tabsBefore, speed: speedMode });
        await deps.sleep(timings.betweenActionsMs);
      }
      const ck = item.confirmKey || 'tab';
      const tRes = await deps.postBridgeAction('/action/type', {
        text: String(item.text ?? ''),
        replaceExisting: item.replaceExisting !== false,
        pressTabAfter: ck === 'tab',
        pressEnter: ck === 'enter',
        speed: speedMode,
        useUnicode: true,
        excelSafe: true,
      });
      if (!tRes.ok) {
        return { ok: false, detail: `Tab-Fill fermato al campo ${filled + 1}: ${tRes.error || ''}` };
      }
      if (ck === 'down') {
        await deps.postBridgeAction('/action/keys', { keys: ['down'], repeat: 1, speed: speedMode });
      }
      filled++;
      await deps.sleep(timings.betweenActionsMs);
    }
    return {
      ok: true,
      detail: `Tab-Fill compilati ${filled} campi in sequenza (${label})`,
      usedUnicode: true,
    };
  }

  if (action.type === 'wait') {
    const ms = Math.max(250, Math.min(5000, Number(action.waitMs || 1000)));
    await deps.sleep(ms);
    return { ok: true, detail: `Attesa ${ms}ms (${label})` };
  }

  if (action.type === 'wait_until_settled') {
    const watchRes = await waitUntilScreenSettled(
      baselineFrame,
      {
        expectChange: action.expectChange !== false,
        maxWaitMs: action.maxWaitMs || action.waitMs || 12000,
        shouldStopOrPause: callbacks.shouldStopOrPause,
      },
      deps
    );
    if (watchRes.lastFrame) {
      callbacks.onFrame?.(watchRes.lastFrame);
    }
    return {
      ok: !watchRes.interrupted,
      detail: watchRes.settled
        ? `Caricamento terminato e schermata stabile dopo ${watchRes.waitedMs}ms (${label})`
        : watchRes.interrupted
        ? `Attesa interrotta dall'utente (${watchRes.waitedMs}ms)`
        : `Attesa completata (${watchRes.waitedMs}ms, cambio=${watchRes.sawChange ? 'SÌ' : 'NO'}) — riprendo analisi`,
      settledInfo: {
        settled: watchRes.settled,
        sawChange: watchRes.sawChange,
        waitedMs: watchRes.waitedMs,
        interrupted: watchRes.interrupted,
      },
    };
  }

  if (action.type === 'read_selection') {
    const hasCoords = typeof action.x === 'number' && typeof action.y === 'number';
    if (hasCoords) {
      callbacks.onTargetLocated?.({ x: action.x!, y: action.y!, label: `Read-Back: ${label}`, ok: true });
    }
    const res = await deps.postBridgeAction(
      '/action/read-selection',
      {
        ...(hasCoords ? { x: action.x, y: action.y } : {}),
        doubleClick: Boolean(action.doubleClick),
        speed: speedMode,
      },
      5500
    );
    if (res.ok) {
      const txt = String(res.text ?? '');
      return {
        ok: true,
        detail: `Read-Back "${label}": "${txt.slice(0, 65)}"`,
        readBackText: txt,
      };
    }
    return {
      ok: false,
      detail: `Read-Back non riuscito (${res.error || 'aggiorna App Windows alla v2.8.0'})`,
    };
  }

  if (action.type === 'drag') {
    const fromX = Number(action.fromX ?? action.x ?? 0);
    const fromY = Number(action.fromY ?? action.y ?? 0);
    const toX = Number(action.toX ?? 0);
    const toY = Number(action.toY ?? 0);
    callbacks.onTargetLocated?.({ x: toX, y: toY, label: `Drag -> ${label}`, ok: true });
    const dRes = await deps.postBridgeAction(
      '/action/drag',
      {
        fromX,
        fromY,
        toX,
        toY,
        duration: Number(action.duration || (speedMode === 'safe' ? 0.45 : 0.28)),
        button: action.button || 'left',
        speed: speedMode,
      },
      7000
    );
    return {
      ok: dRes.ok,
      detail: dRes.ok
        ? `Trascinato (${fromX},${fromY}) -> (${toX},${toY}) — ${label}`
        : `Errore drag: ${dRes.error || ''}`,
    };
  }

  if (action.type === 'manage_window') {
    const res = await deps.postBridgeAction('/windows/manage', {
      action: action.windowAction || 'focus',
      target: action.target || '',
      closeAll: Boolean(action.closeAll),
      includeMinimized: true,
    });
    if (res.ok) {
      await deps.sleep(speedMode === 'safe' ? 260 : 140);
      return { ok: true, detail: `Finestra ${action.windowAction || 'focus'} "${action.target || ''}"` };
    }
    return { ok: false, detail: `Finestra "${action.target || ''}" non trovata: ${res.error || 'errore'}` };
  }

  if (action.type === 'remember_location') {
    const res = await deps.postBridgeAction(
      '/ui/remember-location',
      {
        label: String(action.label || ''),
        x: Number(action.x ?? -1),
        y: Number(action.y ?? -1),
        note: String(action.note || ''),
      },
      4000
    );
    return {
      ok: Boolean(res.ok),
      detail: res.ok
        ? `Posizione "${action.label || ''}" salvata in libreria permanente`
        : `Errore memorizzazione posizione: ${res.error || ''}`,
    };
  }

  if (action.type === 'open_app') {
    const appName = String(action.target || '').trim();
    const res = await deps.postBridgeAction('/apps/open', { appName });
    if (res.ok) {
      await deps.sleep(speedMode === 'safe' ? 500 : 320);
      return { ok: true, detail: `Aperto "${appName}"` };
    }
    return { ok: false, detail: `Impossibile aprire "${appName}": ${res.error || ''}` };
  }

  if (action.type === 'zoom_click') {
    const coarseX = Number(action.x ?? 500);
    const coarseY = Number(action.y ?? 500);
    const refined = await resolveMicroZoomCoords(coarseX, coarseY, label, deps);
    callbacks.onTargetLocated?.({
      x: refined.x,
      y: refined.y,
      label: refined.zoomed ? `Zoom 4x: ${label}` : label,
      ok: true,
    });
    const cRes = await deps.postBridgeAction('/action/click', {
      x: refined.x,
      y: refined.y,
      doubleClick: Boolean(action.doubleClick),
      rightClick: Boolean(action.rightClick),
      speed: speedMode,
    });
    return {
      ok: cRes.ok,
      detail: cRes.ok
        ? `${refined.zoomed ? 'Micro-Zoom 4x ' : ''}Click (${refined.x},${refined.y}) — ${label}`
        : `Errore Micro-Zoom click: ${cRes.error || ''}`,
    };
  }

  if (action.type === 'zoom_set_cell' || action.type === 'excel_set_cell') {
    let targetX = action.x;
    let targetY = action.y;
    let zoomedUsed = false;

    if (action.type === 'zoom_set_cell' && typeof targetX === 'number' && typeof targetY === 'number') {
      const refined = await resolveMicroZoomCoords(targetX, targetY, label, deps);
      targetX = refined.x;
      targetY = refined.y;
      zoomedUsed = refined.zoomed;
    }

    const hasCoords = typeof targetX === 'number' && typeof targetY === 'number';
    if (hasCoords) {
      callbacks.onTargetLocated?.({
        x: targetX!,
        y: targetY!,
        label: action.cellRef
          ? `${action.cellRef}: ${action.text ?? ''}`
          : `${zoomedUsed ? 'Zoom 4x ' : ''}${label}`,
        ok: true,
      });
    }
    const payload = {
      text: String(action.text ?? ''),
      ...(hasCoords ? { x: targetX, y: targetY } : {}),
      cellRef: action.cellRef || '',
      confirmKey: action.confirmKey || 'enter',
      speed: speedMode,
      useUnicode: Boolean(action.useUnicode),
    };
    const res = await deps.postBridgeAction('/action/excel-cell', payload, 7000);
    if (res.ok) {
      return {
        ok: true,
        detail: `${zoomedUsed ? 'Zoom 4x ' : ''}Cella ${action.cellRef || `(${targetX},${targetY})`} = "${String(action.text ?? '').slice(0, 38)}"`,
        usedUnicode: Boolean(res.usedUnicode),
      };
    }

    // Fallback for older .exe builds without /action/excel-cell (pre-v2.5.8)
    if (res.status === 404) {
      if (hasCoords) {
        await deps.postBridgeAction('/action/click', { x: targetX, y: targetY, speed: speedMode });
        await deps.sleep(timings.clickSettleMs);
      }
      await deps.postBridgeAction('/action/keys', { keys: ['delete'], repeat: 1, speed: speedMode });
      await deps.sleep(60);
      await deps.postBridgeAction('/action/keys', { keys: ['f2'], repeat: 1, speed: speedMode });
      await deps.sleep(60);
      const tRes = await deps.postBridgeAction('/action/type', {
        text: String(action.text ?? ''),
        replaceExisting: false,
        pressTabAfter: action.confirmKey === 'tab',
        pressEnter: !action.confirmKey || action.confirmKey === 'enter',
        speed: speedMode,
        excelSafe: false,
      });
      return {
        ok: tRes.ok,
        detail: tRes.ok
          ? `Cella fallback (${targetX},${targetY}) = "${String(action.text ?? '').slice(0, 38)}"`
          : `Errore cella fallback: ${tRes.error || ''}`,
      };
    }

    return { ok: false, detail: `Errore cella: ${res.error || ''}` };
  }

  if (action.type === 'click_and_type') {
    const x = Number(action.x ?? 0);
    const y = Number(action.y ?? 0);
    callbacks.onTargetLocated?.({ x, y, label, ok: true });
    const cRes = await deps.postBridgeAction('/action/click', { x, y, speed: speedMode });
    if (!cRes.ok) {
      return { ok: false, detail: `Errore click (${x},${y}): ${cRes.error || ''}` };
    }
    await deps.sleep(timings.clickSettleMs);
    const tRes = await deps.postBridgeAction('/action/type', {
      text: String(action.text ?? ''),
      replaceExisting: action.replaceExisting !== false,
      pressTabAfter: Boolean(action.pressTabAfter && !action.pressEnter),
      pressEnter: Boolean(action.pressEnter),
      speed: speedMode,
      useUnicode: Boolean(action.useUnicode),
      excelSafe: true,
    });
    return {
      ok: tRes.ok,
      detail: tRes.ok
        ? `Scritto "${String(action.text ?? '').slice(0, 36)}" a (${x},${y})`
        : `Errore scrittura: ${tRes.error || ''}`,
      usedUnicode: Boolean(tRes.usedUnicode),
    };
  }

  if (action.type === 'click') {
    const x = Number(action.x ?? 0);
    const y = Number(action.y ?? 0);
    callbacks.onTargetLocated?.({ x, y, label, ok: true });
    const cRes = await deps.postBridgeAction('/action/click', {
      x,
      y,
      doubleClick: Boolean(action.doubleClick),
      rightClick: Boolean(action.rightClick),
      speed: speedMode,
    });
    return {
      ok: cRes.ok,
      detail: cRes.ok ? `Click (${x},${y}) — ${label}` : `Errore click: ${cRes.error || ''}`,
    };
  }

  if (action.type === 'type_text') {
    const tRes = await deps.postBridgeAction('/action/type', {
      text: String(action.text ?? ''),
      replaceExisting: action.replaceExisting !== false,
      pressTabAfter: Boolean(action.pressTabAfter && !action.pressEnter),
      pressEnter: Boolean(action.pressEnter),
      speed: speedMode,
      useUnicode: Boolean(action.useUnicode),
      excelSafe: true,
    });
    return {
      ok: tRes.ok,
      detail: tRes.ok
        ? tRes.focusLikelyMissed
          ? `Digitato "${String(action.text ?? '').slice(0, 36)}" ma il focus non sembrava un campo di testo: il click precedente potrebbe aver mancato il bersaglio, verifica lo screenshot e riprova il click se serve!`
          : `Digitato "${String(action.text ?? '').slice(0, 36)}"`
        : `Errore digitazione: ${tRes.error || ''}`,
    };
  }

  if (action.type === 'press_keys') {
    const keys = Array.isArray(action.keys) ? action.keys.map((k) => String(k)) : [];
    const repeat = Math.max(1, Math.min(15, Number(action.repeat || 1)));
    const kRes = await deps.postBridgeAction('/action/keys', { keys, repeat, speed: speedMode });
    return {
      ok: kRes.ok,
      detail: kRes.ok
        ? `Tasti ${keys.join('+').toUpperCase()}${repeat > 1 ? ` ×${repeat}` : ''}`
        : `Errore tasti ${keys.join('+')}: ${kRes.error || ''}`,
    };
  }

  if (action.type === 'scroll') {
    const dir = action.direction === 'up' ? 'up' : 'down';
    const amt = Math.max(1, Math.min(12, Number(action.amount || 5)));
    const sRes = await deps.postBridgeAction('/action/scroll', {
      direction: dir,
      amount: amt,
      ...(typeof action.x === 'number' ? { x: action.x } : {}),
      ...(typeof action.y === 'number' ? { y: action.y } : {}),
    });
    return {
      ok: sRes.ok,
      detail: sRes.ok ? `Scroll ${dir} ×${amt} (${label})` : `Errore scroll: ${sRes.error || ''}`,
    };
  }

  return { ok: false, detail: `Tipo azione non supportato: ${action.type}` };
}

export async function runAutonomousDesktopLoop(
  initialCheckpoint: AutonomousTaskCheckpoint,
  callbacks: AutonomousRunCallbacks,
  userNote = '',
  customDeps?: Partial<AutonomousEngineDeps>
): Promise<AutonomousRunResult> {
  const deps: AutonomousEngineDeps = { ...createDefaultDeps(), ...(customDeps || {}) };

  const cp: AutonomousTaskCheckpoint = {
    ...initialCheckpoint,
    queueState: Array.isArray(initialCheckpoint.queueState) ? [...initialCheckpoint.queueState] : [],
    stuckCount: Number(initialCheckpoint.stuckCount || 0),
    episodicMemory: Array.isArray(initialCheckpoint.episodicMemory) ? [...initialCheckpoint.episodicMemory] : [],
    lastReadBack: String(initialCheckpoint.lastReadBack || ''),
    lastFileContent: String(initialCheckpoint.lastFileContent || ''),
    activeSkills: Array.isArray(initialCheckpoint.activeSkills) ? [...initialCheckpoint.activeSkills] : [],
    status: 'running',
    pauseReason: '',
    updatedAt: new Date().toISOString(),
  };

  let pendingUserNote = userNote.trim();
  let stepsInThisBurst = 0;
  let consecutiveFailures = 0;
  let consecutiveNoChange = Number(cp.stuckCount || 0);

  const commit = (patch?: Partial<AutonomousTaskCheckpoint>) => {
    if (patch) Object.assign(cp, patch);
    cp.stuckCount = consecutiveNoChange;
    cp.updatedAt = new Date().toISOString();
    deps.saveCheckpoint(cp);
    callbacks.onCheckpointUpdate({ ...cp });
  };

  commit({ status: 'running', progressSummary: cp.progressSummary || 'Analisi schermo Full HD...' });
  callbacks.onActionLog({
    ok: true,
    toolName: 'run_autonomous_task',
    label: `Motore Autonomo Enterprise avviato (${cp.speedMode}): ${cp.goal.slice(0, 75)}`,
  });

  // Lower Ponte e-Bridge behind target windows (without minimizing WebView2)
  await deps.postBridgeAction('/windows/lower-self', {}, 1500).catch(() => {});

  const timings = getSpeedTimings(cp.speedMode);

  while (cp.stepCount < cp.maxSteps) {
    // 1. Check user Pause / Stop signal BEFORE planning next step
    const signal = callbacks.shouldStopOrPause();
    if (signal === 'pause' || signal === 'stop') {
      const reason =
        signal === 'stop'
          ? 'Fermato dall’utente (ESC o Ferma). Puoi comunque riprendere dal punto salvato.'
          : 'In pausa su richiesta — pronto a riprendere esattamente da qui.';
      commit({ status: 'paused', pauseReason: reason });
      return {
        ok: true,
        status: 'paused',
        stepsExecuted: stepsInThisBurst,
        summary: cp.progressSummary || reason,
        userMessage: 'Ok, messo in pausa e salvato il punto. Dimmi "continua" quando vuoi riprendere!',
        checkpoint: { ...cp },
      };
    }

    // 2. Capture Full HD screenshot (+ real cursor X/Y + 2K physical size) + Windows window list + Win32 controls in parallel
    const useMetaFetcher =
      typeof customDeps?.fetchScreenshotWithMeta === 'function' ||
      (!customDeps?.fetchScreenshot && typeof deps.fetchScreenshotWithMeta === 'function');
    const [shotMetaOrUrl, winRes, ctrlRes] = await Promise.all([
      useMetaFetcher
        ? deps.fetchScreenshotWithMeta!(true, 4500, { maxSide: timings.maxSide, quality: timings.quality })
        : deps.fetchScreenshot(true, 4500, { maxSide: timings.maxSide, quality: timings.quality }),
      deps.getBridgeJson('/windows', 1800),
      deps
        .getBridgeJson('/windows/controls', 1200)
        .catch(() => ({ ok: false, controls: [], rememberedHints: [] })),
    ]);

    const shotMeta: DesktopScreenshotMeta | null =
      typeof shotMetaOrUrl === 'string'
        ? { dataUrl: shotMetaOrUrl }
        : shotMetaOrUrl && typeof shotMetaOrUrl === 'object' && shotMetaOrUrl.dataUrl
        ? shotMetaOrUrl
        : null;
    const hdImg = shotMeta?.dataUrl || null;
    const cursorPos =
      shotMeta && typeof shotMeta.cursorX === 'number' && shotMeta.cursorX >= 0 && typeof shotMeta.cursorY === 'number' && shotMeta.cursorY >= 0
        ? {
            x: shotMeta.cursorX,
            y: shotMeta.cursorY,
            screenW: shotMeta.width,
            screenH: shotMeta.height,
          }
        : undefined;

    if (!hdImg) {
      consecutiveFailures++;
      if (consecutiveFailures >= 3) {
        commit({ status: 'paused', pauseReason: 'Cattura schermo HD non raggiungibile.' });
        return {
          ok: false,
          status: 'paused',
          stepsExecuted: stepsInThisBurst,
          summary: 'Connessione cattura schermo interrotta.',
          userMessage: 'Non riesco a catturare lo schermo Windows adesso. Verifica che Ponte e-Bridge sia attivo.',
          checkpoint: { ...cp },
        };
      }
      await deps.sleep(500);
      continue;
    }

    callbacks.onFrame?.(hdImg);
    const griddedImg = await deps.renderGrid(hdImg);

    const openWindows = Array.isArray(winRes.windows)
      ? (winRes.windows as Array<{
          title?: string;
          className?: string;
          processName?: string;
          minimized?: boolean;
          isForeground?: boolean;
          isSelf?: boolean;
        }>)
          .filter((w) => !w.isSelf)
          .slice(0, 20)
          .map((w) => ({
            title: w.title || '',
            app:
              w.className === 'CabinetWClass' || w.className === 'ExploreWClass'
                ? 'Esplora file'
                : w.processName || w.className || '',
            state: w.minimized ? 'ridotta_a_icona' : w.isForeground ? 'primo_piano' : 'visibile',
          }))
      : [];

    const foregroundWindow =
      winRes.foreground && typeof winRes.foreground === 'object'
        ? (winRes.foreground as {
            title?: string;
            processName?: string;
            isExcel?: boolean;
            isDesktopExcel?: boolean;
            isBrowser?: boolean;
          })
        : undefined;

    const foregroundControls: ForegroundControlBox[] = Array.isArray(ctrlRes.controls)
      ? (ctrlRes.controls as ForegroundControlBox[]).slice(0, 40)
      : [];
    const rememberedHints: Array<{ label?: string; x?: number; y?: number; note?: string }> = Array.isArray(
      ctrlRes.rememberedHints
    )
      ? (ctrlRes.rememberedHints as Array<{ label?: string; x?: number; y?: number; note?: string }>).slice(0, 20)
      : [];

    // 3. Query Enterprise HD Step Planner (/api/agent-step)
    const nextStepNum = cp.stepCount + 1;
    // Server enforces an 18s fast-fallback race to minimal thinking (~2-5s/step),
    // so give the HTTP socket 70s to never prematurely abort a valid in-flight plan.
    const timeoutMs = 70000;

    const stepResp = await deps.requestAgentStep(
      {
        imageBase64: griddedImg,
        mimeType: 'image/jpeg',
        goal: cp.goal,
        details: cp.details,
        stepNumber: nextStepNum,
        maxSteps: cp.maxSteps,
        speedMode: cp.speedMode,
        controlMode: cp.controlMode,
        requireSaveConfirm: cp.requireSaveConfirm,
        scratchpad: cp.scratchpad,
        openWindows,
        foregroundWindow,
        foregroundControls,
        rememberedHints,
        queueState: cp.queueState || [],
        stuckCount: consecutiveNoChange,
        episodicMemory: cp.episodicMemory || [],
        lastReadBack: cp.lastReadBack || '',
        lastFileContent: cp.lastFileContent || '',
        cursorPos,
        recentHistory: cp.recentHistory.slice(-10),
        lastStepFeedback: cp.lastStepFeedback,
        userNote: pendingUserNote,
      },
      timeoutMs
    );

    if (!stepResp.ok || !stepResp.data) {
      cp.lastStepFeedback = stepResp.error || 'Errore di connessione al server AI.';
      callbacks.onActionLog({
        ok: false,
        toolName: 'agent_step',
        label: `Tentativo ${consecutiveFailures + 1}/3 — ${cp.lastStepFeedback}`,
      });
      consecutiveFailures++;
      if (consecutiveFailures >= 3) {
        const reasonText = cp.lastStepFeedback || 'Errore di connessione al server AI.';
        commit({ status: 'paused', pauseReason: reasonText, progressSummary: reasonText });
        return {
          ok: false,
          status: 'paused',
          stepsExecuted: stepsInThisBurst,
          summary: reasonText,
          userMessage: `Mi sono fermato perché il server AI ha risposto con un errore (${reasonText.slice(0, 110)}). Riprova tra un attimo.`,
          checkpoint: { ...cp },
        };
      }
      await deps.sleep(750);
      continue;
    }

    const plan = stepResp.data;
    consecutiveFailures = 0;
    pendingUserNote = '';

    // Persist updated scratchpad, queueState, activeSkills & progress immediately
    cp.stepCount = nextStepNum;
    stepsInThisBurst++;
    if (plan.scratchpad) cp.scratchpad = plan.scratchpad;
    if (plan.progressSummary) cp.progressSummary = plan.progressSummary;
    if (Array.isArray(plan.queueState) && plan.queueState.length > 0) {
      cp.queueState = plan.queueState;
    }
    if (Array.isArray(plan.activeSkills) && plan.activeSkills.length > 0) {
      cp.activeSkills = plan.activeSkills;
    }

    // 4. Client-side Anti-Premature-Done Guard for Multi-File Autonomous Queue
    const pendingInQueue = (cp.queueState || []).filter(
      (q) => q.status === 'pending' || q.status === 'active'
    );
    if (plan.status === 'done' && pendingInQueue.length > 0) {
      const nextItem = pendingInQueue[0];
      cp.lastStepFeedback = `CODA MULTI-FILE NON TERMINATA: resta ancora "${nextItem.name}" (${pendingInQueue.length} file rimanenti). Apri subito "${nextItem.name}" e continua autonomamente!`;
      commit({
        progressSummary: `File completato — passo automaticamente a "${nextItem.name}"`,
      });
      callbacks.onActionLog({
        ok: true,
        toolName: 'queue_orchestrator',
        label: `Avvio automatico file successivo in coda: ${nextItem.name}`,
      });
      continue;
    }

    // 5. Handle terminal or pause statuses returned by the Brain
    if (plan.status === 'done') {
      const msg = plan.userMessage || 'Fatto! Tutto verificato e completato al 100%.';
      commit({ status: 'completed', pauseReason: '', progressSummary: plan.progressSummary || msg });
      callbacks.onActionLog({ ok: true, toolName: 'run_autonomous_task', label: `Completato: ${msg}` });
      return {
        ok: true,
        status: 'completed',
        stepsExecuted: stepsInThisBurst,
        summary: plan.progressSummary || msg,
        userMessage: msg,
        checkpoint: { ...cp },
      };
    }

    if (plan.status === 'needs_user_confirmation') {
      const msg = plan.userMessage || 'Ho completato le modifiche: dimmi "ok continua" per salvare o proseguire.';
      commit({ status: 'awaiting_confirm', pauseReason: msg });
      callbacks.onActionLog({ ok: true, toolName: 'run_autonomous_task', label: `In attesa conferma: ${msg}` });
      return {
        ok: true,
        status: 'awaiting_confirm',
        stepsExecuted: stepsInThisBurst,
        summary: plan.progressSummary || msg,
        userMessage: msg,
        checkpoint: { ...cp },
      };
    }

    if (plan.status === 'blocked') {
      const msg = plan.userMessage || 'Mi sono fermato su un ostacolo. Dimmi come preferisci procedere.';
      commit({ status: 'blocked', pauseReason: msg });
      callbacks.onActionLog({ ok: false, toolName: 'run_autonomous_task', label: `Fermato: ${msg}` });
      return {
        ok: false,
        status: 'blocked',
        stepsExecuted: stepsInThisBurst,
        summary: msg,
        userMessage: msg,
        checkpoint: { ...cp },
      };
    }

    if (plan.status === 'wait_and_retry' && (!plan.actions || plan.actions.length === 0)) {
      commit({ progressSummary: plan.progressSummary || 'Attendo caricamento schermo e riparto da solo...' });
      const settleRes = await waitUntilScreenSettled(
        hdImg,
        { expectChange: false, maxWaitMs: 8000, shouldStopOrPause: callbacks.shouldStopOrPause },
        deps
      );
      if (settleRes.interrupted) {
        commit({ status: 'paused', pauseReason: 'In pausa durante attesa caricamento.' });
        return {
          ok: true,
          status: 'paused',
          stepsExecuted: stepsInThisBurst,
          summary: cp.progressSummary,
          userMessage: 'Ok, messo in pausa mentre attendevo il caricamento.',
          checkpoint: { ...cp },
        };
      }
      cp.lastStepFeedback = `Attesa intelligente completata (${settleRes.waitedMs}ms, stabile=${settleRes.settled ? 'SÌ' : 'NO'}) — schermata pronta.`;
      commit();
      continue;
    }

    // 6. Execute planned atomic action(s) on Windows
    const actions = Array.isArray(plan.actions) ? plan.actions : [];
    if (actions.length === 0) {
      await deps.sleep(350);
      continue;
    }

    commit({ progressSummary: plan.progressSummary || `Step ${cp.stepCount}: ${actions[0].label}` });

    const stepDetails: string[] = [];
    let allOk = true;
    let lastTypingAction: AgentActionItem | null = null;
    let latestReadBack = '';
    let hadWaitOrReadOnly = true;

    for (let i = 0; i < actions.length; i++) {
      const midSignal = callbacks.shouldStopOrPause();
      if (midSignal === 'pause' || midSignal === 'stop') {
        commit({
          status: 'paused',
          pauseReason:
            midSignal === 'stop'
              ? 'Fermato (ESC). Checkpoint salvato.'
              : 'Messo in pausa tra due azioni — pronto a riprendere.',
        });
        return {
          ok: true,
          status: 'paused',
          stepsExecuted: stepsInThisBurst,
          summary: cp.progressSummary,
          userMessage: 'Ok, mi sono fermato salvando il punto esatto. Dimmi "continua" per riprendere!',
          checkpoint: { ...cp },
        };
      }

      const act = actions[i];
      if (
        act.type !== 'wait' &&
        act.type !== 'wait_until_settled' &&
        act.type !== 'read_selection' &&
        act.type !== 'list_local_files' &&
        act.type !== 'read_local_file' &&
        act.type !== 'excel_com_read'
      ) {
        hadWaitOrReadOnly = false;
      }
      if (
        act.type === 'excel_set_cell' ||
        act.type === 'zoom_set_cell' ||
        act.type === 'click_and_type' ||
        act.type === 'type_text'
      ) {
        lastTypingAction = act;
      }

      const res = await executeSingleAgentAction(act, cp.speedMode, hdImg, callbacks, deps);
      if (!res.ok) allOk = false;
      if (typeof res.readBackText === 'string') {
        latestReadBack = res.readBackText;
      }
      if (typeof res.fileContentText === 'string' && res.fileContentText.length > 0) {
        cp.lastFileContent = res.fileContentText.slice(0, 4000);
      }
      stepDetails.push(`${res.ok ? 'OK' : 'ERR'}: ${res.detail}`);
      callbacks.onActionLog({
        ok: res.ok,
        toolName: act.type,
        label: `[Step ${cp.stepCount}] ${res.detail}`,
      });

      if (res.settledInfo?.interrupted) {
        commit({ status: 'paused', pauseReason: 'In pausa durante attesa schermata.' });
        return {
          ok: true,
          status: 'paused',
          stepsExecuted: stepsInThisBurst,
          summary: cp.progressSummary,
          userMessage: 'Ok, messo in pausa. Dimmi "continua" per riprendere!',
          checkpoint: { ...cp },
        };
      }

      if (i < actions.length - 1) {
        await deps.sleep(timings.betweenActionsMs);
      }
    }

    if (latestReadBack !== '') {
      cp.lastReadBack = latestReadBack;
    }

    // 7. Post-step visual diff verification + Auto-Unicode retry if clipboard paste failed in RDP!
    await deps.sleep(timings.postStepWaitMs);
    let afterImg = await deps.fetchScreenshot(false, 2500);
    let diff = await deps.computeDiff(hdImg, afterImg);

    if (
      !diff.changed &&
      actions.length === 1 &&
      lastTypingAction &&
      !lastTypingAction.useUnicode &&
      (lastTypingAction.type === 'excel_set_cell' ||
        lastTypingAction.type === 'zoom_set_cell' ||
        lastTypingAction.type === 'click_and_type')
    ) {
      const retryAct: AgentActionItem = { ...lastTypingAction, useUnicode: true };
      const retryRes = await executeSingleAgentAction(retryAct, cp.speedMode, hdImg, callbacks, deps);
      callbacks.onActionLog({
        ok: retryRes.ok,
        toolName: `${retryAct.type}_unicode`,
        label: `[Retry Unicode RDP] ${retryRes.detail}`,
      });
      await deps.sleep(timings.postStepWaitMs);
      afterImg = await deps.fetchScreenshot(false, 2500);
      diff = await deps.computeDiff(hdImg, afterImg);
      stepDetails.push(`AUTO-RETRY UNICODE: ${retryRes.ok ? 'OK' : 'ERR'} (Δ${diff.changePercent}%)`);
    }

    if (afterImg) {
      callbacks.onFrame?.(afterImg);
    }

    if (!diff.changed && !hadWaitOrReadOnly) {
      consecutiveNoChange++;
      const lesson = `Step ${cp.stepCount} (${actions.map((a) => `${a.type}:${a.label}`).join(', ')}) ha prodotto Δ0% senza effetto — cambia strategia (zoom_click / manage_window / useUnicode / wait_until_settled)!`;
      cp.episodicMemory = [...(cp.episodicMemory || []).slice(-7), lesson];
    } else {
      consecutiveNoChange = 0;
    }

    const feedbackLine = `Step ${cp.stepCount}: ${stepDetails.join(' | ')} (Schermo cambiato: ${diff.changed ? 'SÌ' : 'NO'}, Δ${diff.changePercent}%)${
      consecutiveNoChange >= 2
        ? ' — REFLEXION ATTIVA: 2+ step senza cambio visivo! Cambia subito strategia (zoom_click, read_selection, manage_window focus o useUnicode=true)!'
        : ''
    }`;

    cp.lastStepFeedback = feedbackLine;
    cp.recentHistory = [...cp.recentHistory.slice(-14), feedbackLine];
    commit();

    if (!allOk && consecutiveNoChange >= 4) {
      const msg = 'Lo schermo non risponde agli ultimi tentativi: mi sono fermato al punto salvato.';
      commit({ status: 'paused', pauseReason: msg });
      return {
        ok: false,
        status: 'paused',
        stepsExecuted: stepsInThisBurst,
        summary: msg,
        userMessage: msg,
        checkpoint: { ...cp },
      };
    }
  }

  // Reached maxSteps chunk limit cleanly (huge file / many files): save full checkpoint for seamless continuation!
  const chunkMsg = `Ho completato ${stepsInThisBurst} passaggi e salvato il punto esatto. Dimmi "continua" per proseguire col resto della coda!`;
  commit({
    status: 'paused',
    maxSteps: cp.stepCount + 45,
    pauseReason: 'Limite blocco step raggiunto — checkpoint salvato per continuare.',
  });
  return {
    ok: true,
    status: 'paused',
    stepsExecuted: stepsInThisBurst,
    summary: cp.progressSummary || chunkMsg,
    userMessage: chunkMsg,
    checkpoint: { ...cp },
  };
}
