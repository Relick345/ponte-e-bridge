import { ControlMode, RdpSpeed } from '../types/invoice';
import { resolveApiUrl } from './apiConfig';
import {
  computeScreenDiffPercent,
  fetchDesktopScreenshot,
  getBridgeJson,
  postBridgeAction,
  renderCoordinateGridOnImage,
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
}

export interface AgentActionItem {
  type:
    | 'excel_set_cell'
    | 'click_and_type'
    | 'click'
    | 'type_text'
    | 'press_keys'
    | 'scroll'
    | 'manage_window'
    | 'open_app'
    | 'wait';
  label: string;
  x?: number;
  y?: number;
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
  windowAction?: 'focus' | 'maximize' | 'minimize' | 'close';
  target?: string;
  closeAll?: boolean;
  waitMs?: number;
  useUnicode?: boolean;
}

interface AgentStepApiResponse {
  status: 'continue' | 'done' | 'needs_user_confirmation' | 'wait_and_retry' | 'blocked';
  thought: string;
  progressSummary: string;
  scratchpad: string;
  finalAuditPassed: boolean;
  userMessage: string;
  actions: AgentActionItem[];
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function loadSavedAutonomousCheckpoint(): AutonomousTaskCheckpoint | null {
  try {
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
    };
  } catch {
    return null;
  }
}

export function saveAutonomousCheckpoint(cp: AutonomousTaskCheckpoint | null): void {
  try {
    if (!cp) {
      window.localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(cp));
  } catch {
    // ignore storage quota errors
  }
}

function getSpeedTimings(speed: RdpSpeed) {
  if (speed === 'safe') {
    return {
      maxSide: 1920,
      quality: 90,
      betweenActionsMs: 180,
      postStepWaitMs: 360,
      clickSettleMs: 170,
    };
  }
  if (speed === 'fast') {
    return {
      maxSide: 1440,
      quality: 82,
      betweenActionsMs: 55,
      postStepWaitMs: 190,
      clickSettleMs: 65,
    };
  }
  return {
    maxSide: 1680,
    quality: 86,
    betweenActionsMs: 110,
    postStepWaitMs: 260,
    clickSettleMs: 105,
  };
}

async function executeSingleAgentAction(
  action: AgentActionItem,
  speedMode: RdpSpeed,
  callbacks: AutonomousRunCallbacks
): Promise<{ ok: boolean; detail: string; usedUnicode?: boolean }> {
  const timings = getSpeedTimings(speedMode);
  const label = action.label || action.type;

  if (action.type === 'wait') {
    const ms = Math.max(250, Math.min(4000, Number(action.waitMs || 1000)));
    await sleep(ms);
    return { ok: true, detail: `Attesa ${ms}ms (${label})` };
  }

  if (action.type === 'manage_window') {
    const res = await postBridgeAction('/windows/manage', {
      action: action.windowAction || 'focus',
      target: action.target || '',
      closeAll: Boolean(action.closeAll),
      includeMinimized: true,
    });
    if (res.ok) {
      await sleep(speedMode === 'safe' ? 260 : 140);
      return { ok: true, detail: `Finestra ${action.windowAction || 'focus'} "${action.target || ''}"` };
    }
    return { ok: false, detail: `Finestra "${action.target || ''}" non trovata: ${res.error || 'errore'}` };
  }

  if (action.type === 'open_app') {
    const appName = String(action.target || '').trim();
    const res = await postBridgeAction('/apps/open', { appName });
    if (res.ok) {
      await sleep(speedMode === 'safe' ? 500 : 320);
      return { ok: true, detail: `Aperto "${appName}"` };
    }
    return { ok: false, detail: `Impossibile aprire "${appName}": ${res.error || ''}` };
  }

  if (action.type === 'excel_set_cell') {
    const hasCoords = typeof action.x === 'number' && typeof action.y === 'number';
    if (hasCoords) {
      callbacks.onTargetLocated?.({
        x: action.x!,
        y: action.y!,
        label: action.cellRef ? `${action.cellRef}: ${action.text ?? ''}` : label,
        ok: true,
      });
    }
    const payload = {
      text: String(action.text ?? ''),
      ...(hasCoords ? { x: action.x, y: action.y } : {}),
      cellRef: action.cellRef || '',
      confirmKey: action.confirmKey || 'enter',
      speed: speedMode,
      useUnicode: Boolean(action.useUnicode),
    };
    const res = await postBridgeAction('/action/excel-cell', payload, 7000);
    if (res.ok) {
      return {
        ok: true,
        detail: `Excel ${action.cellRef || `(${action.x},${action.y})`} = "${String(action.text ?? '').slice(0, 38)}"`,
        usedUnicode: Boolean(res.usedUnicode),
      };
    }

    // Fallback for older .exe builds without /action/excel-cell (pre-v2.5.8)
    if (res.status === 404) {
      if (hasCoords) {
        await postBridgeAction('/action/click', { x: action.x, y: action.y, speed: speedMode });
        await sleep(timings.clickSettleMs);
      }
      await postBridgeAction('/action/keys', { keys: ['delete'], repeat: 1, speed: speedMode });
      await sleep(60);
      await postBridgeAction('/action/keys', { keys: ['f2'], repeat: 1, speed: speedMode });
      await sleep(60);
      const tRes = await postBridgeAction('/action/type', {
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
          ? `Excel fallback (${action.x},${action.y}) = "${String(action.text ?? '').slice(0, 38)}"`
          : `Errore Excel fallback: ${tRes.error || ''}`,
      };
    }

    return { ok: false, detail: `Errore cella Excel: ${res.error || ''}` };
  }

  if (action.type === 'click_and_type') {
    const x = Number(action.x ?? 0);
    const y = Number(action.y ?? 0);
    callbacks.onTargetLocated?.({ x, y, label, ok: true });
    const cRes = await postBridgeAction('/action/click', { x, y, speed: speedMode });
    if (!cRes.ok) {
      return { ok: false, detail: `Errore click (${x},${y}): ${cRes.error || ''}` };
    }
    await sleep(timings.clickSettleMs);
    const tRes = await postBridgeAction('/action/type', {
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
    const cRes = await postBridgeAction('/action/click', {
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
    const tRes = await postBridgeAction('/action/type', {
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
        ? `Digitato "${String(action.text ?? '').slice(0, 36)}"`
        : `Errore digitazione: ${tRes.error || ''}`,
    };
  }

  if (action.type === 'press_keys') {
    const keys = Array.isArray(action.keys) ? action.keys.map((k) => String(k)) : [];
    const repeat = Math.max(1, Math.min(15, Number(action.repeat || 1)));
    const kRes = await postBridgeAction('/action/keys', { keys, repeat, speed: speedMode });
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
    const sRes = await postBridgeAction('/action/scroll', {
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
  userNote = ''
): Promise<AutonomousRunResult> {
  const cp: AutonomousTaskCheckpoint = {
    ...initialCheckpoint,
    status: 'running',
    pauseReason: '',
    updatedAt: new Date().toISOString(),
  };

  let pendingUserNote = userNote.trim();
  let stepsInThisBurst = 0;
  let consecutiveFailures = 0;
  let consecutiveNoChange = 0;

  const commit = (patch?: Partial<AutonomousTaskCheckpoint>) => {
    if (patch) Object.assign(cp, patch);
    cp.updatedAt = new Date().toISOString();
    saveAutonomousCheckpoint(cp);
    callbacks.onCheckpointUpdate({ ...cp });
  };

  commit({ status: 'running', progressSummary: cp.progressSummary || 'Analisi schermo Full HD...' });

  // Abbassa Ponte e-Bridge dietro Excel / Remote Desktop (senza ridurre a icona WebView2!)
  // così i click e la digitazione colpiscono SEMPRE le finestre di lavoro reali!
  await postBridgeAction('/windows/lower-self', {}, 1500).catch(() => {});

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

    // 2. Capture Full HD screenshot + real Windows window list in parallel
    const [hdImg, winRes] = await Promise.all([
      fetchDesktopScreenshot(true, 4500, { maxSide: timings.maxSide, quality: timings.quality }),
      getBridgeJson('/windows', 1800),
    ]);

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
      await sleep(500);
      continue;
    }

    callbacks.onFrame?.(hdImg);
    const griddedImg = await renderCoordinateGridOnImage(hdImg);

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
        ? (winRes.foreground as { title?: string; processName?: string; isExcel?: boolean })
        : undefined;

    // 3. Query Dual-Brain HD Step Planner (/api/agent-step)
    const nextStepNum = cp.stepCount + 1;
    let plan: AgentStepApiResponse | null = null;
    try {
      const controller = new AbortController();
      const timeoutMs = cp.speedMode === 'safe' ? 55000 : cp.speedMode === 'normal' ? 40000 : 28000;
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(resolveApiUrl('/api/agent-step'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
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
            recentHistory: cp.recentHistory.slice(-10),
            lastStepFeedback: cp.lastStepFeedback,
            userNote: pendingUserNote,
          }),
          signal: controller.signal,
        });
        if (resp.ok) {
          plan = (await resp.json()) as AgentStepApiResponse;
        } else {
          const rawBody = await resp.text().catch(() => '');
          let errMsg = `HTTP ${resp.status}`;
          try {
            const errJson = JSON.parse(rawBody) as { error?: string };
            if (errJson?.error) errMsg = `${resp.status}: ${errJson.error}`;
          } catch {
            if (rawBody.trim()) errMsg = `${resp.status}: ${rawBody.trim().slice(0, 140)}`;
          }
          cp.lastStepFeedback = `Errore server pianificatore (${errMsg})`;
          callbacks.onActionLog({
            ok: false,
            toolName: 'agent_step',
            label: `Tentativo ${consecutiveFailures + 1}/3 — ${cp.lastStepFeedback}`,
          });
        }
      } finally {
        window.clearTimeout(timer);
      }
    } catch (err: unknown) {
      cp.lastStepFeedback = `Timeout/rete pianificatore: ${err instanceof Error ? err.message : 'errore di rete'}`;
      callbacks.onActionLog({
        ok: false,
        toolName: 'agent_step',
        label: `Tentativo ${consecutiveFailures + 1}/3 — ${cp.lastStepFeedback}`,
      });
    }

    if (!plan) {
      consecutiveFailures++;
      if (consecutiveFailures >= 3) {
        const reasonText = cp.lastStepFeedback || 'Errore di connessione al server AI.';
        commit({ status: 'paused', pauseReason: reasonText, progressSummary: reasonText });
        return {
          ok: false,
          status: 'paused',
          stepsExecuted: stepsInThisBurst,
          summary: reasonText,
          userMessage: `Mi sono fermato perché il server AI ha risposto con un errore (${reasonText.slice(0, 110)}). Riprova tra un attimo o verifica che l'app sia pubblicata e aggiornata.`,
          checkpoint: { ...cp },
        };
      }
      await sleep(750);
      continue;
    }

    consecutiveFailures = 0;
    pendingUserNote = '';

    // Always persist updated scratchpad & progress immediately
    cp.stepCount = nextStepNum;
    stepsInThisBurst++;
    if (plan.scratchpad) cp.scratchpad = plan.scratchpad;
    if (plan.progressSummary) cp.progressSummary = plan.progressSummary;

    // 4. Handle terminal or pause statuses returned by the Brain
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
      commit({ progressSummary: plan.progressSummary || 'Attendo caricamento schermo...' });
      await sleep(1100);
      continue;
    }

    // 5. Execute planned atomic action(s) on Windows
    const actions = Array.isArray(plan.actions) ? plan.actions : [];
    if (actions.length === 0) {
      await sleep(350);
      continue;
    }

    commit({ progressSummary: plan.progressSummary || `Step ${cp.stepCount}: ${actions[0].label}` });

    const stepDetails: string[] = [];
    let allOk = true;
    let lastTypingAction: AgentActionItem | null = null;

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
      if (act.type === 'excel_set_cell' || act.type === 'click_and_type' || act.type === 'type_text') {
        lastTypingAction = act;
      }
      const res = await executeSingleAgentAction(act, cp.speedMode, callbacks);
      if (!res.ok) allOk = false;
      stepDetails.push(`${res.ok ? 'OK' : 'ERR'}: ${res.detail}`);
      callbacks.onActionLog({
        ok: res.ok,
        toolName: act.type,
        label: `[Step ${cp.stepCount}] ${res.detail}`,
      });

      if (i < actions.length - 1) {
        await sleep(timings.betweenActionsMs);
      }
    }

    // 6. Post-step visual diff verification + Auto-Unicode retry if clipboard paste failed in RDP!
    await sleep(timings.postStepWaitMs);
    let afterImg = await fetchDesktopScreenshot(false, 2500);
    let diff = await computeScreenDiffPercent(hdImg, afterImg);

    if (
      !diff.changed &&
      actions.length === 1 &&
      lastTypingAction &&
      !lastTypingAction.useUnicode &&
      (lastTypingAction.type === 'excel_set_cell' || lastTypingAction.type === 'click_and_type')
    ) {
      // Automatic hardware Unicode SendInput fallback (solves RDP clipboard-disabled scenarios automatically!)
      const retryAct: AgentActionItem = { ...lastTypingAction, useUnicode: true };
      const retryRes = await executeSingleAgentAction(retryAct, cp.speedMode, callbacks);
      callbacks.onActionLog({
        ok: retryRes.ok,
        toolName: `${retryAct.type}_unicode`,
        label: `[Retry Unicode RDP] ${retryRes.detail}`,
      });
      await sleep(timings.postStepWaitMs);
      afterImg = await fetchDesktopScreenshot(false, 2500);
      diff = await computeScreenDiffPercent(hdImg, afterImg);
      stepDetails.push(`AUTO-RETRY UNICODE: ${retryRes.ok ? 'OK' : 'ERR'} (Δ${diff.changePercent}%)`);
    }

    if (afterImg) {
      callbacks.onFrame?.(afterImg);
    }

    if (!diff.changed && actions.every((a) => a.type !== 'wait')) {
      consecutiveNoChange++;
    } else {
      consecutiveNoChange = 0;
    }

    const feedbackLine = `Step ${cp.stepCount}: ${stepDetails.join(' | ')} (Schermo cambiato: ${diff.changed ? 'SÌ' : 'NO'}, Δ${diff.changePercent}%)${
      consecutiveNoChange >= 2
        ? ' — ATTENZIONE: 2 step consecutivi senza cambio visivo! Verifica focus finestra, coordinate griglia o usa useUnicode=true / cellRef!'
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

  // Reached maxSteps chunk limit cleanly (huge file / many invoices): save full checkpoint for seamless continuation!
  const chunkMsg = `Ho completato ${stepsInThisBurst} passaggi e salvato il punto esatto. Dimmi "continua" per proseguire col resto del file!`;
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
