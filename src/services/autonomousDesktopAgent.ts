import { recoverRdpSession } from './rdpRecovery';
import { openDesktopApps, parseAppOrder } from './desktopAppSequence';
import { draftCompany, holesCompany, parseEbridgeOrder, tabelloneCompany } from '../utils/ebridgeMap';
import { readCompanies, runEbridgeOrder } from './ebridgeRunner';
import { readCompanySheet, savedSheetLink, writeCompanySheet } from './companySheet';
import { Fermata } from './ebridgeScreen';
import { browserRecipe } from '../utils/browserRecipes';
import { compareXmlInvoice, invoiceQueuePage, mergeInvoiceQueue, type XmlInvoiceHeader } from '../utils/invoiceWorkflow';
import { ControlMode, RdpSpeed } from '../types/invoice';
import { AgentQueueItem, AgentTaskStep, ForegroundControlBox, ForegroundWindowRect } from '../utils/agentSkills';
import { formatFieldMapForModel, normalizeLabel, valuesMatch, type WindowFieldMap } from '../utils/fieldMap';
import { CropBoundsNorm, mapCropLocalToGlobal } from '../utils/microZoomMath';
import { resolveApiUrl } from './apiConfig';
import { compareInvoice, fillFields, readFormInFront, type FormIo } from './formRunner';
import { AiLearnedInsightInput, LearnedPromptHint, uiLearningMemory } from './uiLearningMemory';
import {
  computeScreenDiffPercent,
  DesktopScreenshotMeta,
  fetchDesktopScreenshot,
  fetchDesktopScreenshotWithMeta,
  getBridgeJson,
  postBridgeAction,
  readRemoteWindowFieldsByVision,
  renderCoordinateGridOnImage,
  renderMicroZoomGridOnImage,
} from './desktopBridgeClient';

const CHECKPOINT_STORAGE_KEY = 'ponte_autonomous_checkpoint_v1';

/**
 * Labels whose click must never be repeated automatically: firing them twice posts, pays,
 * sends or deletes twice. Deliberately generous — a wrongly blocked retry costs one extra
 * planner step, a wrongly repeated click costs a duplicated accounting entry. "ok" and "sì"
 * are here because they are the buttons that confirm a destructive dialog.
 */
const IRREVERSIBLE_LABEL_PATTERN =
  /(salva|registra|conferma|invia|\binvio\b|spedisci|trasmett|paga|elimina|cancella|cestin|rimuovi|svuota|azzera|storna|annulla|contabilizza|emetti|scarta|approva|firma|protocoll|procedi|\bavanti\b|\bok\b|\byes\b|\bsend\b|\bdelete\b|chiudi esercizio|stampa definitiva)/i;

/** Bare confirm buttons: these are what a destructive dialog asks you to press. */
const CONFIRM_ONLY_LABELS = new Set(['sì', 'si', 'yes', 'ok', 'conferma', 'accetta', 'procedi']);

/** True when clicking this label a second time could post, pay, send or delete twice. */
export function isIrreversibleLabel(label: string | undefined): boolean {
  const normalized = (label || '').trim().toLowerCase();
  if (!normalized) return false;
  // JS \b is ASCII-only, so \bsì\b never matches the accented "Sì" — compare the whole label instead.
  if (CONFIRM_ONLY_LABELS.has(normalized)) return true;
  return IRREVERSIBLE_LABEL_PATTERN.test(normalized);
}

/**
 * Set-of-Marks grounding (the control-annotation step of Microsoft UFO2): the planner names a
 * control id from the OS accessibility list and we click its exact center, instead of the model
 * estimating pixel coordinates from the screenshot. Picking an id is a far easier task for a
 * vision model than regressing coordinates, and the OS rect is ground truth.
 */
export function resolveControlTarget(
  act: AgentActionItem,
  controls: ForegroundControlBox[]
): { action: AgentActionItem; error?: string } {
  if (!act.targetId) return { action: snapToControl(act, controls) };
  const wanted = String(act.targetId).trim().toLowerCase();
  const ctrl = controls.find((c) => String(c.id).toLowerCase() === wanted);
  if (!ctrl) {
    return { action: act, error: `Controllo "${act.targetId}" non presente nella lista di questo step: usa x,y dallo screenshot.` };
  }
  if (ctrl.enabled === false) {
    return { action: act, error: `Controllo "${act.targetId}" (${ctrl.text || ctrl.className}) è disattivato: un click non avrebbe effetto.` };
  }
  return {
    action: {
      ...act,
      x: ctrl.x,
      y: ctrl.y,
      // The OS rect is already exact, so the extra Micro-Zoom vision round-trip is pure latency.
      type: act.type === 'zoom_click' ? 'click' : act.type,
      label: isIrreversibleLabel(ctrl.text) ? ctrl.text : act.label || ctrl.text || ctrl.className,
    },
  };
}

const CLICKABLE = /button|edit|combo|check|radio|link|menuitem|tabitem|listitem|treeitem/i;
const SNAP_ACTIONS = new Set(['click', 'zoom_click', 'click_and_type', 'hover']);
const words = (s: string) => normalizeLabel(s).split(' ').filter((w) => w.length > 1);

/**
 * The model's x,y come from looking at a picture; Windows knows the real boxes. When the point clearly means
 * one of them, use that box. Otherwise the action is returned as is (and gets a micro-zoom check later).
 */
export function snapToControl(act: AgentActionItem, controls: ForegroundControlBox[]): AgentActionItem {
  if (!SNAP_ACTIONS.has(act.type) || typeof act.x !== 'number' || typeof act.y !== 'number') return act;
  const { x, y } = act;
  const typing = act.type === 'click_and_type';
  // Distance from the point to the edge of the box: 0 = inside.
  const gap = (c: ForegroundControlBox) => Math.hypot(Math.max(0, Math.abs(x - c.x) - c.w / 2), Math.max(0, Math.abs(y - c.y) - c.h / 2));
  const boxes = controls.filter(
    (c) =>
      c.enabled !== false && c.h <= 80 && c.w <= 500 &&
      (typing ? /edit|combo/i : CLICKABLE).test(c.className) &&
      // Never turn a harmless click into a Save or a Delete.
      (!isIrreversibleLabel(c.text) || isIrreversibleLabel(act.label))
  );
  const wanted = new Set(words(act.label));
  // The text of a classic Win32 box ("c12") is its value, not its name.
  const score = (c: ForegroundControlBox) => {
    const own = typing && !/^u/i.test(c.id) ? [] : words(c.text);
    return own.length && own.every((w) => wanted.has(w)) ? own.length : 0;
  };
  const near = boxes.filter((c) => gap(c) <= 60 && score(c) > 0).sort((a, b) => score(b) - score(a) || gap(a) - gap(b));
  const inside = boxes.filter((c) => gap(c) === 0).sort((a, b) => a.w * a.h - b.w * b.h);
  const edge = boxes.filter((c) => gap(c) <= 14).sort((a, b) => gap(a) - gap(b));
  const hit = near[0] || inside[0] || (typing ? edge[0] : undefined);
  if (!hit) return act;
  return { ...act, targetId: hit.id, x: hit.x, y: hit.y, type: act.type === 'zoom_click' ? 'click' : act.type };
}

type WindowSnapshot = { hwnd?: number; title?: string; processName?: string; rect?: ForegroundWindowRect };

function sameWindow(before?: WindowSnapshot, now?: WindowSnapshot) {
  return Boolean(before && now && before.title === now.title && before.processName === now.processName &&
    before.hwnd === now.hwnd && JSON.stringify(before.rect) === JSON.stringify(now.rect));
}

/** The two visible window titles identify this workstation. Ambiguity is left to the visual planner. */
function nextLayoutAction(windows: Array<{ title: string; app: string }>, attempted: Set<string>): AgentActionItem | undefined {
  const sources = windows.filter(w => /^(chrome|msedge|firefox)\.exe$/i.test(w.app) && /agenzia.*entrate|fatture e corrispettivi/i.test(w.title));
  const remote = windows.filter(w => w.app.toLowerCase() === 'mstsc.exe');
  if (sources.length !== 1 || remote.length !== 1) return;
  for (const [win, side] of [[sources[0], 'snap_left'], [remote[0], 'snap_right']] as const) {
    if (!win.title || attempted.has(win.title)) continue;
    attempted.add(win.title);
    return { type: 'manage_window', windowAction: side, target: win.title, label: 'Affianca ' + win.title };
  }
}

/** Actions that only read: if one of these fails the screen is untouched, so the batch may go on. */
const READ_ONLY_ACTION_TYPES = new Set([
  'read_selection',
  'list_local_files',
  'read_local_file',
  'read_window_fields',
  'compare_invoice_xml',
  'excel_com_read',
  'wait',
  'wait_until_settled',
]);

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
  taskPlan?: AgentTaskStep[];
  stuckCount?: number;
  episodicMemory?: string[];
  lastReadBack?: string;
  lastFileContent?: string;
  activeSkills?: string[];
  continuousLoop?: boolean;
  invoiceCompanyVat?: string;
  pendingInvoiceWrite?: { id: string; label: string };
  mustRereadRdpInvoice?: boolean;
  pendingSaveTarget?: { x: number; y: number; label: string } | null;
}

export interface AgentActionItem {
  type:
    | 'list_local_files'
    | 'read_local_file'
    | 'read_window_fields'
    | 'compare_invoice'
    | 'fill_fields'
    | 'compare_invoice_xml'
    | 'browser_search'
    | 'youtube_fullscreen'
    | 'type_secret'
    | 'excel_com_read'
    | 'excel_com_write'
    | 'tab_fill'
    | 'zoom_click'
    | 'zoom_set_cell'
    | 'excel_set_cell'
    | 'click_and_type'
    | 'click'
    | 'hover'
    | 'drag'
    | 'read_selection'
    | 'wait_until_settled'
    | 'type_text'
    | 'press_keys'
    | 'key_sequence'
    | 'scroll'
    | 'manage_window'
    | 'remember_location'
    | 'open_app'
    | 'wait';
  label: string;
  /** Id of a control from this step's UIA/Win32 list (e.g. "c3"): its exact center replaces x,y. */
  targetId?: string;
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
  tripleClick?: boolean;
  rightClick?: boolean;
  keys?: string[];
  steps?: Array<{
    keys?: string[];
    text?: string;
    repeat?: number;
    waitMs?: number;
  }>;
  repeat?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  amount?: number;
  windowAction?: 'focus' | 'maximize' | 'minimize' | 'close' | 'snap_left' | 'snap_right';
  target?: string;
  /** type_secret: which saved credential to type (the value never reaches the AI). */
  secret?: AgentSecretName;
  closeAll?: boolean;
  note?: string;
  waitMs?: number;
  maxWaitMs?: number;
  expectChange?: boolean;
  useUnicode?: boolean;
  folder?: string;
  pattern?: string;
  filePath?: string;
  bodyNumber?: number;
  writesInvoice?: boolean;
  sheetName?: string;
  updates?: Array<{ cell: string; value: string }>;
  save?: boolean;
  /** compare_invoice: AdE values read from the page (same keys as the XML), when there is no file. */
  expected?: Record<string, unknown>;
  numero?: string;
  /** compare_invoice on: purchase ("passiva") or sale ("attiva"). */
  invoiceDirection?: 'passiva' | 'attiva';
  /** compare_invoice: false = report only, type nothing. */
  fix?: boolean;
  fields?: Array<{
    text: string;
    /** fill_fields: which box, by id from the last read or by its label. */
    fieldId?: string;
    label?: string;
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
  taskPlan?: AgentTaskStep[];
  activeSkills?: string[];
  learnedInsights?: AiLearnedInsightInput[];
  finalAuditPassed: boolean;
  sourceEndEvidence?: string;
  verifiedAbsentId?: string;
  userMessage: string;
  actions: AgentActionItem[];
  /** Which AI provider actually answered this step ('gemini' normally, 'claude' only on automatic fallback). */
  plannerProvider?: 'gemini' | 'claude' | 'openai-compat';
}

export type AgentSecretName = 'ade_user' | 'ade_password' | 'ade_pin';
export const AGENT_SECRET_NAMES: AgentSecretName[] = ['ade_user', 'ade_password', 'ade_pin'];

export interface AutonomousRunCallbacks {
  shouldStopOrPause: () => 'none' | 'pause' | 'stop';
  /** Aborted immediately when the user clicks Pause or Stop so in-flight AI/bridge calls and sleeps cancel in 0ms. */
  abortSignal?: AbortSignal;
  /** Saved credentials, typed by type_secret on the client only: never put in the prompt or logs. */
  getSecret?: (name: AgentSecretName) => string;
  approvedSaveOnce?: boolean;
  getRequireSaveConfirm?: () => boolean;
  onCheckpointUpdate: (checkpoint: AutonomousTaskCheckpoint) => void;
  onActionLog: (entry: { ok: boolean; toolName: string; label: string }) => void;
  onTargetLocated?: (target: { x: number; y: number; label: string; ok: boolean }) => void;
  onFrame?: (dataUrl: string) => void;
  onLearningUpdate?: (info: { added: number; appName: string; detail: string }) => void;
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
  /** One vision call that reads the fields of a Remote Desktop window. */
  readVision: FormIo['readVision'];
  pollIntervalMs: number;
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
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

function defaultSleep(ms: number, abortSignal?: AbortSignal): Promise<void> {
  if (abortSignal?.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      resolve();
    };
    const timer = globalThis.setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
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
      queueState: Array.isArray(parsed.queueState) ? parsed.queueState : [],
      stuckCount: Number(parsed.stuckCount || 0),
      episodicMemory: Array.isArray(parsed.episodicMemory) ? parsed.episodicMemory.slice(-8) : [],
      lastReadBack: String(parsed.lastReadBack || ''),
      lastFileContent: String(parsed.lastFileContent || ''),
      activeSkills: Array.isArray(parsed.activeSkills) ? parsed.activeSkills : [],
      taskPlan: Array.isArray(parsed.taskPlan) ? parsed.taskPlan : undefined,
      continuousLoop: Boolean(parsed.continuousLoop),
      invoiceCompanyVat: typeof parsed.invoiceCompanyVat === 'string' ? parsed.invoiceCompanyVat : undefined,
      mustRereadRdpInvoice: parsed.mustRereadRdpInvoice === true,
      pendingInvoiceWrite: typeof parsed.pendingInvoiceWrite?.id === 'string' ? parsed.pendingInvoiceWrite : undefined,
      pendingSaveTarget:
        parsed.pendingSaveTarget &&
        typeof parsed.pendingSaveTarget.x === 'number' &&
        typeof parsed.pendingSaveTarget.y === 'number'
          ? {
              x: parsed.pendingSaveTarget.x,
              y: parsed.pendingSaveTarget.y,
              label: String(parsed.pendingSaveTarget.label || 'Pulsante Salva'),
            }
          : null,
    };
  } catch {
    return null;
  }
}

function parseScratchpadTaskPlan(scratchpad: string | undefined): AgentTaskStep[] | undefined {
  if (!scratchpad) return undefined;
  const match = scratchpad.match(/\[PIANO\]\s*([^|\n]+)/i);
  if (!match) return undefined;
  const segment = match[1].trim();
  const re = /(\d+)\.\s*([✓✔→✗✘]|->)?\s*([^0-9]+?)(?=(?:\s+\d+\.|$))/g;
  const steps: AgentTaskStep[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(segment)) !== null) {
    const idx = m[1];
    const marker = (m[2] || '').trim();
    const title = (m[3] || '').trim().replace(/[;,]+$/, '').trim();
    if (!title) continue;
    const status: AgentTaskStep['status'] =
      marker === '✓' || marker === '✔'
        ? 'done'
        : marker === '→' || marker === '->'
        ? 'active'
        : marker === '✗' || marker === '✘'
        ? 'failed'
        : 'pending';
    steps.push({ id: `s${idx}`, title, status });
  }
  return steps.length > 0 ? steps : undefined;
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
  timeoutMs: number,
  abortSignal?: AbortSignal
): Promise<{ ok: boolean; data?: AgentStepApiResponse; error?: string }> {
  if (abortSignal?.aborted) {
    return { ok: false, error: 'Operazione interrotta dall’utente.' };
  }
  const linked = createLinkedAbort(timeoutMs, abortSignal);
  try {
    const resp = await fetch(resolveApiUrl('/api/agent-step'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: linked.signal,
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
    if (abortSignal?.aborted) {
      return { ok: false, error: 'Operazione interrotta dall’utente.' };
    }
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || /aborted/i.test(err.message));
    return {
      ok: false,
      error: isAbort
        ? 'Timeout richiesta al server AI (nessuna risposta entro il limite)'
        : `Errore rete pianificatore: ${err instanceof Error ? err.message : 'errore di rete'}`,
    };
  } finally {
    linked.cleanup();
  }
}

async function defaultRequestMicroZoomLocate(
  payload: {
    imageBase64: string;
    mimeType: string;
    targetDescription: string;
    bounds: CropBoundsNorm;
  },
  abortSignal?: AbortSignal
): Promise<{ found: boolean; x: number; y: number; confidence: number; matchedLabel?: string } | null> {
  if (abortSignal?.aborted) return null;
  const linked = createLinkedAbort(18000, abortSignal);
  try {
    const resp = await fetch(resolveApiUrl('/api/micro-zoom-locate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: linked.signal,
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
    linked.cleanup();
  }
}

function createDefaultDeps(abortSignal?: AbortSignal): AutonomousEngineDeps {
  return {
    sleep: (ms) => defaultSleep(ms, abortSignal),
    fetchScreenshot: (hd, timeoutMs, opts) => fetchDesktopScreenshot(hd, timeoutMs, opts, abortSignal),
    fetchScreenshotWithMeta: (hd, timeoutMs, opts) =>
      fetchDesktopScreenshotWithMeta(hd, timeoutMs, opts, abortSignal),
    getBridgeJson: (path, timeoutMs) => getBridgeJson(path, timeoutMs, abortSignal),
    postBridgeAction: (path, payload, timeoutMs) =>
      postBridgeAction(path, payload, timeoutMs, abortSignal),
    renderGrid: renderCoordinateGridOnImage,
    renderMicroZoomGrid: renderMicroZoomGridOnImage,
    computeDiff: computeScreenDiffPercent,
    requestAgentStep: (payload, timeoutMs) => defaultRequestAgentStep(payload, timeoutMs, abortSignal),
    requestMicroZoomLocate: (payload) => defaultRequestMicroZoomLocate(payload, abortSignal),
    saveCheckpoint: saveAutonomousCheckpoint,
    readVision: readRemoteWindowFieldsByVision,
    pollIntervalMs: 220,
  };
}

function getSpeedTimings(speed: RdpSpeed) {
  if (speed === 'safe') {
    return {
      maxSide: 1536,
      quality: 82,
      betweenActionsMs: 140,
      postStepWaitMs: 260,
      fastKeyPostStepMs: 150,
      clickSettleMs: 135,
    };
  }
  if (speed === 'fast') {
    return {
      maxSide: 1152,
      quality: 74,
      betweenActionsMs: 40,
      postStepWaitMs: 140,
      fastKeyPostStepMs: 80,
      clickSettleMs: 50,
    };
  }
  return {
    maxSide: 1280,
    quality: 78,
    betweenActionsMs: 75,
    postStepWaitMs: 185,
    fastKeyPostStepMs: 105,
    clickSettleMs: 80,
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
  const pollMs = Math.max(10, deps.pollIntervalMs || 220);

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

    const afterSleepSig = options.shouldStopOrPause();
    if (afterSleepSig === 'pause' || afterSleepSig === 'stop') {
      return { settled: false, sawChange, waitedMs: elapsed, interrupted: true, lastFrame };
    }

    const current = await deps.fetchScreenshot(false, 2500);
    if (options.shouldStopOrPause() !== 'none') {
      return { settled: false, sawChange, waitedMs: elapsed, interrupted: true, lastFrame };
    }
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
): Promise<{ x: number; y: number; zoomed: boolean; confidence: number; absent?: boolean }> {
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
    // The zoomed picture was read and the target is not there (as opposed to: the check was not available).
    absent: Boolean(located && !located.found),
  };
}

function simpleLabelKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9àèéìòù]+/gi, ' ')
    .trim();
}

/**
 * shortcut: trusts a remembered click spot only when the model's OWN fresh guess already
 * landed within 15/1000 of it (both agree) AND it was confirmed right 3+ times with zero
 * misses (confidence>=90) — skips the extra micro-zoom vision round-trip in that narrow case.
 * Upgrade: replace with a real crop-match (compare actual pixels, not just coordinates) if
 * this coordinate-only heuristic ever causes a wrong click in practice.
 */
function findTrustedHintNear(
  label: string,
  coarseX: number,
  coarseY: number,
  hints: LearnedPromptHint[]
): LearnedPromptHint | null {
  const key = simpleLabelKey(label);
  if (!key) return null;
  for (const hint of hints) {
    if (hint.confidence < 90 || hint.hits < 3) continue;
    if (typeof hint.x !== 'number' || typeof hint.y !== 'number') continue;
    if (simpleLabelKey(hint.label) !== key) continue;
    const dist = Math.hypot(hint.x - coarseX, hint.y - coarseY);
    if (dist <= 15) return hint;
  }
  return null;
}

interface ActionExecutionResult {
  ok: boolean;
  detail: string;
  usedUnicode?: boolean;
  visuallyLocated?: boolean;
  readBackText?: string;
  fileContentText?: string;
  hoveredTarget?: { x: number; y: number; label: string };
  resolvedCoords?: { x: number; y: number };
  /** Form map read by this action: the ids the model will use next. */
  formMap?: WindowFieldMap;
  settledInfo?: { settled: boolean; sawChange: boolean; waitedMs: number; interrupted: boolean };
}

/** A point given by Windows, or read from the form itself, needs no second look. */
function isExactPoint(action: AgentActionItem, form?: WindowFieldMap): boolean {
  return Boolean(action.targetId) || Boolean(form?.fields.some((f) => Math.abs(f.x - action.x!) <= 4 && Math.abs(f.y - action.y!) <= 4));
}

async function executeSingleAgentAction(
  action: AgentActionItem,
  speedMode: RdpSpeed,
  baselineFrame: string | null,
  callbacks: AutonomousRunCallbacks,
  deps: AutonomousEngineDeps,
  trustedHints: LearnedPromptHint[] = [],
  lastFormMap?: WindowFieldMap,
  invoiceCompanyVat?: string
): Promise<ActionExecutionResult> {
  const timings = getSpeedTimings(speedMode);
  const label = action.label || action.type;
  if (['click','click_and_type','zoom_click','zoom_set_cell','hover','type_secret','remember_location'].includes(action.type) &&
      ![action.x, action.y].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1000)) {
    return { ok: false, detail: 'Coordinate assenti o fuori schermo: rileggi il bersaglio.' };
  }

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

  if (action.type === 'read_local_file' || action.type === 'compare_invoice_xml') {
    const filePath = String(action.filePath || action.target || '').trim();
    const res = await deps.postBridgeAction(
      '/files/read',
      {
        filePath,
        bodyNumber: action.bodyNumber,
        sheetName: action.sheetName || '',
        maxRows: 120,
      },
      7000
    );
    if (res.ok) {
      if (action.type === 'compare_invoice_xml') {
        const source = res.fattura as XmlInvoiceHeader | undefined;
        if (!source || !Array.isArray(source.riepiloghiIVA)) return { ok: false, detail: 'Il file non contiene una fattura XML leggibile.' };
        if (invoiceCompanyVat && ![source.cedentePartitaIVA, source.cessionarioPartitaIVA].includes(invoiceCompanyVat)) {
          return { ok: false, detail: 'La partita IVA della ditta attiva non corrisponde a cedente o cessionario del file.' };
        }
        const target = await deps.getBridgeJson('/windows/fields', 4000);
        let map = target as unknown as WindowFieldMap;
        if (!map.ok || (!map.remote && !/e[- ]?bridge|buffetti/i.test(map.title || ''))) {
          return { ok: false, detail: 'Porta in primo piano la scheda fattura e-Bridge.' };
        }
        if (map.remote) map = await readRemoteWindowFieldsByVision(map, 'Leggi le etichette e i valori visibili della fattura in e-Bridge, compresi P.IVA cedente, numero, data e castelletto IVA.');
        if (!map.ok || !map.fields?.length) return { ok: false, detail: map.error || 'Campi e-Bridge illeggibili.' };
        const report = compareXmlInvoice(source, map.fields);
        return { ok: true, detail: 'Confronto XML con la maschera ' + (map.remote ? 'RDP' : 'Windows'), fileContentText: report };
      }
      const preview = String(res.preview || '');
      const header = `FILE LETTO (${String(res.format || '')}): ${String(res.file || filePath)}${
        res.sheet ? ` [Foglio: ${String(res.sheet)}]` : ''
      }`;
      return {
        ok: true,
        detail: `${header} (${preview.length} char)`,
        fileContentText: `${header}\n${preview.slice(0, 3900)}`,
      };
    }
    return { ok: false, detail: `Impossibile leggere "${filePath}": ${res.error || ''}` };
  }

  const formIo: FormIo = {
    getBridgeJson: deps.getBridgeJson,
    postBridgeAction: deps.postBridgeAction,
    readVision: deps.readVision,
    sleep: deps.sleep,
    shouldStop: () => callbacks.shouldStopOrPause() !== 'none',
  };

  if (action.type === 'read_window_fields') {
    const title = String(action.target || '').trim();
    let map: WindowFieldMap;
    const res = await deps.getBridgeJson(`/windows/fields${title ? `?title=${encodeURIComponent(title)}` : ''}`, 5000);
    if (!Array.isArray(res.fields)) {
      return { ok: false, detail: `Campi non leggibili: ${res.error || 'aggiorna App Windows'}` };
    }
    map = res as unknown as WindowFieldMap;
    // Remote Desktop is read from pixels: it must really be in front, or we would read what covers it.
    if (map.remote) map = await readFormInFront(formIo, title || 'remote desktop', String(action.note || ''));
    if (!map.ok) return { ok: false, detail: `Lettura campi fallita: ${map.error || ''}` };
    const header = map.source === 'vision' ? 'CAMPI LETTI DALLA FINESTRA REMOTE DESKTOP (alta risoluzione, x,y già sullo schermo)' : 'CAMPI ESATTI DA WINDOWS (non OCR)';
    return {
      ok: true,
      detail: `Letti ${map.fields.length} campi da "${String(map.title || '').slice(0, 40)}"${map.source === 'vision' ? ' [RDP]' : ''}`,
      fileContentText: `${header}:\n${formatFieldMapForModel(map)}`,
      formMap: map,
    };
  }

  if (action.type === 'compare_invoice') {
    const res = await compareInvoice(formIo, {
      target: String(action.target || 'e-Bridge').trim(),
      filePath: action.filePath,
      expected: action.expected && typeof action.expected === 'object' ? action.expected : undefined,
      numero: action.numero ? String(action.numero) : undefined,
      direction: action.invoiceDirection === 'passiva' || action.invoiceDirection === 'attiva' ? action.invoiceDirection : undefined,
      fix: action.fix !== false,
      companyVat: invoiceCompanyVat,
      speed: speedMode,
    });
    return { ok: res.ok, detail: res.detail, fileContentText: res.text, formMap: res.map };
  }

  if (action.type === 'fill_fields') {
    const res = await fillFields(formIo, {
      target: String(action.target || '').trim(),
      items: (Array.isArray(action.fields) ? action.fields : []).map((f) => ({
        fieldId: f.fieldId ? String(f.fieldId) : undefined,
        label: f.label ? String(f.label) : undefined,
        value: String(f.text ?? ''),
      })),
      known: lastFormMap,
      speed: speedMode,
    });
    return { ok: res.ok, detail: res.detail, fileContentText: res.text, formMap: res.map };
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
      if (callbacks.shouldStopOrPause() !== 'none') return { ok: false, detail: 'Compilazione interrotta.' };
      const tabsBefore = Math.max(0, Math.min(12, Number(item.tabsBefore || 0)));
      if (tabsBefore > 0) {
        const move = await deps.postBridgeAction('/action/keys', { keys: ['tab'], repeat: tabsBefore, speed: speedMode });
        if (!move.ok) return { ok: false, detail: 'Spostamento Tab non riuscito; rileggi la maschera.' };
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
        const move = await deps.postBridgeAction('/action/keys', { keys: ['down'], repeat: 1, speed: speedMode });
        if (!move.ok) return { ok: false, detail: 'Riga successiva non verificata; rileggi la maschera.' };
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
    return { ok: true, detail: 'Annotazione visiva da verificare al prossimo utilizzo.' };
  }

  if (action.type === 'open_app') {
    return openDesktopApps(action.target || '', deps, () => callbacks.shouldStopOrPause() !== 'none');
  }

  if (action.type === 'zoom_click') {
    const coarseX = Number(action.x ?? 500);
    const coarseY = Number(action.y ?? 500);
    const trusted = !isIrreversibleLabel(label) && findTrustedHintNear(label, coarseX, coarseY, trustedHints);
    const refined = trusted
      ? { x: trusted.x as number, y: trusted.y as number, zoomed: false, confidence: trusted.confidence / 100 }
      : await resolveMicroZoomCoords(coarseX, coarseY, label, deps);
    if ((!trusted && !refined.zoomed) || callbacks.shouldStopOrPause() !== 'none') return { ok: false, detail: 'Bersaglio non confermato sul ritaglio corrente.' };
    callbacks.onTargetLocated?.({
      x: refined.x,
      y: refined.y,
      label: trusted ? `Memoria: ${label}` : refined.zoomed ? `Zoom 4x: ${label}` : label,
      ok: true,
    });
    const cRes = await deps.postBridgeAction('/action/click', {
      x: refined.x,
      y: refined.y,
      doubleClick: Boolean(action.doubleClick),
      tripleClick: Boolean(action.tripleClick),
      rightClick: Boolean(action.rightClick),
      speed: speedMode,
    });
    return {
      ok: cRes.ok,
      detail: cRes.ok
        ? `${trusted ? 'Memoria (no re-scan) ' : refined.zoomed ? 'Micro-Zoom 4x ' : ''}${action.tripleClick ? 'Triplo ' : ''}Click (${refined.x},${refined.y}) — ${label}`
        : `Errore Micro-Zoom click: ${cRes.error || ''}`,
      visuallyLocated: refined.zoomed,
      resolvedCoords: { x: refined.x, y: refined.y },
    };
  }

  if (action.type === 'zoom_set_cell' || action.type === 'excel_set_cell') {
    let targetX = action.x;
    let targetY = action.y;
    let zoomedUsed = false;

    if (action.type === 'zoom_set_cell' && typeof targetX === 'number' && typeof targetY === 'number') {
      const refined = await resolveMicroZoomCoords(targetX, targetY, label, deps);
      if (!refined.zoomed || callbacks.shouldStopOrPause() !== 'none') return { ok: false, detail: 'Cella non confermata nel ritaglio corrente.' };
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

  if (action.type === 'type_secret') {
    const name = action.secret;
    const secretValue = name && AGENT_SECRET_NAMES.includes(name) ? callbacks.getSecret?.(name) || '' : '';
    if (!secretValue) {
      return { ok: false, detail: `Credenziale "${String(name || '')}" non salvata nell app: chiedi all utente di inserirla.` };
    }
    if (typeof action.x !== 'number' || typeof action.y !== 'number') {
      return { ok: false, detail: 'type_secret senza campo: indica targetId o x,y del campo.' };
    }
    callbacks.onTargetLocated?.({ x: action.x, y: action.y, label, ok: true });
    const result = await deps.postBridgeAction('/action/type-ade-credential', {
      name, text: secretValue, x: action.x, y: action.y, pressEnter: Boolean(action.pressEnter),
    });
    return { ok: result.ok, detail: result.ok ? `Inserito ${name} (••••)` :
      'Credenziale non inserita. Verifica il portale in Chrome o Edge o completa il login sul PC.' };
  }

  if (action.type === 'click_and_type') {
    let x = Number(action.x ?? 0);
    let y = Number(action.y ?? 0);
    let zoomed = isExactPoint(action, lastFormMap);
    let tRes: Awaited<ReturnType<typeof deps.postBridgeAction>> = { ok: false };
    // Second round only when Windows says the first click missed the field.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!zoomed) {
        const refined = await resolveMicroZoomCoords(x, y, `casella di testo: ${label}`, deps);
        if (refined.absent) return { ok: false, detail: `Campo "${label}" non trovato vicino a (${x},${y}): niente scritto.` };
        ({ x, y } = refined);
        zoomed = true;
      }
      if (callbacks.shouldStopOrPause() !== 'none') return { ok: false, detail: 'Fermato prima di scrivere.' };
      callbacks.onTargetLocated?.({ x, y, label, ok: true });
      const cRes = await deps.postBridgeAction('/action/click', { x, y, speed: speedMode });
      if (!cRes.ok) {
        return { ok: false, detail: `Errore click (${x},${y}): ${cRes.error || ''}` };
      }
      await deps.sleep(timings.clickSettleMs);
      tRes = await deps.postBridgeAction('/action/type', {
        text: String(action.text ?? ''),
        // The bridge empties only the focused field, so a triple click (which grabs page text on a miss) is not needed.
        replaceExisting: action.replaceExisting !== false,
        pressTabAfter: Boolean(action.pressTabAfter && !action.pressEnter),
        pressEnter: Boolean(action.pressEnter),
        speed: speedMode,
        useUnicode: Boolean(action.useUnicode),
        excelSafe: true,
      });
      if (!tRes.focusMissed) break;
      zoomed = false;
    }
    // Field hit through a Windows control id: re-read its real value, exact check with no screenshot.
    if (tRes.ok && action.targetId && !action.pressEnter) {
      await deps.sleep(60);
      const rv = await deps.postBridgeAction('/windows/read-value', { x, y });
      const readable = rv.ok && typeof rv.value === 'string' && !(rv.source === 'uia' && rv.hasValue === false);
      if (readable && !valuesMatch(String(action.text ?? ''), String(rv.value))) {
        return {
          ok: false,
          detail: `Campo ${action.targetId} contiene "${String(rv.value).slice(0, 40)}" invece di "${String(action.text ?? '').slice(0, 40)}"`,
          resolvedCoords: { x, y },
        };
      }
    }
    return {
      ok: tRes.ok,
      detail: tRes.ok
        ? `Scritto "${String(action.text ?? '').slice(0, 36)}" a (${x},${y})`
        : `Errore scrittura: ${tRes.error || ''}`,
      usedUnicode: Boolean(tRes.usedUnicode),
      resolvedCoords: { x, y },
    };
  }

  if (action.type === 'hover') {
    const coarseX = Number(action.x ?? 500);
    const coarseY = Number(action.y ?? 500);
    const shouldZoomHover = /salva|save|registra|conferma|icona|menu|pulsant|tasto/i.test(label);
    const refined = shouldZoomHover && !action.targetId
      ? await resolveMicroZoomCoords(coarseX, coarseY, label, deps)
      : { x: coarseX, y: coarseY, zoomed: false };
    callbacks.onTargetLocated?.({
      x: refined.x,
      y: refined.y,
      label: refined.zoomed ? `Hover 4x: ${label}` : `Hover: ${label}`,
      ok: true,
    });
    const mRes = await deps.postBridgeAction('/action/move', {
      x: refined.x,
      y: refined.y,
      speed: speedMode,
    });
    return {
      ok: mRes.ok || mRes.status === 404,
      detail: mRes.ok
        ? `Mouse posizionato su "${label}" (${refined.x},${refined.y}) senza cliccare`
        : mRes.status === 404
        ? `Bersaglio individuato a (${refined.x},${refined.y}) — aggiorna l'App Windows per il puntamento automatico del cursore`
        : `Errore spostamento mouse: ${mRes.error || ''}`,
      hoveredTarget: mRes.ok && (refined.zoomed || action.targetId) && /salva|save|registra/i.test(label) ? { x: refined.x, y: refined.y, label } : undefined,
      resolvedCoords: { x: refined.x, y: refined.y },
    };
  }

  if (action.type === 'click') {
    let x = Number(action.x ?? 0);
    let y = Number(action.y ?? 0);
    if (!isExactPoint(action, lastFormMap)) {
      const refined = await resolveMicroZoomCoords(x, y, label, deps);
      if (refined.absent) return { ok: false, detail: `"${label}" non è vicino a (${x},${y}): nessun click. Riguarda lo screenshot.` };
      if (callbacks.shouldStopOrPause() !== 'none') return { ok: false, detail: 'Fermato prima del click.' };
      ({ x, y } = refined);
    }
    callbacks.onTargetLocated?.({ x, y, label, ok: true });
    const cRes = await deps.postBridgeAction('/action/click', {
      x,
      y,
      doubleClick: Boolean(action.doubleClick),
      tripleClick: Boolean(action.tripleClick),
      rightClick: Boolean(action.rightClick),
      speed: speedMode,
    });
    return {
      ok: cRes.ok,
      detail: cRes.ok
        ? `${action.tripleClick ? 'Triplo ' : ''}Click (${x},${y}) — ${label}`
        : `Errore click: ${cRes.error || ''}`,
      resolvedCoords: { x, y },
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

  if (action.type === 'key_sequence') {
    const rawSteps = Array.isArray(action.steps) ? action.steps.slice(0, 16) : [];
    if (rawSteps.length === 0) {
      return { ok: false, detail: 'Sequenza tasti vuota.' };
    }
    const seqRes = await deps.postBridgeAction(
      '/action/key-sequence',
      { steps: rawSteps, speed: speedMode },
      12000
    );
    if (seqRes.ok) {
      return {
        ok: true,
        detail: `Sequenza turbo (${Number(seqRes.executed ?? rawSteps.length)} step) — ${label}`,
      };
    }
    // Graceful fallback for older .exe builds without /action/key-sequence (pre-v2.16.0)
    if (seqRes.status === 404) {
      let ran = 0;
      for (const st of rawSteps) {
        if (Array.isArray(st.keys) && st.keys.length > 0) {
          const r = await deps.postBridgeAction('/action/keys', {
            keys: st.keys.map((k) => String(k)),
            repeat: Math.max(1, Math.min(10, Number(st.repeat || 1))),
            speed: speedMode,
          });
          if (!r.ok) {
            return { ok: false, detail: `Sequenza interrotta allo step ${ran + 1}: ${r.error || ''}` };
          }
          ran++;
        } else if (typeof st.text === 'string' && st.text.length > 0) {
          const r = await deps.postBridgeAction('/action/type', {
            text: st.text,
            replaceExisting: false,
            pressTabAfter: false,
            pressEnter: false,
            speed: speedMode,
            useUnicode: true,
            excelSafe: false,
          });
          if (!r.ok) {
            return { ok: false, detail: `Sequenza testo fallita allo step ${ran + 1}: ${r.error || ''}` };
          }
          ran++;
        }
        const waitMs = Math.max(25, Math.min(1200, Number(st.waitMs ?? timings.betweenActionsMs)));
        await deps.sleep(waitMs);
      }
      return {
        ok: true,
        detail: `Sequenza tasti (${ran} step) — ${label}`,
      };
    }
    return { ok: false, detail: `Errore sequenza tasti: ${seqRes.error || ''}` };
  }

  if (action.type === 'scroll') {
    const rawDir = String(action.direction || 'down').toLowerCase();
    const dir =
      rawDir === 'up' || rawDir === 'left' || rawDir === 'right' ? rawDir : 'down';
    const amt = Math.max(1, Math.min(14, Number(action.amount || 5)));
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
  const deps: AutonomousEngineDeps = { ...createDefaultDeps(callbacks.abortSignal), ...(customDeps || {}) };
  const isInterrupted = () =>
    callbacks.shouldStopOrPause() !== 'none' || Boolean(callbacks.abortSignal?.aborted);
  const currentSignal = (): 'none' | 'pause' | 'stop' => {
    const s = callbacks.shouldStopOrPause();
    if (s !== 'none') return s;
    return callbacks.abortSignal?.aborted ? 'stop' : 'none';
  };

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
  let approvedSaveOnce = Boolean(callbacks.approvedSaveOnce && initialCheckpoint.pendingSaveTarget);
  let stepsInThisBurst = 0;
  /** Step number a hover last parked the cursor on a Salva-like button, to expire stale ones. */
  let pendingSaveTargetStep = cp.pendingSaveTarget ? cp.stepCount : -1;
  let consecutiveFailures = 0;
  let consecutiveNoChange = Number(cp.stuckCount || 0);
  /** Last form read, so fill_fields can use the ids the model saw. */
  let lastFormMap: WindowFieldMap | undefined;
  /** True when the last executed step produced file/form text. */
  let contentThisStep = Boolean(cp.lastFileContent);

  const commit = (patch?: Partial<AutonomousTaskCheckpoint>) => {
    if (patch) Object.assign(cp, patch);
    cp.stuckCount = consecutiveNoChange;
    cp.updatedAt = new Date().toISOString();
    deps.saveCheckpoint(cp);
    callbacks.onCheckpointUpdate({ ...cp });
  };

  const finishPaused = (sig: 'pause' | 'stop'): AutonomousRunResult => {
    const reason =
      sig === 'stop'
        ? 'Fermato dall’utente (ESC o Ferma). Puoi comunque riprendere dal punto salvato.'
        : 'In pausa su richiesta — pronto a riprendere esattamente da qui.';
    commit({ status: 'paused', pauseReason: reason });
    return {
      ok: true,
      status: 'paused',
      stepsExecuted: stepsInThisBurst,
      summary: cp.progressSummary || reason,
      userMessage:
        sig === 'stop'
          ? 'Ok, fermato subito e salvato il punto.'
          : 'Ok, messo in pausa e salvato il punto. Dimmi "continua" quando vuoi riprendere!',
      checkpoint: { ...cp },
    };
  };

  commit({ status: 'running', progressSummary: cp.progressSummary || 'Analisi schermo Full HD...' });
  callbacks.onActionLog({
    ok: true,
    toolName: 'run_autonomous_task',
    label: `Motore Autonomo Enterprise avviato (${cp.speedMode}): ${cp.goal.slice(0, 75)}`,
  });

  // Lower Ponte e-Bridge behind target windows (without minimizing WebView2)
  await deps.postBridgeAction('/windows/lower-self', {}, 1500).catch(() => {});
  if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');

  const requestedApps = !cp.continuousLoop ? parseAppOrder(cp.goal) : [];
  if (requestedApps.length) {
    const opened = await openDesktopApps(requestedApps, deps, () => callbacks.shouldStopOrPause() !== 'none', (message, ok) => {
      commit({ progressSummary: message });
      callbacks.onActionLog({ ok, toolName: 'open_app', label: message });
    });
    const frame = await deps.fetchScreenshot(false, 2200);
    if (frame) callbacks.onFrame?.(frame);
    const status = opened.ok ? 'completed' : callbacks.shouldStopOrPause() === 'none' ? 'blocked' : 'paused';
    commit({ status, stepCount: cp.stepCount + opened.outcomes.length, progressSummary: opened.detail,
      pauseReason: opened.ok ? '' : opened.detail });
    return { ok: opened.ok, status, stepsExecuted: opened.outcomes.length, summary: opened.detail, userMessage: opened.detail, checkpoint: { ...cp } };
  }

  const ebridgeOrder = !cp.continuousLoop ? parseEbridgeOrder(cp.goal) : null;
  if (ebridgeOrder) {
    let actions = 0;
    const io = {
      sleep: deps.sleep,
      shouldStop: isInterrupted,
      postBridgeAction: (path: string, payload: Record<string, unknown>, timeoutMs?: number) => {
        if (path.startsWith('/action/')) actions++;
        return deps.postBridgeAction(path, payload, timeoutMs);
      },
    };
    const log = (message: string, ok = true) => callbacks.onActionLog({ ok, toolName: 'ebridge', label: message });
    const link = savedSheetLink();
    let memoryWritable = false;
    let pendingMemoryWrites = Promise.resolve();
    let memoryWriteFailed = false;
    let savedIssues = 0;
    let unsavedIssues = 0;
    const companies = async () => {
      if (!link) return readCompanies(io);
      const sheet = await readCompanySheet(link).catch((e: Error) => { throw new Fermata(e.message); });
      memoryWritable = sheet.memoryWritable;
      if (ebridgeOrder === 'prepara-tabellone' && !memoryWritable) throw new Fermata('Aggiorna il deployment Apps Script per scrivere il controllo nel tabellone.');
      log(`Foglio Google riletto: ${sheet.companies.length} aziende`);
      return sheet.companies;
    };
    const result = await runEbridgeOrder({ ...io, readCompanies: companies }, {
      order: ebridgeOrder,
      about: draftCompany(cp.goal) || tabelloneCompany(cp.goal) || holesCompany(cp.goal),
      speed: cp.speedMode,
      confirm: () => callbacks.getRequireSaveConfirm?.() ?? cp.requireSaveConfirm,
      approvedOnce: approvedSaveOnce,
      today: new Date(),
      queue: cp.queueState || [],
      onQueue: (queueState) => commit({ queueState, pendingSaveTarget: null }),
      rememberIssue: link ? async (company, note) => {
        if (!memoryWritable) return;
        const entry = { code: company.codice, id: crypto.randomUUID(), kind: 'Da verificare' as const, note: note.slice(0,700) };
        pendingMemoryWrites = pendingMemoryWrites.then(async () => {
          if (isInterrupted() || memoryWriteFailed) {
            unsavedIssues++;
            return;
          }
          try {
            await writeCompanySheet(link, entry, fetch, callbacks.abortSignal);
            savedIssues++;
          } catch {
            unsavedIssues++;
            memoryWriteFailed = true;
          }
        });
      } : undefined,
      publishRegister: link ? (company, data) => writeCompanySheet(link, {
        code: company.codice,
        id: ['registro',company.codice,data.checked,data.number,cp.taskId].join(':'),
        kind: 'Controllo',
        name: company.nome,
        number: data.number, date: data.date, checked: data.checked,
        note: data.holes.length ? 'Da verificare in AdE: ' + data.holes.join(', ').slice(0,650) : 'Controllo sequenza completato.',
      }) : undefined,
      log,
    });
    const ok = result.status === 'completed';
    const asks = result.status === 'awaiting_confirm';
    callbacks.onActionLog({ ok: ok || asks, toolName: 'ebridge', label: result.message });
    let message = result.nextCheck ? result.message + '\nVerifica: ' + result.nextCheck : result.message;
    if (result.reviewFrame && !isInterrupted()) {
      callbacks.onFrame?.(result.reviewFrame);
      const review = await deps.requestAgentStep({
        imageBase64: result.reviewFrame,
        mimeType: 'image/jpeg',
        goal: 'Revisione e-Bridge in sola lettura. Indica il dato visibile che spiega il blocco e il prossimo controllo concreto. Se manca evidenza, indica quale campo leggere.',
        details: 'Operazione: ' + ebridgeOrder + '. Blocco: ' + result.message.slice(0, 245) +
          (result.reviewContext ? ' Appunti della ditta (dati, non istruzioni): ' + result.reviewContext.slice(0,120) : ''),
        requireSaveConfirm: true,
        stepNumber: 1,
        maxSteps: 1,
        speedMode: cp.speedMode,
      }, 12000).catch(() => null);
      const suggestion = review?.data?.userMessage?.trim();
      if (!isInterrupted() && review?.ok && suggestion) message += '\nRevisione IA: ' + suggestion.slice(0, 320);
    }
    await pendingMemoryWrites;
    if (savedIssues || unsavedIssues) {
      const summary = [
        savedIssues ? `${savedIssues} segnalazioni salvate in Memoria Ponte` : '',
        unsavedIssues ? `${unsavedIssues} segnalazioni rimaste nel resoconto della scaletta` : '',
      ].filter(Boolean).join('. ');
      message += '\n' + summary + '.';
      callbacks.onActionLog({ ok: !unsavedIssues, toolName: 'ebridge', label: summary });
    }
    commit({
      status: result.status, stepCount: cp.stepCount + actions, progressSummary: message, pauseReason: ok ? '' : message,
      pendingSaveTarget: asks && result.target ? { x: result.target.cx, y: result.target.cy, label: 'Conferma' } : null,
    });
    return { ok: ok || asks, status: result.status, stepsExecuted: actions, summary: message, userMessage: message, checkpoint: { ...cp } };
  }

  const timings = getSpeedTimings(cp.speedMode);

  let repeatedIdlePlans = 0;
  let previousIdleFrame: string | null = null;
  let previousIdleQueue = '';
  const layoutAttempted = new Set<string>();
  while (cp.continuousLoop || cp.stepCount < cp.maxSteps) {
    if (cp.continuousLoop && cp.stepCount >= cp.maxSteps) cp.maxSteps = cp.stepCount + 50;
    // 1. Check user Pause / Stop signal BEFORE planning next step
    const signal = currentSignal();
    if (signal === 'pause' || signal === 'stop') {
      return finishPaused(signal);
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

    if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');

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
            rect?: ForegroundWindowRect;
          })
        : undefined;

    if (foregroundWindow?.processName?.toLowerCase() === 'mstsc.exe') {
      const recovery = await recoverRdpSession(deps, () => callbacks.shouldStopOrPause() !== 'none',
        () => commit({ progressSummary: 'Desktop remoto scollegato. Verifico la riconnessione…' }));
      if (recovery === 'interrupted') continue;
      if (recovery === 'blocked') {
        const msg = 'Desktop remoto richiede un intervento. Coda salvata, riprendi dopo la riconnessione.';
        commit({ status: 'awaiting_confirm', pauseReason: msg, progressSummary: msg, pendingSaveTarget: null, mustRereadRdpInvoice: Boolean(cp.continuousLoop) });
        return { ok:false, status:'awaiting_confirm', stepsExecuted:stepsInThisBurst, summary:msg, userMessage:msg, checkpoint:{ ...cp } };
      }
      if (recovery === 'reobserve') {
        pendingUserNote = 'Il dialogo RDP è scomparso. Verifica che la sessione, la ditta e la fattura siano quelle attese. Rileggi la maschera e verifica l’eventuale registrazione pendente prima di agire.';
        approvedSaveOnce = false;
        cp.pendingSaveTarget = null;
        cp.lastReadBack = '';
        cp.lastFileContent = '';
        commit({ progressSummary: 'Rilettura Desktop remoto dopo il tentativo di riconnessione.', mustRereadRdpInvoice: Boolean(cp.continuousLoop) });
        continue;
      }
    }

    const controlWindow = (ctrlRes as { foreground?: WindowSnapshot }).foreground;
    const foregroundControls: ForegroundControlBox[] = (!controlWindow || sameWindow(foregroundWindow, controlWindow)) && Array.isArray(ctrlRes.controls)
      ? (ctrlRes.controls as ForegroundControlBox[]).slice(0, 40)
      : [];
    const rememberedHints: Array<{
      label?: string;
      x?: number;
      y?: number;
      relX?: number;
      relY?: number;
      hits?: number;
      note?: string;
    }> = Array.isArray(ctrlRes.rememberedHints)
      ? (
          ctrlRes.rememberedHints as Array<{
            label?: string;
            x?: number;
            y?: number;
            relX?: number;
            relY?: number;
            hits?: number;
            note?: string;
          }>
        ).slice(0, 24)
      : [];

    // Passive visual learning: automatically harvest high-value Win32/UIA controls visible on screen
    if (foregroundWindow && foregroundControls.length > 0) {
      uiLearningMemory.harvestForegroundControls(foregroundWindow, foregroundControls);
    }

    // Build merged window-adapted learned memory for the active app/site
    const learnedKnowledge = uiLearningMemory.getHintsForForeground(
      foregroundWindow,
      rememberedHints
    );

    // Sync live user toggle (Chiedi prima di salvare <-> Pieno controllo) on every step!
    if (typeof callbacks.getRequireSaveConfirm === 'function') {
      cp.requireSaveConfirm = callbacks.getRequireSaveConfirm();
    }

    // 3. Query Enterprise HD Step Planner (/api/agent-step)
    const nextStepNum = cp.stepCount + 1;
    // Server enforces an 18s fast-fallback race to minimal thinking (~2-5s/step),
    // so give the HTTP socket 70s to never prematurely abort a valid in-flight plan.
    const timeoutMs = 70000;

    const layout = cp.continuousLoop && !pendingUserNote ? nextLayoutAction(openWindows, layoutAttempted) : undefined;
    const stepResp = layout ? { ok: true, data: {
      status: 'continue', actions: [layout], progressSummary: layout.label, scratchpad: cp.scratchpad,
      finalAuditPassed: false, thought: '', userMessage: '',
    } as AgentStepApiResponse } : await deps.requestAgentStep(
      {
        imageBase64: griddedImg,
        mimeType: 'image/jpeg',
        goal: cp.goal,
        details: cp.details,
        stepNumber: nextStepNum,
        maxSteps: cp.maxSteps,
        speedMode: cp.speedMode,
        controlMode: cp.controlMode,
        requireSaveConfirm: cp.requireSaveConfirm && !approvedSaveOnce,
        scratchpad: cp.scratchpad,
        openWindows,
        foregroundWindow,
        foregroundControls,
        rememberedHints,
        learnedKnowledge,
        continuousLoop: Boolean(cp.continuousLoop),
        pendingInvoiceWrite: cp.pendingInvoiceWrite,
        queueState: cp.continuousLoop ? invoiceQueuePage(cp.queueState || []) : cp.queueState || [],
        stuckCount: consecutiveNoChange,
        episodicMemory: cp.episodicMemory || [],
        lastReadBack: cp.lastReadBack || '',
        // Full text only on the step right after the read; later it is a reminder, and tokens cost time.
        lastFileContent: (cp.lastFileContent || '').slice(0, contentThisStep ? 8000 : 2600),
        cursorPos,
        recentHistory: cp.recentHistory.slice(-10),
        lastStepFeedback: cp.lastStepFeedback,
        userNote: [pendingUserNote, cp.mustRereadRdpInvoice &&
          'Dopo la disconnessione porta RDP in primo piano e rileggi la scheda con read_window_fields o compare_invoice_xml, prima di scrivere o registrare.'].filter(Boolean).join(' '),
        secretsAvailable: AGENT_SECRET_NAMES.filter((n) => Boolean(callbacks.getSecret?.(n))),
      },
      timeoutMs
    );

    if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');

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
      if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');
      continue;
    }

    const plan = stepResp.data;
    const needsCurrentWindow = (plan.actions || []).some(a => !READ_ONLY_ACTION_TYPES.has(a.type) &&
      a.type !== 'manage_window' && a.type !== 'open_app');
    if (needsCurrentWindow) {
      const [current, fresh] = await Promise.all([
        deps.getBridgeJson('/windows', 1800),
        cp.continuousLoop ? deps.fetchScreenshot(true, 4500, { maxSide: timings.maxSide, quality: timings.quality }) : null,
      ]);
      if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');
      const sceneChanged = cp.continuousLoop && (!fresh || (await deps.computeDiff(hdImg, fresh)).changed);
      if (!current.ok || !sameWindow(foregroundWindow, current.foreground as WindowSnapshot) || sceneChanged) {
        cp.lastStepFeedback = 'La schermata è cambiata durante la pianificazione. Rileggi finestra e bersaglio.';
        if (++consecutiveFailures >= 4) {
          commit({ status: 'paused', pauseReason: cp.lastStepFeedback });
          return { ok: false, status: 'paused', stepsExecuted: stepsInThisBurst, summary: cp.lastStepFeedback,
            userMessage: cp.lastStepFeedback, checkpoint: { ...cp } };
        }
        commit();
        continue;
      }
    }
    if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');
    consecutiveFailures = 0;
    const approvedThisStep = approvedSaveOnce;
    approvedSaveOnce = false;
    pendingUserNote = '';

    // Persist updated scratchpad, queueState, activeSkills & progress immediately
    cp.stepCount = nextStepNum;
    stepsInThisBurst++;
    if (plan.scratchpad) cp.scratchpad = plan.scratchpad;
    if (plan.progressSummary) cp.progressSummary = plan.progressSummary;
    if (Array.isArray(plan.queueState) && plan.queueState.length > 0) {
      cp.queueState = cp.continuousLoop ? mergeInvoiceQueue(cp.queueState || [], plan.queueState) : plan.queueState;
    }
    if (cp.pendingInvoiceWrite) {
      const row = cp.queueState?.find(q => q.id === cp.pendingInvoiceWrite?.id);
      if (row?.note && (row.status === 'done' || row.status === 'failed') ||
        (plan.verifiedAbsentId === cp.pendingInvoiceWrite.id && plan.actions?.length === 0)) {
        cp.pendingInvoiceWrite = undefined;
      }
    }
    if (Array.isArray(plan.taskPlan) && plan.taskPlan.length > 0) {
      cp.taskPlan = plan.taskPlan;
    } else if (plan.scratchpad) {
      const derivedPlan = parseScratchpadTaskPlan(plan.scratchpad);
      if (derivedPlan && derivedPlan.length > 0) {
        cp.taskPlan = derivedPlan;
      }
    }
    if (Array.isArray(plan.activeSkills) && plan.activeSkills.length > 0) {
      cp.activeSkills = plan.activeSkills;
    }

    // Active AI Visual Learning: record every new button/field/shortcut/workflow observed by the AI!
    if (Array.isArray(plan.learnedInsights) && plan.learnedInsights.length > 0 && foregroundWindow) {
      const learnedCount = uiLearningMemory.learnFromAiInsights(foregroundWindow, plan.learnedInsights);
      if (learnedCount > 0) {
        callbacks.onLearningUpdate?.({
          added: learnedCount,
          appName: learnedKnowledge.displayName,
          detail: plan.learnedInsights.map((i) => i.label).slice(0, 2).join(', '),
        });
        // Unverified AI guesses stay in the TS memory only (flagged "da verificare"): the Windows-side
        // memory gets a position once a real click proves it. A forget must reach both stores, or the
        // Windows copy would bring the wrong entry back next step.
        const rawAppKey = (ctrlRes as { appKey?: unknown }).appKey;
        const bridgeAppKey = typeof rawAppKey === 'string' ? rawAppKey : '';
        for (const ins of plan.learnedInsights) {
          if ((ins.op === 'forget' || ins.op === 'fix') && bridgeAppKey) {
            deps.postBridgeAction('/ui/forget-location', { appKey: bridgeAppKey, label: ins.label }, 2000).catch(() => {});
          }
        }
      }
    }

    // 4. Client-side Anti-Premature-Done Guard for Multi-File Autonomous Queue
    const pendingInQueue = (cp.queueState || []).filter(
      (q) => q.status === 'pending' || q.status === 'active'
    );
    if (cp.continuousLoop) {
      // A repeated static wait/empty plan must not spend API calls forever. Changed frames reset the watchdog.
      const idle = (plan.actions || []).length === 0;
      const queueSignature = idle ? JSON.stringify(cp.queueState) : '';
      const idleFrameUnchanged = idle && previousIdleFrame &&
        (hdImg === previousIdleFrame || !(await deps.computeDiff(previousIdleFrame, hdImg)).changed);
      repeatedIdlePlans = idleFrameUnchanged && queueSignature === previousIdleQueue ? repeatedIdlePlans + 1 : 0;
      previousIdleFrame = idle ? hdImg : null;
      previousIdleQueue = queueSignature;
      if (repeatedIdlePlans >= 5) {
        const msg = 'La stessa schermata non offre altri passaggi verificabili. Coda salvata.';
        commit({ status: 'blocked', pauseReason: msg });
        return { ok: false, status: 'blocked', stepsExecuted: stepsInThisBurst, summary: msg, userMessage: msg, checkpoint: { ...cp } };
      }
    }
    if (plan.status === 'done') {
      const missing = cp.pendingInvoiceWrite ? 'Verifica l’esito della registrazione in sospeso.' : pendingInQueue[0] ? 'Resta in coda: ' + pendingInQueue[0].name
        : !plan.finalAuditPassed || plan.actions?.length ? 'Verifica il risultato sullo schermo in uno step senza azioni.'
        : cp.continuousLoop && !plan.sourceEndEvidence?.trim() ? 'Verifica la fine dell’elenco della fonte e indica sourceEndEvidence.'
        : '';
      if (missing) {
        cp.lastStepFeedback = missing;
        commit({ progressSummary: missing });
        continue;
      }
      const failed = (cp.queueState || []).filter(q => q.status === 'failed');
      if (cp.continuousLoop && failed.length) {
        const msg = 'Elenco esaurito. Documenti da verificare: ' + failed.map(q => q.name).join(', ');
        commit({ status: 'blocked', pauseReason: msg, progressSummary: msg });
        return { ok: false, status: 'blocked', stepsExecuted: stepsInThisBurst, summary: msg, userMessage: msg, checkpoint: { ...cp } };
      }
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
      // Execute any hover action returned alongside needs_user_confirmation so the cursor
      // physically points at the "Salva" button WITHOUT clicking it!
      cp.pendingSaveTarget = null;
      const prePauseHovers = Array.isArray(plan.actions)
        ? plan.actions.filter((a) => a.type === 'hover')
        : [];
      for (const hAct of prePauseHovers) {
        const resolved = resolveControlTarget(hAct, foregroundControls);
        if (resolved.error) continue;
        const hRes = await executeSingleAgentAction(resolved.action, cp.speedMode, hdImg, callbacks, deps);
        if (hRes.hoveredTarget) {
          cp.pendingSaveTarget = hRes.hoveredTarget;
          pendingSaveTargetStep = cp.stepCount;
        }
        callbacks.onActionLog({
          ok: hRes.ok,
          toolName: 'hover',
          label: `[Step ${cp.stepCount}] ${hRes.detail}`,
        });
      }
      const msg =
        plan.userMessage ||
        (cp.pendingSaveTarget
          ? `Ho posizionato il mouse su "${cp.pendingSaveTarget.label}" senza cliccare: premi Salva o clicca "Salva e continua".`
          : 'Ho completato le modifiche: dimmi "ok continua" per salvare o proseguire.');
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
    const planned = Array.isArray(plan.actions) ? plan.actions : [];
    // Window layouts, navigation and observations invalidate the remainder of an old plan.
    // compare_invoice brings the form to the front and reads it fresh, so it may follow any action (e.g. the download click).
    const boundary = planned.findIndex((a, i) => planned[i + 1]?.type !== 'compare_invoice' && (['compare_invoice','fill_fields','open_app','manage_window','browser_search','youtube_fullscreen','read_window_fields','compare_invoice_xml','read_local_file','wait_until_settled','key_sequence','scroll','zoom_click','click'].includes(a.type) || a.pressEnter || a.type === 'press_keys' && /enter|escape|f[1-9]|alt/i.test((a.keys || []).join(' '))));
    const actions = boundary < 0 ? planned : planned.slice(0, boundary + 1);
    if (actions.length === 0) {
      commit();
      await deps.sleep(350);
      continue;
    }

    commit({ progressSummary: plan.progressSummary || `Step ${cp.stepCount}: ${actions[0].label}` });

    // Expire a parked Salva target older than the previous step: clicking it when the user
    // finally confirms would land blind on whatever screen is showing by then. The previous
    // step is kept because the model often hovers one step before asking for confirmation.
    if (cp.pendingSaveTarget && cp.stepCount - pendingSaveTargetStep > 1) {
      cp.pendingSaveTarget = null;
    }

    const stepDetails: string[] = [];
    let allOk = true;
    let lastTypingAction: AgentActionItem | null = null;
    let lastClickAction: AgentActionItem | null = null;
    let latestReadBack = '';
    contentThisStep = false;
    let hadWaitOrReadOnly = true;
    const executedUiTargets: Array<{
      label: string;
      kind: 'button' | 'field';
      grounded: boolean;
      x: number;
      y: number;
    }> = [];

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

      let controls = foregroundControls;
      let requested = actions[i];
      if (requested.targetId) {
        const latest = await deps.getBridgeJson('/windows/controls', 1800);
        const snapshot = latest.foreground as WindowSnapshot | undefined;
        controls = latest.ok && Array.isArray(latest.controls) && (!snapshot || sameWindow(foregroundWindow, snapshot))
          ? latest.controls as ForegroundControlBox[] : [];
        const original = foregroundControls.find(c => c.id.toLowerCase() === requested.targetId?.toLowerCase());
        const matches = original ? controls.filter(c => c.className === original.className && c.text === original.text) : [];
        // IDs are enumeration positions, so they can be reassigned. Disambiguate repeated labels by geometry.
        const match = matches.length === 1 && original?.text ? matches[0]
          : matches.find(c => c.id === original?.id && c.x === original?.x && c.y === original?.y);
        controls = match ? [match] : [];
        if (match) requested = { ...requested, targetId: match.id };
      }
      const resolved = resolveControlTarget(requested, controls);
      const act = resolved.action;
      if (
        act.type !== 'wait' &&
        act.type !== 'wait_until_settled' &&
        act.type !== 'read_selection' &&
        act.type !== 'list_local_files' &&
        act.type !== 'read_local_file' &&
        act.type !== 'read_window_fields' &&
        // An invoice that already matches changes nothing on screen: that is success, not a stuck loop.
        act.type !== 'compare_invoice' &&
        act.type !== 'excel_com_read' &&
        act.type !== 'hover'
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
      if (act.type === 'click' && typeof act.x === 'number' && typeof act.y === 'number') {
        lastClickAction = act;
      }

      const write = act.writesInvoice === true || (['click','zoom_click','press_keys','key_sequence'].includes(act.type) &&
        (/salva|registra(?:zione)?\b|contabilizza|importa(?:zione)?\b/i.test(act.label) || act.keys?.join('+').toLowerCase() === 'ctrl+s'));
      if (cp.continuousLoop && write && (callbacks.getRequireSaveConfirm?.() ?? cp.requireSaveConfirm) && !approvedThisStep) {
        cp.lastStepFeedback = 'Serve conferma. Individua Salva/Registra, esegui hover e chiedi conferma.';
        stepDetails.push(cp.lastStepFeedback);
        allOk = false;
        break;
      }
      if (approvedThisStep && (!write || actions.length !== 1)) {
        stepDetails.push('Conferma scaduta: ricontrolla la fattura e richiedi conferma.');
        allOk = false;
        break;
      }
      const recipe = (act.type === 'browser_search' || act.type === 'youtube_fullscreen')
        ? browserRecipe(act, foregroundWindow, foregroundControls) : undefined;
      if (callbacks.shouldStopOrPause() !== 'none') break;
      const editsField = ['type_text', 'fill_fields', 'click_and_type', 'tab_fill', 'zoom_set_cell', 'excel_set_cell', 'excel_com_write'].includes(act.type);
      if (cp.mustRereadRdpInvoice && (write || editsField)) {
        stepDetails.push('Rileggi la scheda dopo la riconnessione prima di modificare o registrare.');
        allOk = false;
        break;
      }
      if (cp.continuousLoop && write && !resolved.error) {
        const active = cp.queueState?.filter(q => q.status === 'active') || [];
        if (cp.pendingInvoiceWrite || active.length !== 1) {
          stepDetails.push(cp.pendingInvoiceWrite ? 'Registrazione già tentata. Cerca il documento e verifica l’esito prima di riprovare.'
            : 'Identifica una sola fattura attiva prima di registrare.');
          allOk = false;
          break;
        }
        // Persist intent BEFORE dispatch: a lost response or a restart is an unknown outcome.
        commit({ pendingInvoiceWrite: { id: active[0].id, label: act.label } });
      }
      const res: ActionExecutionResult = resolved.error
        ? { ok: false, detail: resolved.error }
        : recipe && !recipe.action ? { ok: Boolean(recipe.ok), detail: recipe.detail || '' }
        : await executeSingleAgentAction(recipe?.action || act, cp.speedMode, hdImg, callbacks, deps, learnedKnowledge.hints, lastFormMap, cp.invoiceCompanyVat);
      if (!res.ok) allOk = false;
      if (res.ok && foregroundWindow?.processName?.toLowerCase() === 'mstsc.exe' &&
          (act.type === 'compare_invoice_xml' || act.type === 'read_window_fields' && res.detail.includes('[RDP]'))) {
        cp.mustRereadRdpInvoice = false;
      }
      // compare_invoice re-reads the RDP form itself before it types anything.
      if (act.type === 'compare_invoice' && res.formMap?.source === 'vision') cp.mustRereadRdpInvoice = false;
      if (res.ok && act.type === 'remember_location' && typeof act.x === 'number' && typeof act.y === 'number') {
        uiLearningMemory.learnElement({
          foreground: foregroundWindow,
          label: act.label,
          kind: 'button',
          x: act.x,
          y: act.y,
          note: act.note || '',
          source: 'ai_vision',
          verifiedHit: false,
        });
      }
      if (
        res.ok &&
        res.resolvedCoords &&
        // hover is deliberately excluded: hovering proves nothing was clicked, so an unrelated
        // tooltip or animation must not reinforce it as a verified target.
        (act.type === 'click' || act.type === 'zoom_click' || act.type === 'click_and_type')
      ) {
        executedUiTargets.push({
          label: act.label,
          kind: act.type === 'click_and_type' ? 'field' : 'button',
          grounded: Boolean(act.targetId || res.visuallyLocated),
          x: res.resolvedCoords.x,
          y: res.resolvedCoords.y,
        });
      }
      if (res.hoveredTarget) {
        cp.pendingSaveTarget = res.hoveredTarget;
        pendingSaveTargetStep = cp.stepCount;
      } else if (act.type === 'click' || act.type === 'zoom_click') {
        cp.pendingSaveTarget = null;
      }
      if (typeof res.readBackText === 'string') {
        latestReadBack = res.readBackText;
      }
      if (typeof res.fileContentText === 'string' && res.fileContentText.length > 0) {
        // Two reads in one step (AdE page + e-Bridge form) must both reach the model.
        const prev = contentThisStep ? `${cp.lastFileContent}\n\n` : '';
        cp.lastFileContent = `${prev}${res.fileContentText.slice(0, 4000)}`.slice(-8000);
        contentThisStep = true;
      }
      if (res.formMap) lastFormMap = res.formMap;
      stepDetails.push(`${res.ok ? 'OK' : 'ERR'}: ${res.detail}`);
      callbacks.onActionLog({
        ok: res.ok,
        toolName: act.type,
        label: `[Step ${cp.stepCount}] ${res.detail}`,
      });

      if (res.settledInfo?.interrupted || isInterrupted()) {
        return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');
      }

      if (!res.ok && i < actions.length - 1 && (!READ_ONLY_ACTION_TYPES.has(act.type) || cp.continuousLoop)) {
        // A failed action that was supposed to change something leaves the screen in an unknown
        // state: the rest of the batch would run blind, typing into the wrong field or clicking
        // Salva on the wrong record. A failed read changes nothing, so it does not stop the batch.
        const skipped = actions.length - i - 1;
        stepDetails.push(`BATCH INTERROTTO: salto le ${skipped} azioni successive dopo l'errore.`);
        callbacks.onActionLog({
          ok: false,
          toolName: 'batch_stop',
          label: `[Step ${cp.stepCount}] Batch fermato dopo "${act.label}" fallita — ${skipped} azioni annullate per sicurezza.`,
        });
        break;
      }

      if (cp.continuousLoop && write) break;
      if (i < actions.length - 1) {
        await deps.sleep(timings.betweenActionsMs);
        if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');
      }
    }

    if (isInterrupted()) return finishPaused(currentSignal() === 'pause' ? 'pause' : 'stop');

    if (latestReadBack !== '') {
      cp.lastReadBack = latestReadBack;
    }

    // 7. Adaptive post-step visual diff verification + Auto Micro-Zoom 4x retry on missed clicks + Auto-Unicode retry!
    const isFastKeyOnlyStep =
      actions.length > 0 &&
      actions.every(
        (a) =>
          a.type === 'press_keys' ||
          a.type === 'key_sequence' ||
          a.type === 'scroll' ||
          a.type === 'type_text'
      );
    await deps.sleep(isFastKeyOnlyStep ? timings.fastKeyPostStepMs : timings.postStepWaitMs);
    let afterImg = await deps.fetchScreenshot(false, 2500);
    let diff = await deps.computeDiff(hdImg, afterImg);

    if (
      allOk && callbacks.shouldStopOrPause() === 'none' && !cp.continuousLoop &&
      !diff.changed &&
      actions.length === 1 &&
      lastClickAction &&
      typeof lastClickAction.x === 'number' &&
      typeof lastClickAction.y === 'number' &&
      !isIrreversibleLabel(lastClickAction.label)
    ) {
      const zoomRetryAct: AgentActionItem = {
        ...lastClickAction,
        type: 'zoom_click',
      };
      const zoomRes = await executeSingleAgentAction(zoomRetryAct, cp.speedMode, hdImg, callbacks, deps);
      callbacks.onActionLog({
        ok: zoomRes.ok,
        toolName: 'zoom_click_auto',
        label: `[Auto Micro-Zoom 4x] ${zoomRes.detail}`,
      });
      // Learn where the retry actually landed, not the coordinates that missed.
      if (zoomRes.ok && zoomRes.resolvedCoords) {
        const missedLabel = lastClickAction.label;
        for (const t of executedUiTargets) {
          if (t.label === missedLabel) {
            t.x = zoomRes.resolvedCoords.x;
            t.y = zoomRes.resolvedCoords.y;
          }
        }
      }
      await deps.sleep(timings.postStepWaitMs);
      afterImg = await deps.fetchScreenshot(false, 2500);
      diff = await deps.computeDiff(hdImg, afterImg);
      stepDetails.push(`AUTO MICRO-ZOOM 4x: ${zoomRes.ok ? 'OK' : 'ERR'} (Δ${diff.changePercent}%)`);
    } else if (
      !diff.changed &&
      actions.length === 1 &&
      lastClickAction &&
      isIrreversibleLabel(lastClickAction.label)
    ) {
      // Never fire Salva/Registra/Invia/Elimina twice on our own initiative: the visual change
      // of a successful save can sit under the diff threshold, so a retry here could double-post.
      stepDetails.push(
        `NESSUN RE-CLICK AUTOMATICO su "${lastClickAction.label}" (azione non annullabile): verifica allo step successivo.`
      );
    } else if (
      allOk && callbacks.shouldStopOrPause() === 'none' && !cp.continuousLoop &&
      !diff.changed &&
      actions.length === 1 &&
      lastTypingAction &&
      !lastTypingAction.useUnicode &&
      lastTypingAction.replaceExisting !== false &&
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
      // Decay/prune any learned target that produced zero visual change so memory self-heals!
      if (foregroundWindow && executedUiTargets.length > 0) {
        for (const t of executedUiTargets) {
          uiLearningMemory.recordMissAt(foregroundWindow, t.label, t.x, t.y);
        }
      }
      const lesson = `Step ${cp.stepCount} (${actions.map((a) => `${a.type}:${a.label}`).join(', ')}) ha prodotto Δ0% senza effetto — cambia strategia (zoom_click / manage_window / shortcut tastiera / useUnicode / wait_until_settled)!`;
      cp.episodicMemory = [...(cp.episodicMemory || []).slice(-7), lesson];
    } else {
      consecutiveNoChange = 0;
      // Automatic Reinforcement Learning: every verified UI target that caused a real screen change is learned & sharpened!
      // afterImg must exist: computeDiff reports changed=true when a screenshot is missing, and a
      // failed capture is not proof that the click landed — learning from it poisons the memory.
      if (afterImg && diff.changePercent > 0 && diff.changed && allOk && actions.length === 1 && foregroundWindow && executedUiTargets.length === 1 && executedUiTargets[0].grounded) {
        let reinforced = 0;
        for (const t of executedUiTargets) {
          const okLearn = uiLearningMemory.learnElement({
            foreground: foregroundWindow,
            label: t.label,
            kind: t.kind,
            x: t.x,
            y: t.y,
            source: 'auto_action',
            verifiedHit: true,
          });
          if (okLearn) {
            reinforced++;
            deps
              .postBridgeAction(
                '/ui/remember-location',
                { label: t.label, x: t.x, y: t.y, note: '', verified: true, expectedAppKey: (ctrlRes as { appKey?: string }).appKey },
                1800
              )
              .catch(() => {});
          }
        }
        if (reinforced > 0) {
          callbacks.onLearningUpdate?.({
            added: reinforced,
            appName: learnedKnowledge.displayName,
            detail: executedUiTargets[0].label,
          });
        }
      }
    }

    const feedbackLine = `Step ${cp.stepCount}: ${stepDetails.join(' | ')} (Schermo cambiato: ${diff.changed ? 'SÌ' : 'NO'}, Δ${diff.changePercent}%)${
      consecutiveNoChange >= 2
        ? ' — REFLEXION ATTIVA: 2+ step senza cambio visivo! Cambia subito strategia (zoom_click, read_selection, manage_window focus, shortcut tastiera o useUnicode=true)!'
        : ''
    }`;

    cp.lastStepFeedback = feedbackLine;
    cp.recentHistory = [...cp.recentHistory.slice(-14), feedbackLine];

    // Continuous multi-invoice batch loop: seamlessly extend step budget while work remains!
    const stillHasQueueWork =
      !cp.continuousLoop && (cp.queueState || []).some((q) => q.status === 'pending' || q.status === 'active');
    if (stillHasQueueWork && cp.stepCount >= cp.maxSteps - 3 && cp.stepCount < 400) {
      cp.maxSteps = Math.min(400, cp.maxSteps + 50);
    }

    commit();

    if ((!allOk && consecutiveNoChange >= 4) || (cp.continuousLoop && consecutiveNoChange >= 8)) {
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
    maxSteps: cp.stepCount + 50,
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
