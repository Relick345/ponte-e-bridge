import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardCheck,
  Columns2,
  FileSearch,
  FileSpreadsheet,
  Gauge,
  Laptop,
  LayoutGrid,
  ListOrdered,
  Loader2,
  Mic,
  Monitor,
  MonitorOff,
  MousePointerClick,
  PanelRight,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Save,
  ShieldCheck,
  SkipForward,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { formatAiNetworkError, resolveApiUrl } from '../services/apiConfig';
import {
  AdeCredentialsPlain,
  DittaProfile,
  LivePhase,
  ParsedInvoice,
  RdpSpeed,
  RegistryContact,
  ScreenAuditRecord,
  ScreenCompareResult,
  UserSettingsState,
  WorkspaceLayoutMode,
} from '../types/invoice';
import { useGeminiLiveAgent } from '../hooks/useGeminiLiveAgent';
import {
  abortDesktopBridgeActions,
  checkDesktopBridgeStatus,
  DesktopBridgeStatus,
  ExecutedActionLog,
  executeDesktopToolCall,
  fetchDesktopScreenshot,
  LiveToolCallPayload,
  postBridgeAction,
  setDesktopBlueBorder,
  syncDesktopSpeed,
} from '../services/desktopBridgeClient';
import {
  AutonomousTaskCheckpoint,
  loadSavedAutonomousCheckpoint,
  runAutonomousDesktopLoop,
  saveAutonomousCheckpoint,
} from '../services/autonomousDesktopAgent';
import {
  LearnedAppProfile,
  LearningStats,
  MemoryAutoEvent,
  uiLearningMemory,
} from '../services/uiLearningMemory';
import { MemoryInspectorModal } from './MemoryInspectorModal';

import { isInvoiceBatchOrder } from '../utils/invoiceWorkflow';

import { parseAppOrder } from '../services/desktopAppSequence';
import { parseEbridgeOrder } from '../utils/ebridgeMap';
import { CompanySheetModal } from './CompanySheetModal';

interface LiveScreenCompareViewProps {
  ditta: DittaProfile;
  invoices: ParsedInvoice[];
  registry: RegistryContact[];
  settings: UserSettingsState;
  adeCredentials?: AdeCredentialsPlain | null;
  onDeleteLearnedApp?: (appKey: string) => void;
  onUpdateSettings: (patch: Partial<UserSettingsState>) => void;
  onOpenSettings: () => void;
  onOpenTestLab: () => void;
  onOpenWindowsExe: () => void;
  onLiveOverlayChange: (state: {
    active: boolean;
    phase: LivePhase;
    statusDetail: string;
    isAiSpeaking: boolean;
    isPttActive: boolean;
    continuousMic?: boolean;
    onToggleMic?: () => void;
    onStop: () => void;
  }) => void;
  onRecordCompletedAudit: (record: {
    localAudit: ScreenAuditRecord;
    cloudSummary: {
      dittaName: string;
      invoiceNumber: string;
      supplierName: string;
      status: 'match' | 'discrepancies_found' | 'unreadable';
      summary: string;
      diffCount: number;
      savedInEBridge: boolean;
      saveModeUsed: 'confirm_first' | 'auto_save';
      controlModeUsed: UserSettingsState['controlMode'];
    };
  }) => void;
}

const CONTROL_MODE_LABELS: Record<UserSettingsState['controlMode'], string> = {
  hybrid_tab: 'Ibrido RDP (Mouse + Tab veloce)',
  keyboard_tab: 'Solo Tastiera (Tab + Invio)',
  mouse_vision: 'Visione Mouse AI',
};

const SPEED_MODE_OPTIONS: Array<{
  key: RdpSpeed;
  label: string;
  desc: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'safe',
    label: 'Sicura 100%',
    desc: 'Massima precisione: 1 azione verificata per volta + audit visivo completo',
    Icon: ShieldCheck,
  },
  {
    key: 'normal',
    label: 'Turbo Intelligente',
    desc: 'Consigliata: scorciatoie prima, micro-zoom 4× solo su icone piccole, passo-passo verificato',
    Icon: Gauge,
  },
  {
    key: 'fast',
    label: 'Veloce',
    desc: 'Rapida 99,99%: azioni a blocchi fulminei + controllo finale Full HD',
    Icon: Zap,
  },
];

const SPEED_MODE_LABEL_MAP: Record<RdpSpeed, string> = {
  safe: 'Sicura 100%',
  normal: 'Turbo Intelligente',
  fast: 'Veloce',
};

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Errore lettura immagine'));
    reader.readAsDataURL(file);
  });
}

export const LiveScreenCompareView: React.FC<LiveScreenCompareViewProps> = ({
  ditta,
  invoices,
  registry,
  settings,
  adeCredentials,
  onDeleteLearnedApp,
  onUpdateSettings,
  onOpenSettings,
  onOpenTestLab,
  onOpenWindowsExe,
  onLiveOverlayChange,
  onRecordCompletedAudit,
}) => {
  const [phase, setPhase] = useState<LivePhase>('idle');
  const [statusDetail, setStatusDetail] = useState('Pronta per condividere lo schermo');
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [screenPolicyBlocked, setScreenPolicyBlocked] = useState(false);
  const [result, setResult] = useState<ScreenCompareResult | null>(null);
  const [lastFrameUrl, setLastFrameUrl] = useState<string | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [showManualUpload, setShowManualUpload] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');
  const [uploadedScreenUrl, setUploadedScreenUrl] = useState<string | null>(null);

  // Effortless mic mode: 1-click toggle by default, or optional hands-free always-open
  const [continuousMic, setContinuousMic] = useState(false);

  // Real Windows PC Control Bridge status (127.0.0.1:47821)
  const [bridgeStatus, setBridgeStatus] = useState<DesktopBridgeStatus>({ connected: false });
  const [checkingBridge, setCheckingBridge] = useState(false);
  const [actionLogs, setActionLogs] = useState<ExecutedActionLog[]>([]);
  const [usingNativeCapture, setUsingNativeCapture] = useState(false);
  const [nativeFrameUrl, setNativeFrameUrl] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameTimerRef = useRef<number | null>(null);
  const screenFileRef = useRef<HTMLInputElement | null>(null);
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
  const remotePttWasHeldRef = useRef<boolean>(false);
  const sendVideoFrameRef = useRef<(base64Jpeg: string, force?: boolean) => void>(() => {});
  const targetMarkerTimerRef = useRef<number | null>(null);
  const [lastTargetMarker, setLastTargetMarker] = useState<{
    x: number;
    y: number;
    label: string;
  } | null>(null);

  // Dual-Brain Autonomous Engine state & pause/resume checkpoint
  const [autonomousCp, setAutonomousCp] = useState<AutonomousTaskCheckpoint | null>(() =>
    loadSavedAutonomousCheckpoint()
  );
  const autonomousCpRef = useRef<AutonomousTaskCheckpoint | null>(autonomousCp);
  autonomousCpRef.current = autonomousCp;
  const autonomousSignalRef = useRef<'none' | 'pause' | 'stop'>('none');
  const autonomousRunningRef = useRef<boolean>(false);
  const autonomousAbortRef = useRef<AbortController | null>(null);
  const autonomousRunIdRef = useRef<number>(0);
  const lastSpokenProgressRef = useRef<string>('');
  const directDesktopActionRef = useRef(false);
  const latestAppOrderRef = useRef<{ id: string; names: string[] } | null>(null);
  const handledAppOrderRef = useRef('');
  /** Last thing said, when it is an e-Bridge order: the exact words beat the paraphrase of the voice model. */
  const latestEbridgeOrderRef = useRef('');
  const [showCompanySheet, setShowCompanySheet] = useState(false);
  const lastToolCallAtRef = useRef<number>(0);
  const lastAutoRoutedUserKeyRef = useRef<string>('');
  const autoRouteTimerRef = useRef<number | null>(null);
  const settingsRef = useRef<UserSettingsState>(settings);
  const adeCredentialsRef = useRef(adeCredentials);
  adeCredentialsRef.current = adeCredentials;
  settingsRef.current = settings;
  const isScreenSharingRef = useRef<boolean>(isScreenSharing);
  isScreenSharingRef.current = isScreenSharing;

  const [showMemoryModal, setShowMemoryModal] = useState(false);
  const [expandStepList, setExpandStepList] = useState(false);
  const [learnedProfiles, setLearnedProfiles] = useState<LearnedAppProfile[]>(() =>
    uiLearningMemory.getAllProfiles()
  );
  const [learningStats, setLearningStats] = useState<LearningStats>(() =>
    uiLearningMemory.getStats()
  );
  const [memoryAutoEvents, setMemoryAutoEvents] = useState<MemoryAutoEvent[]>(() =>
    uiLearningMemory.getAutoEvents()
  );

  useEffect(() => {
    const syncMem = () => {
      setLearnedProfiles(uiLearningMemory.getAllProfiles());
      setLearningStats(uiLearningMemory.getStats());
      setMemoryAutoEvents(uiLearningMemory.getAutoEvents());
    };
    syncMem();
    return uiLearningMemory.subscribe(syncMem);
  }, []);

  const probeDesktopBridge = useCallback(async (showSpinner = false) => {
    if (showSpinner) setCheckingBridge(true);
    const st = await checkDesktopBridgeStatus(1000);
    setBridgeStatus((prev) =>
      prev.connected === st.connected &&
      prev.screenWidth === st.screenWidth &&
      prev.screenHeight === st.screenHeight
        ? prev
        : st
    );
    if (showSpinner) setCheckingBridge(false);
    return st;
  }, []);

  // Poll local Windows bridge status cleanly every 3.5s while idle
  useEffect(() => {
    probeDesktopBridge(false);
    const interval = window.setInterval(() => {
      if (!isScreenSharing) {
        probeDesktopBridge(false);
      }
    }, 3500);
    return () => window.clearInterval(interval);
  }, [isScreenSharing, probeDesktopBridge]);

  // Synchronize chosen speed/precision mode with Windows local bridge
  useEffect(() => {
    if (bridgeStatus.connected) {
      syncDesktopSpeed(settings.rdpSpeed).catch(() => {});
    }
  }, [bridgeStatus.connected, settings.rdpSpeed]);

  const appendActionLog = useCallback((entry: { ok: boolean; toolName: string; label: string }) => {
    const time = new Date().toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setActionLogs((prev) => [
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        time,
        ok: entry.ok,
        toolName: entry.toolName,
        label: entry.label,
      },
      ...prev.slice(0, 24),
    ]);
  }, []);

  const showTargetMarker = useCallback((target: { x: number; y: number; label: string }) => {
    setLastTargetMarker({ x: target.x, y: target.y, label: target.label });
    if (targetMarkerTimerRef.current) {
      window.clearTimeout(targetMarkerTimerRef.current);
    }
    targetMarkerTimerRef.current = window.setTimeout(() => {
      setLastTargetMarker(null);
    }, 2400);
  }, []);

  const launchAutonomousTask = useCallback(
    async (checkpoint: AutonomousTaskCheckpoint, userNote = '', approvedSaveOnce = false) => {
      if (autonomousRunningRef.current || directDesktopActionRef.current) {
        return {
          ok: false,
          status: 'running' as const,
          stepsExecuted: 0,
          summary: 'Un altro lavoro autonomo è già in esecuzione.',
          userMessage: 'Sto già lavorando su un’attività, metti prima in pausa se vuoi cambiarla.',
          checkpoint,
        };
      }

      autonomousSignalRef.current = 'none';
      if (checkpoint.continuousLoop && checkpoint.invoiceCompanyVat && checkpoint.invoiceCompanyVat !== ditta.partitaIva) {
        const msg = 'Per riprendere seleziona la ditta del lotto salvato.';
        setStatusDetail(msg);
        return { ok:false, status:'blocked' as const, stepsExecuted:0, summary:msg, userMessage:msg, checkpoint };
      }
      const runId = ++autonomousRunIdRef.current;
      const abortController = new AbortController();
      autonomousAbortRef.current = abortController;
      autonomousRunningRef.current = true;
      lastSpokenProgressRef.current = '';
      setPhase('fixing');
      setStatusDetail(
        `Motore Autonomo HD (${SPEED_MODE_LABEL_MAP[checkpoint.speedMode]}): ${checkpoint.goal.slice(0, 75)}`
      );

      if (settingsRef.current.blueBorderEnabled) {
        setDesktopBlueBorder(
          true,
          `MOTORE AUTONOMO HD (${SPEED_MODE_LABEL_MAP[checkpoint.speedMode].toUpperCase()}) · ESC PER FERMARE`
        ).catch(() => {});
      }

      let lastCapturedFrame = '';
      try {
        const res = await runAutonomousDesktopLoop(
          checkpoint,
          {
            approvedSaveOnce,
            shouldStopOrPause: () => autonomousSignalRef.current,
            abortSignal: abortController.signal,
            getRequireSaveConfirm: () => settingsRef.current.requireSaveConfirm,
            getSecret: (name) => {
              const creds = adeCredentialsRef.current;
              if (!creds) return '';
              return name === 'ade_user' ? creds.codiceUtente : name === 'ade_password' ? creds.password : creds.pin;
            },
            onCheckpointUpdate: (nextCp) => {
              if (autonomousRunIdRef.current !== runId) return;
              autonomousCpRef.current = nextCp;
              setAutonomousCp(nextCp);
              if (nextCp.progressSummary) {
                setStatusDetail(nextCp.progressSummary);
                // Annuncia ogni passo appena accade: senza questo la voce resta muta finche'
                // TUTTA la catena multi-step non finisce, e sembra che si sia bloccata.
                if (nextCp.progressSummary !== lastSpokenProgressRef.current) {
                  lastSpokenProgressRef.current = nextCp.progressSummary;
                  liveAgent.speakShortStatus(nextCp.progressSummary);
                }
              }
            },
            onLearningUpdate: (info) => {
              if (autonomousRunIdRef.current !== runId) return;
              appendActionLog({
                ok: true,
                toolName: 'ai_learning',
                label: `Imparato (+${info.added}) su ${info.appName}: ${info.detail}`,
              });
            },
            onActionLog: (entry) => {
              if (autonomousRunIdRef.current !== runId) return;
              appendActionLog(entry);
            },
            onTargetLocated: (t) => {
              if (autonomousRunIdRef.current !== runId) return;
              showTargetMarker({ x: t.x, y: t.y, label: t.label });
            },
            onFrame: (afterDataUrl) => {
              if (autonomousRunIdRef.current !== runId) return;
              lastCapturedFrame = afterDataUrl;
              setNativeFrameUrl(afterDataUrl);
              setLastFrameUrl(afterDataUrl);
            },
          },
          userNote
        );

        if (autonomousRunIdRef.current !== runId) {
          return res;
        }

        if (lastCapturedFrame) {
          const rawB64 = lastCapturedFrame.includes(',') ? lastCapturedFrame.split(',')[1] : lastCapturedFrame;
          if (rawB64) {
            sendVideoFrameRef.current(rawB64, true);
          }
        }

        if (res.status === 'completed') {
          setPhase('completed');
        } else if (res.status === 'awaiting_confirm') {
          setPhase('awaiting_confirm');
        } else {
          setPhase(isScreenSharingRef.current ? 'watching' : 'idle');
        }
        setStatusDetail(res.summary || res.userMessage);
        return res;
      } catch {
        if (autonomousRunIdRef.current !== runId) {
          const fallbackCp = autonomousCpRef.current || checkpoint;
          return {
            ok: true,
            status: 'paused' as const,
            stepsExecuted: Math.max(0, fallbackCp.stepCount - checkpoint.stepCount),
            summary: fallbackCp.pauseReason || 'Interrotto dall’utente.',
            userMessage: fallbackCp.pauseReason || 'Interrotto dall’utente.',
            checkpoint: fallbackCp,
          };
        }
        const msg = 'Il lavoro si è interrotto. Verifica la schermata Windows e riprendi dal checkpoint.';
        const paused = { ...(autonomousCpRef.current || checkpoint), status:'paused' as const, pauseReason:msg, progressSummary:msg };
        saveAutonomousCheckpoint(paused);
        autonomousCpRef.current = paused;
        setAutonomousCp(paused);
        setPhase(isScreenSharingRef.current ? 'watching' : 'idle');
        setStatusDetail(msg);
        return { ok:false, status:paused.status, stepsExecuted:paused.stepCount - checkpoint.stepCount, summary:msg, userMessage:msg, checkpoint:paused };
      } finally {
        if (autonomousRunIdRef.current === runId) {
          autonomousRunningRef.current = false;
          if (autonomousAbortRef.current === abortController) {
            autonomousAbortRef.current = null;
          }
          if (isScreenSharingRef.current && settingsRef.current.blueBorderEnabled) {
            setDesktopBlueBorder(
              true,
              'AI LIVE ATTIVA SU WINDOWS · CONTROLLO MOUSE E TASTIERA PRONTO · ESC PER FERMARE'
            ).catch(() => {});
          }
        }
      }
    },
    [appendActionLog, ditta.partitaIva, showTargetMarker]
  );

  const invoiceBatchContext = useCallback(() => {
    // Credentials never go into the goal text: the AI only learns WHICH ones exist and types them
    // with type_secret, so password and PIN stay out of prompts, checkpoints and logs.
    const credSummary = adeCredentials?.codiceUtente
      ? `Credenziali AdE salvate nell app (metodo ${adeCredentials.authMethod.toUpperCase()}): per il login usa type_secret con ade_user e ade_password${adeCredentials.pin ? ' e ade_pin' : ''}; su OTP/CAPTCHA/SPID fermati con needs_user_confirmation.${adeCredentials.codiceFiscaleDelegante ? ` CF Delegante="${adeCredentials.codiceFiscaleDelegante}".` : ''}`
      : 'Nessuna credenziale Fisconline/Entratel salvata: se il portale chiede il login fermati subito con needs_user_confirmation per far accedere l’utente.';
    const goal =
      'Ciclo continuo Agenzia delle Entrate ↔ Buffetti e-Bridge: usa il foglio o XML indicato, altrimenti apri AdE e accedi (pausa su OTP/PIN), cerca e apri/scarica ogni fattura, acquisisci i documenti mancanti senza duplicarli, affianca e confronta tutti i dati fiscali e imposte con e-Bridge, correggi gli errori in e-Bridge, salva secondo modalità attiva e passa automaticamente alla fattura successiva fino al termine o a ESC.';
    const details = `Ditta attiva: ${ditta.ragioneSociale} (P.IVA ${ditta.partitaIva}, Codice e-Bridge ${ditta.codiceDittaEBridge}, Regime IVA ${ditta.regimeIva}). ${credSummary} Modalità salvataggio: ${settingsRef.current.requireSaveConfirm ? 'CHIEDI CONFERMA (posiziona mouse con hover su Salva senza premere e attendi OK)' : 'PIENO CONTROLLO AUTONOMO (clicca Salva, verifica e passa subito alla prossima fattura in ciclo continuo)'}.`;
    return { goal, details };
  }, [adeCredentials, ditta]);

  const handleDesktopToolCalls = useCallback(
    async (calls: LiveToolCallPayload[]) => {
      lastToolCallAtRef.current = Date.now();
      if (autoRouteTimerRef.current) {
        window.clearTimeout(autoRouteTimerRef.current);
        autoRouteTimerRef.current = null;
      }
      const responses = [];
      for (const originalCall of calls) {
        let call = originalCall;
        if (autonomousRunningRef.current || directDesktopActionRef.current) {
          responses.push({ id:call.id, name:call.name, response:{ success:false, error:'Un’attività sta già usando il desktop.' } });
          continue;
        }
        const order = latestAppOrderRef.current;
        if (call.name === 'open_windows_app' && order && order.names.length > 1) {
          if (handledAppOrderRef.current === order.id) {
            responses.push({ id:call.id, name:call.name, response:{ success:false, verificationNote:'Sequenza già eseguita. Usa il risultato del primo comando.' } });
            continue;
          }
          handledAppOrderRef.current = order.id;
          call = { ...call, args: { appNames: order.names } };
        }
        const currentSettings = settingsRef.current;

        if (call.name === 'run_autonomous_task') {
          const goal = latestEbridgeOrderRef.current || String(call.args?.goal || 'Completa operazione richiesta sullo schermo').trim();
          const details = String(call.args?.details || '').trim();
          const requestedMaxSteps = Math.max(10, Math.min(100, Number(call.args?.maxSteps || 60)));

          const batch = !parseEbridgeOrder(goal) && isInvoiceBatchOrder(goal) ? invoiceBatchContext() : null;
          const newCp: AutonomousTaskCheckpoint = {
            taskId: `task_${Date.now()}`,
            goal: batch?.goal || goal,
            details: [batch?.details, details].filter(Boolean).join(' '),
            continuousLoop: Boolean(batch),
            invoiceCompanyVat: batch ? ditta.partitaIva : undefined,
            speedMode: currentSettings.rdpSpeed,
            controlMode: currentSettings.controlMode,
            requireSaveConfirm: currentSettings.requireSaveConfirm,
            stepCount: 0,
            maxSteps: requestedMaxSteps,
            scratchpad: '',
            recentHistory: [],
            lastStepFeedback: '',
            progressSummary: `Avvio (${SPEED_MODE_LABEL_MAP[currentSettings.rdpSpeed]}): ${goal.slice(0, 70)}`,
            status: 'running',
            pauseReason: '',
            updatedAt: new Date().toISOString(),
          };

          const res = await launchAutonomousTask(newCp);
          responses.push({
            id: call.id,
            name: call.name,
            response: {
              success: res.ok,
              status: res.status,
              speedMode: currentSettings.rdpSpeed,
              stepsExecuted: res.stepsExecuted,
              summary: res.summary,
              userMessage: res.userMessage,
            },
          });
          continue;
        }

        if (call.name === 'resume_autonomous_task') {
          const userInstruction = String(call.args?.userInstruction || '').trim();
          const existing = autonomousCpRef.current || loadSavedAutonomousCheckpoint();
          if (!existing) {
            responses.push({
              id: call.id,
              name: call.name,
              response: {
                success: false,
                error: 'Nessun lavoro in pausa salvato. Chiedimi pure cosa vuoi fare da capo.',
              },
            });
            continue;
          }

          const resumedCp: AutonomousTaskCheckpoint = {
            ...existing,
            speedMode: currentSettings.rdpSpeed,
            controlMode: currentSettings.controlMode,
            requireSaveConfirm: currentSettings.requireSaveConfirm,
            maxSteps: Math.max(existing.maxSteps, existing.stepCount + 45),
            status: 'running',
            pauseReason: '',
            updatedAt: new Date().toISOString(),
          };

          const res = await launchAutonomousTask(resumedCp, userInstruction);
          responses.push({
            id: call.id,
            name: call.name,
            response: {
              success: res.ok,
              status: res.status,
              speedMode: currentSettings.rdpSpeed,
              stepsExecuted: res.stepsExecuted,
              summary: res.summary,
              userMessage: res.userMessage,
            },
          });
          continue;
        }

        directDesktopActionRef.current = true;
        autonomousSignalRef.current = 'none';
        const directAbort = new AbortController();
        autonomousAbortRef.current = directAbort;
        const outcome = await executeDesktopToolCall(call, {
          speedMode: currentSettings.rdpSpeed,
          shouldStop: () => autonomousSignalRef.current !== 'none',
          abortSignal: directAbort.signal,
          onAppStep: (label, ok) => appendActionLog({ label, ok, toolName: 'open_app' }),
          onTargetLocated: (target) => showTargetMarker(target),
          onAfterFrame: (afterDataUrl) => {
            setNativeFrameUrl(afterDataUrl);
            setLastFrameUrl(afterDataUrl);
            const rawB64 = afterDataUrl.includes(',') ? afterDataUrl.split(',')[1] : afterDataUrl;
            if (rawB64) {
              sendVideoFrameRef.current(rawB64, true);
            }
          },
        }).finally(() => {
          directDesktopActionRef.current = false;
          if (autonomousAbortRef.current === directAbort) {
            autonomousAbortRef.current = null;
          }
        });
        appendActionLog({
          ok: outcome.ok,
          toolName: call.name || 'azione',
          label: outcome.label,
        });
        responses.push({
          id: call.id,
          name: call.name,
          response: outcome.response,
        });
      }
      return responses;
    },
    [appendActionLog, ditta.partitaIva, invoiceBatchContext, launchAutonomousTask, showTargetMarker]
  );

  const interruptActiveWork = useCallback(
    (mode: 'pause' | 'stop') => {
      autonomousSignalRef.current = mode;
      autonomousRunIdRef.current += 1;
      if (autonomousAbortRef.current) {
        autonomousAbortRef.current.abort();
        autonomousAbortRef.current = null;
      }
      const wasActive =
        autonomousRunningRef.current ||
        directDesktopActionRef.current ||
        autonomousCpRef.current?.status === 'running';
      autonomousRunningRef.current = false;
      directDesktopActionRef.current = false;

      // Immediately interrupt any multi-step key sequence or typing on the Windows PC
      abortDesktopBridgeActions().catch(() => {});

      const reason =
        mode === 'stop'
          ? 'Fermato istantaneamente dall’utente. Puoi comunque riprendere dal punto salvato o azzerare.'
          : 'In pausa su richiesta — pronto a riprendere esattamente da qui.';

      const cur = autonomousCpRef.current;
      if (cur && (cur.status === 'running' || wasActive)) {
        const pausedCp: AutonomousTaskCheckpoint = {
          ...cur,
          status: 'paused',
          pauseReason: reason,
          updatedAt: new Date().toISOString(),
        };
        saveAutonomousCheckpoint(pausedCp);
        autonomousCpRef.current = pausedCp;
        setAutonomousCp(pausedCp);
      }

      if (wasActive) {
        setPhase(isScreenSharingRef.current ? 'watching' : 'idle');
        setStatusDetail(mode === 'stop' ? 'Attività fermata' : 'Attività messa in pausa');
        appendActionLog({
          ok: true,
          toolName: mode === 'stop' ? 'stop_task' : 'pause_task',
          label: mode === 'stop' ? 'Attività fermata istantaneamente.' : 'Attività messa in pausa istantaneamente.',
        });
        if (isScreenSharingRef.current && settingsRef.current.blueBorderEnabled) {
          setDesktopBlueBorder(
            true,
            'AI LIVE ATTIVA SU WINDOWS · CONTROLLO MOUSE E TASTIERA PRONTO · ESC PER FERMARE'
          ).catch(() => {});
        }
      }
    },
    [appendActionLog]
  );

  const handlePttInterrupt = useCallback(() => {
    if (autonomousRunningRef.current || directDesktopActionRef.current) {
      interruptActiveWork('pause');
    }
  }, [interruptActiveWork]);

  const liveAgent = useGeminiLiveAgent({
    voiceEnabled: settings.voiceEnabled,
    voiceName: settings.voiceName,
    pttShortcut: settings.pttShortcut,
    rdpSpeed: settings.rdpSpeed,
    enabledForPtt: isScreenSharing,
    continuousMic,
    desktopBridgeConnected: bridgeStatus.connected,
    onToolCalls: handleDesktopToolCalls,
    onPttStarted: handlePttInterrupt,
  });

  sendVideoFrameRef.current = liveAgent.sendVideoFrame;
  const latestUserTurn = liveAgent.transcripts.filter(t => t.role === 'user').at(-1);
  const appOrder = latestUserTurn ? parseAppOrder(latestUserTurn.text) : [];
  latestAppOrderRef.current = latestUserTurn && appOrder.length > 0
    ? { id: latestUserTurn.id, names: appOrder } : null;
  latestEbridgeOrderRef.current = latestUserTurn && parseEbridgeOrder(latestUserTurn.text) ? latestUserTurn.text : '';

  const { disconnect: disconnectLive, startPtt, stopPtt } = liveAgent;

  const stopSession = useCallback(() => {
    interruptActiveWork('stop');
    if (frameTimerRef.current) {
      window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    disconnectLive();
    setDesktopBlueBorder(false).catch(() => {});
    setUsingNativeCapture(false);
    setNativeFrameUrl(null);
    setIsScreenSharing(false);
    setIsAnalyzing(false);
    setPhase('idle');
    setStatusDetail('Sessione interrotta');
  }, [disconnectLive, interruptActiveWork]);

  const handleManualPauseAutonomous = useCallback(() => {
    interruptActiveWork('pause');
  }, [interruptActiveWork]);

  const handleManualStopAutonomous = useCallback(() => {
    interruptActiveWork('stop');
  }, [interruptActiveWork]);

  const handleManualResumeAutonomous = useCallback(async () => {
    const existing = autonomousCpRef.current || loadSavedAutonomousCheckpoint();
    if (!existing) return;
    const currentSettings = settingsRef.current;
    const resumedCp: AutonomousTaskCheckpoint = {
      ...existing,
      speedMode: currentSettings.rdpSpeed,
      controlMode: currentSettings.controlMode,
      requireSaveConfirm: currentSettings.requireSaveConfirm,
      maxSteps: Math.max(existing.maxSteps, existing.stepCount + 50),
      pendingSaveTarget: null,
      status: 'running',
      pauseReason: '',
      updatedAt: new Date().toISOString(),
    };
    const resumeNote = existing.pendingSaveTarget
      ? 'L’utente ha confermato/salvato: verifica brevemente e passa subito alla fattura successiva continuando il ciclo.'
      : 'Riprendi esattamente dal punto salvato (eventuale OTP/PIN inserito dall’utente) e prosegui con il lavoro.';
    const res = await launchAutonomousTask(resumedCp, resumeNote);
    if (liveAgent.connected && res.userMessage) {
      liveAgent.speakShortStatus(res.userMessage);
    }
  }, [launchAutonomousTask, liveAgent]);

  const handleConfirmHoverSaveAndContinue = useCallback(async () => {
    const existing = autonomousCpRef.current || loadSavedAutonomousCheckpoint();
    if (!existing || !bridgeStatus.connected || autonomousRunningRef.current) return;
    if (existing.status !== 'awaiting_confirm' || !existing.pendingSaveTarget) return;
    const currentSettings = settingsRef.current;
    const resumedCp: AutonomousTaskCheckpoint = {
      ...existing,
      speedMode: currentSettings.rdpSpeed,
      controlMode: currentSettings.controlMode,
      requireSaveConfirm: currentSettings.requireSaveConfirm,
      maxSteps: Math.max(existing.maxSteps, existing.stepCount + 50),
      status: 'running',
      pauseReason: '',
      updatedAt: new Date().toISOString(),
    };
    const res = await launchAutonomousTask(
      resumedCp,
      'Conferma per il solo salvataggio della fattura in attesa. Rileggi identità e pulsante nello screenshot attuale. Se coincidono, esegui una sola azione Salva/Registra con writesInvoice:true. Se incerti chiedi conferma. Verifica poi l’esito.',
      true
    );
    if (liveAgent.connected && res.userMessage) {
      liveAgent.speakShortStatus(res.userMessage);
    }
  }, [bridgeStatus.connected, launchAutonomousTask, liveAgent]);

  const handleDismissAutonomous = useCallback(() => {
    if (autonomousRunningRef.current || directDesktopActionRef.current) {
      interruptActiveWork('stop');
    }
    autonomousCpRef.current = null;
    setAutonomousCp(null);
    saveAutonomousCheckpoint(null);
  }, [interruptActiveWork]);

  const startAutonomousGoal = useCallback(
    async (
      goalText: string,
      details = 'Avviato dal Motore Autonomo HD.',
      opts?: { continuousLoop?: boolean; maxSteps?: number }
    ) => {
      const text = goalText.trim();
      if (!text || !bridgeStatus.connected || autonomousRunningRef.current) return;
      const currentSettings = settingsRef.current;
      const newCp: AutonomousTaskCheckpoint = {
        taskId: `task_${Date.now()}`,
        goal: text,
        details,
        speedMode: currentSettings.rdpSpeed,
        controlMode: currentSettings.controlMode,
        requireSaveConfirm: currentSettings.requireSaveConfirm,
        continuousLoop: Boolean(opts?.continuousLoop),
        invoiceCompanyVat: opts?.continuousLoop ? ditta.partitaIva : undefined,
        pendingSaveTarget: null,
        stepCount: 0,
        maxSteps: opts?.maxSteps ?? (opts?.continuousLoop ? 120 : 60),
        scratchpad: '',
        recentHistory: [],
        lastStepFeedback: '',
        progressSummary: `Avvio (${SPEED_MODE_LABEL_MAP[currentSettings.rdpSpeed]}): ${text.slice(0, 70)}`,
        status: 'running',
        pauseReason: '',
        updatedAt: new Date().toISOString(),
      };
      const res = await launchAutonomousTask(newCp);
      if (liveAgent.connected && res.userMessage) {
        liveAgent.speakShortStatus(res.userMessage);
      }
    },
    [bridgeStatus.connected, ditta.partitaIva, launchAutonomousTask, liveAgent]
  );

  const handleStartContinuousAdeCycle = useCallback(async () => {
    if (!bridgeStatus.connected || autonomousRunningRef.current) return;
    const { goal, details } = invoiceBatchContext();
    await startAutonomousGoal(goal, details, { continuousLoop: true, maxSteps: 140 });
  }, [bridgeStatus.connected, invoiceBatchContext, startAutonomousGoal]);

  // OUTSIDE-THE-BOX SAFETY NET: Direct Voice-Command Auto-Dispatcher!
  // If Gemini Live ever hesitates, refuses ("non posso"), or fails internally ("errore di sistema")
  // without emitting a toolCall, our server-side gemini-helium classifier intercepts the user's
  // exact spoken transcript and launches the HD Autonomous Engine directly!
  useEffect(() => {
    if (!bridgeStatus.connected || !isScreenSharing || liveAgent.transcripts.length === 0) return;

    let latestUserIdx = -1;
    for (let i = liveAgent.transcripts.length - 1; i >= 0; i--) {
      if (liveAgent.transcripts[i].role === 'user') {
        latestUserIdx = i;
        break;
      }
    }
    if (latestUserIdx < 0) return;

    const latestUser = liveAgent.transcripts[latestUserIdx];
    const userText = latestUser.text.trim();
    if (userText.length < 8) return;

    const dedupeKey = `${latestUser.id}:${userText}`;
    if (dedupeKey === lastAutoRoutedUserKeyRef.current) return;

    const aiAfter = liveAgent.transcripts
      .slice(latestUserIdx + 1)
      .filter((t) => t.role === 'ai')
      .map((t) => t.text)
      .join(' ');
    const aiFailedOrRefused =
      /errore di sistema|problema di sistema|non posso|non riesco|non è accessibile|non ho accesso|riprova tra un/i.test(
        aiAfter
      );

    if (autoRouteTimerRef.current) {
      window.clearTimeout(autoRouteTimerRef.current);
      autoRouteTimerRef.current = null;
    }

    const armedAt = Date.now();
    const delayMs = aiFailedOrRefused ? 250 : 2400;

    autoRouteTimerRef.current = window.setTimeout(async () => {
      autoRouteTimerRef.current = null;
      if (autonomousRunningRef.current || directDesktopActionRef.current) return;
      if (lastToolCallAtRef.current >= armedAt - 1500) return;
      if (dedupeKey === lastAutoRoutedUserKeyRef.current) return;

      lastAutoRoutedUserKeyRef.current = dedupeKey;

      try {
        if (parseEbridgeOrder(userText)) {
          await startAutonomousGoal(userText, 'Automazione e-Bridge.');
          return;
        }
        if (isInvoiceBatchOrder(userText)) {
          await handleStartContinuousAdeCycle();
          return;
        }
        if (parseAppOrder(userText).length) {
          handledAppOrderRef.current = latestUser.id;
          await startAutonomousGoal(userText, 'Apertura app in sequenza.');
          return;
        }
        const resp = await fetch(resolveApiUrl('/api/route-voice-command'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcript: userText,
            hasPausedTask: Boolean(
              autonomousCpRef.current &&
                autonomousCpRef.current.status !== 'completed' &&
                autonomousCpRef.current.status !== 'idle'
            ),
          }),
        });
        if (!resp.ok) return;
        const route = (await resp.json()) as {
          intent?: string;
          goal?: string;
          windowAction?: string;
          target?: string;
          closeAll?: boolean;
        };

        // Re-check if Gemini Live emitted a toolCall while routing
        if (autonomousRunningRef.current || lastToolCallAtRef.current >= armedAt - 1500) return;

        if (route.intent === 'autonomous' && route.goal) {
          appendActionLog({
            ok: true,
            toolName: 'voice_router',
            label: `Router Diretto AI: avvio esecuzione autonoma HD ("${route.goal.slice(0, 62)}")`,
          });
          if (isInvoiceBatchOrder(route.goal)) return await handleStartContinuousAdeCycle();
          await startAutonomousGoal(route.goal, 'Avviato automaticamente da comando vocale.');
        } else if (route.intent === 'resume') {
          appendActionLog({
            ok: true,
            toolName: 'voice_router',
            label: 'Router Diretto AI: ripresa lavoro autonomo dal checkpoint',
          });
          await handleManualResumeAutonomous();
        } else if (route.intent === 'window' && route.windowAction) {
          const outcome = await executeDesktopToolCall(
            {
              name: 'close_or_manage_window',
              args: {
                action: route.windowAction,
                windowDescription: route.target || '',
                closeAll: Boolean(route.closeAll),
                includeMinimized: true,
              },
            },
            { speedMode: settingsRef.current.rdpSpeed }
          );
          appendActionLog({
            ok: outcome.ok,
            toolName: 'close_or_manage_window',
            label: outcome.label,
          });
        } else if (route.intent === 'open_app' && route.target) {
          const outcome = await executeDesktopToolCall(
            {
              name: 'open_windows_app',
              args: { appName: route.target },
            },
            { speedMode: settingsRef.current.rdpSpeed }
          );
          appendActionLog({
            ok: outcome.ok,
            toolName: 'open_windows_app',
            label: outcome.label,
          });
        }
      } catch {
        // silent fallback
      }
    }, delayMs);

    return () => {
      if (autoRouteTimerRef.current) {
        window.clearTimeout(autoRouteTimerRef.current);
        autoRouteTimerRef.current = null;
      }
    };
  }, [
    appendActionLog,
    bridgeStatus.connected,
    handleManualResumeAutonomous,
    handleStartContinuousAdeCycle,
    isScreenSharing,
    liveAgent.transcripts,
    startAutonomousGoal,
  ]);

  const onOverlayChangeRef = useRef(onLiveOverlayChange);
  onOverlayChangeRef.current = onLiveOverlayChange;
  const stopSessionRef = useRef(stopSession);
  stopSessionRef.current = stopSession;
  const toggleMicRef = useRef<() => void>(() => {});
  toggleMicRef.current = () => {
    liveAgent.unlockAudio();
    if (liveAgent.isPttActive) {
      stopPtt();
    }
    setContinuousMic((prev) => !prev);
  };

  // Global Windows Ctrl+Space / F9 / ESC detection — LONG-POLL, non setInterval! Chrome rallenta
  // drasticamente i setInterval quando la finestra non e' in primo piano (es. mentre usi Chrome/e-Bridge),
  // quindi Ctrl+Space smetteva di attivare il microfono appena si usciva dall'app. Un fetch "appeso" (il
  // bridge risponde solo quando lo stato tasti cambia davvero, vedi /status lato Python) non viene
  // rallentato allo stesso modo e richiama subito la prossima richiesta appena risponde: funziona anche
  // a finestra non attiva, senza dover tenere cliccata l'app.
  useEffect(() => {
    if (!isScreenSharing || !bridgeStatus.connected) {
      remotePttWasHeldRef.current = false;
      return;
    }
    let cancelled = false;
    const loop = async () => {
      while (!cancelled) {
        try {
          const st = await checkDesktopBridgeStatus(1500, settings.pttShortcut, {
            waitSeconds: 1.1,
            lastPtt: remotePttWasHeldRef.current,
            lastEsc: false,
          });
          if (cancelled) break;
          if (!st.connected) {
            await new Promise((resolve) => window.setTimeout(resolve, 800));
            continue;
          }
          if (st.escPressed) {
            stopSessionRef.current();
            continue;
          }
          if (!continuousMic) {
            if (st.pttHeld && !remotePttWasHeldRef.current) {
              remotePttWasHeldRef.current = true;
              startPtt(true);
            } else if (!st.pttHeld && remotePttWasHeldRef.current) {
              remotePttWasHeldRef.current = false;
              stopPtt();
            }
          }
        } catch {
          if (cancelled) break;
          await new Promise((resolve) => window.setTimeout(resolve, 800));
        }
      }
    };
    loop();
    return () => {
      cancelled = true;
    };
  }, [isScreenSharing, bridgeStatus.connected, continuousMic, settings.pttShortcut, startPtt, stopPtt]);

  // Sync global full-screen blue border overlay (primitives-only dependencies)
  useEffect(() => {
    onOverlayChangeRef.current({
      active: isScreenSharing,
      phase,
      statusDetail,
      isAiSpeaking: liveAgent.isAiSpeaking,
      isPttActive: liveAgent.isPttActive,
      continuousMic,
      onToggleMic: () => toggleMicRef.current(),
      onStop: () => stopSessionRef.current(),
    });
  }, [
    isScreenSharing,
    phase,
    statusDetail,
    liveAgent.isAiSpeaking,
    liveAgent.isPttActive,
    continuousMic,
  ]);

  // Auto-scroll voice transcript to newest message
  useEffect(() => {
    if (transcriptBoxRef.current) {
      transcriptBoxRef.current.scrollTop = transcriptBoxRef.current.scrollHeight;
    }
  }, [liveAgent.transcripts]);

  useEffect(() => {
    return () => {
      autonomousSignalRef.current = 'stop';
      autonomousAbortRef.current?.abort();
      autonomousAbortRef.current = null;
      abortDesktopBridgeActions().catch(() => {});
      if (frameTimerRef.current) window.clearInterval(frameTimerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      setDesktopBlueBorder(false).catch(() => {});
      onOverlayChangeRef.current({
        active: false,
        phase: 'idle',
        statusDetail: '',
        isAiSpeaking: false,
        isPttActive: false,
        onStop: () => {},
      });
    };
  }, []);

  const captureCurrentVideoFrame = useCallback((maxWidth = 1024, quality = 0.72): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return null;
    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
    }
    const canvas = canvasRef.current;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  }, []);

  const handleStartLiveScreen = async () => {
    setErrorMsg(null);
    setScreenPolicyBlocked(false);
    setSavedConfirmed(false);
    setPhase('connecting');

    // Check fresh Windows bridge state right as user clicks Start
    const latestBridge = await probeDesktopBridge(false);

    // SUPERPOWER DEL .EXE: se il Ponte Windows supporta cattura nativa, zero popup browser!
    if (latestBridge.connected && latestBridge.nativeCapture) {
      setStatusDetail('Attivazione cattura schermo nativo Windows + bordo blu...');
      const firstFrame = await fetchDesktopScreenshot(false);
      if (firstFrame) {
        setUsingNativeCapture(true);
        setNativeFrameUrl(firstFrame);
        setLastFrameUrl(firstFrame);
        setIsScreenSharing(true);

        if (settings.blueBorderEnabled) {
          setDesktopBlueBorder(
            true,
            'AI LIVE ATTIVA SU WINDOWS · CONTROLLO MOUSE E TASTIERA PRONTO · ESC PER FERMARE'
          ).catch(() => {});
        }

        setStatusDetail('Connessione voce e controllo reale PC...');
        const connected = await liveAgent.connect(
          `Ditta attiva: ${ditta.ragioneSociale} (P.IVA ${ditta.partitaIva}). Controllo RDP: ${CONTROL_MODE_LABELS[settings.controlMode]}. Conferma salvataggio: ${settings.requireSaveConfirm ? 'Sì' : 'Automatico'}.`,
          true
        );

        setPhase('watching');
        setStatusDetail('Controllo PC Windows ATTIVO · Clicca "Parla con AI" o premi F9 / Ctrl+Space');

        // Send first frame right away, then 1 FPS native Windows capture loop
        liveAgent.sendVideoFrame(firstFrame);
        if (frameTimerRef.current) window.clearInterval(frameTimerRef.current);
        frameTimerRef.current = window.setInterval(async () => {
          if (autonomousRunningRef.current) return;
          const shot = await fetchDesktopScreenshot(false, 900);
          if (shot && !autonomousRunningRef.current) {
            setNativeFrameUrl(shot);
            liveAgent.sendVideoFrame(shot);
          }
        }, 1000);

        if (connected) {
          liveAgent.speakShortStatus(
            'Saluta in 6 parole dicendo che vedi Windows e puoi cliccare subito.'
          );
        }
        return;
      }
    }

    setUsingNativeCapture(false);
    setStatusDetail('Seleziona la finestra Remote Desktop o lo schermo intero...');

    try {
      const mediaStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 5, max: 10 },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      streamRef.current = mediaStream;
      setIsScreenSharing(true);

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        await videoRef.current.play().catch(() => {});
      }

      const videoTrack = mediaStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopSession();
        };
      }

      if (latestBridge.connected && settings.blueBorderEnabled) {
        setDesktopBlueBorder(
          true,
          'AI LIVE ATTIVA SU WINDOWS · CONTROLLO MOUSE E TASTIERA PRONTO · ESC PER FERMARE'
        ).catch(() => {});
      }

      setStatusDetail('Connessione voce e visione AI in diretta...');
      const connected = await liveAgent.connect(
        `Ditta attiva: ${ditta.ragioneSociale} (P.IVA ${ditta.partitaIva}). Controllo RDP: ${CONTROL_MODE_LABELS[settings.controlMode]}. Conferma salvataggio: ${settings.requireSaveConfirm ? 'Sì' : 'Automatico'}.`,
        latestBridge.connected
      );

      setPhase('watching');
      setStatusDetail(
        latestBridge.connected
          ? 'Controllo PC Windows ATTIVO · Clicca "Parla con AI" o premi F9 / Ctrl+Space'
          : 'Solo Visione Browser · Clicca "Parla con AI" per fare domande'
      );

      if (frameTimerRef.current) window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = window.setInterval(() => {
        if (autonomousRunningRef.current) return;
        const frame = captureCurrentVideoFrame(768, 0.62);
        if (frame) {
          liveAgent.sendVideoFrame(frame);
        }
      }, 1000);

      if (connected) {
        liveAgent.speakShortStatus(
          latestBridge.connected
            ? 'Saluta in 6 parole dicendo che vedi Windows e puoi cliccare subito.'
            : 'Saluta in 8 parole dicendo che vedi lo schermo in diretta.'
        );
      }
    } catch (err: unknown) {
      setPhase('idle');
      setIsScreenSharing(false);
      setStatusDetail('Condivisione schermo non attiva');
      const errObj = err as { name?: string; message?: string };
      const name = errObj?.name || '';
      const msg = (errObj?.message || '').toLowerCase();
      const blockedByPolicy =
        msg.includes('permissions policy') ||
        msg.includes('display-capture') ||
        msg.includes('disallowed') ||
        (name === 'NotAllowedError' &&
          window.self !== window.top &&
          !msg.includes('denied by user') &&
          !msg.includes('cancel'));

      if (blockedByPolicy) {
        setScreenPolicyBlocked(true);
        setErrorMsg(
          'Il riquadro di anteprima del browser blocca la condivisione dello schermo. Apri l’app in una nuova scheda oppure avvia l’App Windows (.exe).'
        );
      } else if (name === 'NotAllowedError') {
        setErrorMsg(
          'Condivisione schermo annullata. Premi "Avvia Condivisione Schermo + AI Live" per scegliere una finestra o lo schermo intero.'
        );
        if (window.self !== window.top) setScreenPolicyBlocked(true);
      } else {
        setErrorMsg('Impossibile avviare la condivisione schermo su questo browser.');
      }
    }
  };

  const handleAnalyzeScreenNow = async () => {
    setErrorMsg(null);
    setSavedConfirmed(false);

    let frame: string | null = null;
    if (usingNativeCapture || (bridgeStatus.connected && bridgeStatus.nativeCapture && isScreenSharing)) {
      frame = (await fetchDesktopScreenshot(true)) || nativeFrameUrl;
    } else if (isScreenSharing) {
      frame = captureCurrentVideoFrame(1400, 0.85);
    } else {
      frame = uploadedScreenUrl;
    }

    if (!frame) {
      setErrorMsg('Avvia prima la condivisione schermo oppure carica un’immagine dello schermo di e-Bridge.');
      return;
    }

    setLastFrameUrl(frame);
    setIsAnalyzing(true);
    setPhase('fixing');
    setStatusDetail('Confronto campi Agenzia delle Entrate ↔ Buffetti e-Bridge...');
    liveAgent.pushWorkContext(
      'STATO LAVORO: Sto eseguendo il confronto strutturato campo-per-campo tra Agenzia delle Entrate e Buffetti e-Bridge sullo schermo.'
    );

    const refInvoice = invoices.find((i) => i.id === selectedInvoiceId);
    const adeXmlSummaryObj = refInvoice
      ? {
          numero: refInvoice.numero,
          dataDocumento: refInvoice.dataDocumento,
          fornitore: refInvoice.cedente.denominazione,
          partitaIva: refInvoice.cedente.partitaIva,
          totaleDocumento: refInvoice.importoTotaleDocumento,
          imponibile: refInvoice.totaleImponibile,
          imposta: refInvoice.totaleImposta,
        }
      : undefined;

    const mimeMatch = frame.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const detectedMime = mimeMatch ? mimeMatch[1] : 'image/jpeg';

    const requestBody = adeXmlSummaryObj
      ? {
          mode: 'image_and_xml',
          eBridgeImageBase64: frame,
          eBridgeMimeType: detectedMime,
          adeXmlSummary: adeXmlSummaryObj,
          dittaContext: {
            ragioneSociale: ditta.ragioneSociale,
            partitaIva: ditta.partitaIva,
            codiceDittaEBridge: ditta.codiceDittaEBridge,
          },
          registryContacts: registry.slice(0, 20).map((r) => ({
            partitaIva: r.partitaIva,
            denominazioneCanonica: r.denominazioneCanonica,
          })),
        }
      : {
          mode: 'split_single',
          combinedImageBase64: frame,
          combinedMimeType: detectedMime,
          dittaContext: {
            ragioneSociale: ditta.ragioneSociale,
            partitaIva: ditta.partitaIva,
            codiceDittaEBridge: ditta.codiceDittaEBridge,
          },
          registryContacts: registry.slice(0, 20).map((r) => ({
            partitaIva: r.partitaIva,
            denominazioneCanonica: r.denominazioneCanonica,
          })),
        };

    try {
      const resp = await fetch(resolveApiUrl('/api/compare-screens'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Errore durante l’analisi dello schermo.');
      }

      const parsedResult = data as ScreenCompareResult;
      setResult(parsedResult);

      const diffFields = parsedResult.fields.filter((f) => f.status !== 'match');
      liveAgent.pushWorkContext(
        `ANALISI COMPLETATA: Fattura ${parsedResult.invoiceMeta.numero || 'N.D.'} (${parsedResult.invoiceMeta.controparte || 'fornitore'}). Differenze trovate: ${diffFields.length}. Dettaglio: ${diffFields.map((d) => `${d.fieldName}: e-Bridge "${d.eBridgeValue}" vs AdE "${d.adeValue}"`).join('; ') || 'nessuna differenza'}.`
      );

      if (diffFields.length === 0) {
        setPhase('completed');
        setStatusDetail('Nessun errore trovato: i dati in e-Bridge coincidono');
        liveAgent.speakShortStatus(
          'Comunica in una frase brevissima che i dati in e-Bridge coincidono con Agenzia delle Entrate e non ci sono errori.'
        );
        commitAuditRecord(parsedResult, true, settings.requireSaveConfirm ? 'confirm_first' : 'auto_save');
      } else if (settings.requireSaveConfirm) {
        setPhase('awaiting_confirm');
        setStatusDetail(`Trovate ${diffFields.length} differenze — controlla e conferma prima di salvare`);
        liveAgent.speakShortStatus(
          `Ho trovato ${diffFields.length} differenze su ${parsedResult.invoiceMeta.controparte || 'questa fattura'}. Elencale in una frase rapidissima e chiedi conferma per salvare.`
        );
      } else {
        setPhase('completed');
        setSavedConfirmed(true);
        setStatusDetail(`Verificate ${diffFields.length} differenze — salvataggio automatico registrato`);
        liveAgent.speakShortStatus(
          `Ho rilevato e registrato ${diffFields.length} correzioni in modalità automatica. Rispondi in una frase breve.`
        );
        commitAuditRecord(parsedResult, true, 'auto_save');
      }
    } catch (err: unknown) {
      setPhase(isScreenSharing ? 'watching' : 'idle');
      setStatusDetail('Errore analisi schermo');
      setErrorMsg(formatAiNetworkError(err, 'Analisi non riuscita.'));
    } finally {
      setIsAnalyzing(false);
    }
  };

  const commitAuditRecord = (
    compareRes: ScreenCompareResult,
    saved: boolean,
    saveMode: 'confirm_first' | 'auto_save'
  ) => {
    const diffCount = compareRes.fields.filter((f) => f.status !== 'match').length;
    const localAudit: ScreenAuditRecord = {
      id: `scr_${Date.now()}`,
      dittaId: ditta.id,
      checkedAt: new Date().toISOString(),
      mode: selectedInvoiceId ? 'image_and_xml' : 'split_single',
      result: compareRes,
      completed: true,
      savedInEBridge: saved,
      saveModeUsed: saveMode === 'auto_save' ? 'auto' : 'confirmed',
      controlModeUsed: settings.controlMode,
    };

    onRecordCompletedAudit({
      localAudit,
      cloudSummary: {
        dittaName: ditta.ragioneSociale,
        invoiceNumber: compareRes.invoiceMeta.numero || 'N.D.',
        supplierName: compareRes.invoiceMeta.controparte || 'Controparte',
        status:
          !compareRes.eBridgeScreenDetected && !compareRes.adeSourceDetected
            ? 'unreadable'
            : diffCount > 0
            ? 'discrepancies_found'
            : 'match',
        summary: compareRes.summary || 'Confronto schermo completato',
        diffCount,
        savedInEBridge: saved,
        saveModeUsed: saveMode,
        controlModeUsed: settings.controlMode,
      },
    });
  };

  const handleConfirmSave = () => {
    if (!result) return;
    setSavedConfirmed(true);
    setPhase('completed');
    setStatusDetail('Conferma registrata e salvata nello storico cloud');
    commitAuditRecord(result, true, 'confirm_first');
    liveAgent.speakShortStatus('Perfetto, conferma salvata. Dimmi quando sei pronta per la prossima fattura.');
  };

  const toggleFieldFixed = (idx: number) => {
    setResult((prev) => {
      if (!prev) return prev;
      const nextFields = prev.fields.map((f, i) =>
        i === idx ? { ...f, fixedInEBridge: !f.fixedInEBridge } : f
      );
      return { ...prev, fields: nextFields };
    });
  };

  const diffCount = useMemo(
    () => (result ? result.fields.filter((f) => f.status !== 'match').length : 0),
    [result]
  );

  const layoutGridClass =
    settings.layoutMode === 'sidebar_compact'
      ? 'grid-cols-1 xl:grid-cols-12'
      : settings.layoutMode === 'doc_verify'
      ? 'grid-cols-1 lg:grid-cols-2'
      : 'grid-cols-1 xl:grid-cols-12';

  const leftColClass =
    settings.layoutMode === 'sidebar_compact'
      ? 'xl:col-span-5'
      : settings.layoutMode === 'doc_verify'
      ? ''
      : 'xl:col-span-7';

  const rightColClass =
    settings.layoutMode === 'sidebar_compact'
      ? 'xl:col-span-7'
      : settings.layoutMode === 'doc_verify'
      ? ''
      : 'xl:col-span-5';

  const pipelineStepIndex =
    phase === 'idle'
      ? 0
      : phase === 'connecting'
      ? 1
      : phase === 'watching'
      ? 2
      : phase === 'fixing'
      ? 3
      : 4;

  const micIsOpen = liveAgent.isPttActive || continuousMic;

  const scalettaButton = (
    <button
      type="button"
      disabled={autonomousCp?.status === 'running'}
      onClick={() => startAutonomousGoal('Fai la scaletta di oggi', 'Automazione e-Bridge.')}
      title="e-Bridge: chiede le fatture ad AdE, poi le sistema e le registra una azienda alla volta"
      className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
    >
      <ListOrdered className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
      Scaletta di oggi
    </button>
  );

  const companySheetButton = (
    <button
      type="button"
      onClick={() => setShowCompanySheet(true)}
      title="Consulta il tabellone IVA e scegli il foglio delle aziende"
      className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0"
    >
      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
      Foglio aziende
    </button>
  );

  return (
    <div className={`space-y-5 min-w-0 ${isScreenSharing ? 'pb-16' : ''}`}>
      {showCompanySheet && <CompanySheetModal
        onClose={() => setShowCompanySheet(false)}
        running={!bridgeStatus.connected || autonomousCp?.status === 'running'}
        onPrepare={code => {
          setShowCompanySheet(false);
          void startAutonomousGoal('Prepara il tabellone di ' + code, 'Controllo prima nota e aggiornamento tabellone.');
        }}
      />}
      {/* Clean Header + 3 Speed/Precision Modes + Layout Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <h1 className="text-lg lg:text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Assistente AI Live — Remote Desktop & e-Bridge
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Controllo: <strong className="text-slate-800 dark:text-slate-200">{CONTROL_MODE_LABELS[settings.controlMode]}</strong> · Velocità:{' '}
            <strong className="text-slate-800 dark:text-slate-200">{SPEED_MODE_LABEL_MAP[settings.rdpSpeed]}</strong> · Autonomia:{' '}
            <strong className={settings.requireSaveConfirm ? 'text-slate-800 dark:text-slate-200' : 'text-amber-700 dark:text-amber-400'}>
              {settings.requireSaveConfirm ? 'Chiedi prima di salvare' : 'Pieno controllo autonomo'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dual Autonomy Mode Switcher: Ask Before Saving (hover on Save) vs Full Autonomous Control */}
          <div
            className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/80 p-1"
            role="group"
            aria-label="Modalità conferma salvataggio o pieno controllo"
          >
            <button
              type="button"
              title="Prima di salvare in e-Bridge l’AI posiziona il mouse su Salva senza cliccare e attende il tuo OK"
              onClick={() => onUpdateSettings({ requireSaveConfirm: true })}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                settings.requireSaveConfirm
                  ? 'bg-[#0F2942] dark:bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Chiedi prima di salvare
            </button>
            <button
              type="button"
              title="Pieno controllo del PC: l’AI salva da sola in e-Bridge e passa subito alla fattura successiva senza restrizioni"
              onClick={() => onUpdateSettings({ requireSaveConfirm: false })}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                !settings.requireSaveConfirm
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              Pieno controllo
            </button>
          </div>

          {/* 3 Calibrated Speed/Precision Modes — switchable on the fly */}
          <div
            className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/80 p-1"
            role="group"
            aria-label="Modalità precisione e velocità"
          >
            {SPEED_MODE_OPTIONS.map(({ key, label, desc, Icon }) => {
              const active = settings.rdpSpeed === key;
              return (
                <button
                  key={key}
                  type="button"
                  title={desc}
                  onClick={() => onUpdateSettings({ rdpSpeed: key })}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? key === 'safe'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : key === 'fast'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/80 p-1">
            {(
              [
                ['studio', 'Studio', LayoutGrid],
                ['sidebar_compact', 'Compatto', PanelRight],
                ['doc_verify', 'Affiancato', Columns2],
              ] as [WorkspaceLayoutMode, string, React.ComponentType<{ className?: string }>][]
            ).map(([modeKey, label, Icon]) => (
              <button
                key={modeKey}
                type="button"
                onClick={() => onUpdateSettings({ layoutMode: modeKey })}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  settings.layoutMode === modeKey
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* UNMISTAKABLE PC CONTROL STATUS BANNER — clean single-elevation surface */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
          bridgeStatus.connected
            ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 text-emerald-950 dark:text-emerald-200'
            : 'border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 text-amber-950 dark:text-amber-200'
        }`}
      >
        <div className="flex items-start gap-2.5 max-w-2xl">
          <MousePointerClick
            className={`h-4 w-4 shrink-0 mt-0.5 ${
              bridgeStatus.connected
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          />
          <div>
            <div className="font-semibold">
              {bridgeStatus.connected
                ? `Controllo PC Windows attivo (${bridgeStatus.screenWidth}×${bridgeStatus.screenHeight}) — Mouse e tastiera pronti`
                : 'Solo visione browser — Avvia l’app Windows per muovere mouse e tastiera'}
            </div>
            <p className="mt-0.5 text-[11px] opacity-85 leading-relaxed">
              {bridgeStatus.connected
                ? 'Quando parli con l’assistente può cliccare, chiudere o ridurre finestre, aprire app e compilare campi in tempo reale su Windows.'
                : 'Nel browser l’assistente vede lo schermo e ti risponde a voce; per agire fisicamente sulle finestre di Windows apri Ponte e-Bridge Desktop.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!bridgeStatus.connected && (
            <button
              type="button"
              onClick={onOpenWindowsExe}
              className="flex items-center gap-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 hover:bg-[#173a5e] dark:hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
            >
              <Laptop className="h-3.5 w-3.5" />
              Attiva Controllo PC
            </button>
          )}
          <button
            type="button"
            disabled={checkingBridge}
            onClick={() => probeDesktopBridge(true)}
            className="flex items-center gap-1.5 rounded-lg border border-current/20 bg-white/85 dark:bg-slate-900/80 px-3 py-1.5 text-xs font-medium hover:bg-white dark:hover:bg-slate-900 whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingBridge ? 'animate-spin' : ''}`} />
            {checkingBridge ? 'Controllo...' : 'Rileva PC'}
          </button>
        </div>
      </div>

      {/* Clear 4-Step Unified Pipeline + Single-Focal Action Controls */}
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="relative grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800/80">
          <div
            aria-hidden="true"
            className="hidden sm:block absolute left-0 top-0 h-0.5 bg-gradient-to-r from-sky-500 to-emerald-500 transition-[width] duration-500 ease-out"
            style={{ width: `${Math.min(100, (pipelineStepIndex / 4) * 100)}%` }}
          />
          {[
            { num: 1, title: 'Connessa', desc: 'Avvia condivisione schermo' },
            { num: 2, title: 'Lettura schermo', desc: 'Guarda AdE + e-Bridge live' },
            { num: 3, title: 'Azione & Verifica', desc: 'Clicca, usa Tab o confronta' },
            {
              num: 4,
              title: 'Conferma / Fatto',
              desc: settings.requireSaveConfirm ? 'Attende il tuo OK' : 'Salvataggio automatico',
            },
          ].map((step) => {
            const activeStep = pipelineStepIndex === step.num;
            const doneStep = pipelineStepIndex > step.num || (phase === 'completed' && step.num === 4);
            return (
              <div
                key={step.num}
                className={`px-4 py-3 transition-colors duration-300 ${
                  activeStep
                    ? 'bg-sky-50/60 dark:bg-sky-950/35'
                    : doneStep
                    ? 'bg-emerald-50/35 dark:bg-emerald-950/15'
                    : 'bg-transparent'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold font-mono transition-all duration-300 ${
                      doneStep
                        ? 'bg-emerald-600 text-white'
                        : activeStep
                        ? 'bg-sky-600 text-white scale-110 ring-4 ring-sky-200/70 dark:ring-sky-900/60'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {doneStep ? <Check className="h-3 w-3" /> : step.num}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {step.title}
                  </span>
                </div>
                <p className="mt-1 pl-7 text-[11px] text-slate-500 dark:text-slate-400">{step.desc}</p>
              </div>
            );
          })}
        </div>

        {/* Primary Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {!isScreenSharing ? (
              <>
                <button
                  type="button"
                  onClick={handleStartLiveScreen}
                  className="flex items-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:shadow-md active:scale-[0.97] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                >
                  <Monitor className="h-4 w-4" />
                  Avvia Condivisione Schermo + AI Live
                </button>
                {bridgeStatus.connected && (
                  <button
                    type="button"
                    disabled={autonomousCp?.status === 'running'}
                    onClick={handleStartContinuousAdeCycle}
                    title="Avvia il ciclo continuo Agenzia delle Entrate ↔ e-Bridge su tutte le fatture"
                    className="flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                    Avvia Ciclo AdE ↔ e-Bridge
                  </button>
                )}
                {bridgeStatus.connected && scalettaButton}
                {companySheetButton}
              </>
            ) : (
              <>
                {/* PRIMARY PUSH-TO-TALK BUTTON (Ctrl+Space hold or mouse press-and-hold; or close hands-free mic when continuousMic is ON) */}
                <button
                  type="button"
                  onPointerDown={() => {
                    if (continuousMic) return;
                    liveAgent.unlockAudio();
                    startPtt(true);
                  }}
                  onPointerUp={() => {
                    if (continuousMic) {
                      setContinuousMic(false);
                      return;
                    }
                    stopPtt();
                  }}
                  onPointerLeave={() => {
                    if (!continuousMic && liveAgent.isPttActive) {
                      stopPtt();
                    }
                  }}
                  onPointerCancel={() => {
                    if (!continuousMic && liveAgent.isPttActive) {
                      stopPtt();
                    }
                  }}
                  className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-all whitespace-nowrap shadow-xs hover:shadow-md active:scale-[0.97] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
                    micIsOpen
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : liveAgent.isExecutingTool
                      ? 'bg-indigo-600 text-white'
                      : liveAgent.isProcessingReply
                      ? 'bg-sky-600 text-white'
                      : 'bg-[#0F2942] dark:bg-sky-600 hover:bg-[#173a5e] dark:hover:bg-sky-500 text-white'
                  }`}
                >
                  {liveAgent.isExecutingTool ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      <span>Eseguo azione sul PC...</span>
                    </>
                  ) : micIsOpen ? (
                    <>
                      <Mic className="h-4 w-4 shrink-0" />
                      <span>
                        {continuousMic
                          ? 'Microfono sempre aperto · Clicca per chiudere'
                          : `Ti ascolto · Rilascia ${settings.pttShortcut} per inviare`}
                      </span>
                      <span className="flex items-end gap-0.5 h-3.5 w-7" aria-hidden="true">
                        {[15, 35, 60, 85].map((threshold, idx) => (
                          <span
                            key={idx}
                            className={`w-1 rounded-full transition-all ${
                              liveAgent.micLevel >= threshold ? 'bg-white h-3.5' : 'bg-white/35 h-1.5'
                            }`}
                          />
                        ))}
                      </span>
                    </>
                  ) : liveAgent.isProcessingReply ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      <span>Risposta in corso...</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4 shrink-0" />
                      <span>Tieni premuto {settings.pttShortcut} per parlare</span>
                    </>
                  )}
                </button>

                {/* Hands-Free Switch so Ctrl+Space is never an obstacle */}
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={continuousMic}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setContinuousMic(next);
                      if (next && liveAgent.isPttActive) {
                        stopPtt();
                      }
                    }}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  Microfono sempre aperto
                </label>

                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={handleAnalyzeScreenNow}
                  className="flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-all active:scale-[0.97] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                >
                  {isAnalyzing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileSearch className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  )}
                  {isAnalyzing ? 'Analisi...' : 'Confronta AdE ↔ e-Bridge'}
                </button>

                {bridgeStatus.connected && (
                  <button
                    type="button"
                    disabled={autonomousCp?.status === 'running'}
                    onClick={handleStartContinuousAdeCycle}
                    title="Avvia il ciclo continuo Agenzia delle Entrate ↔ e-Bridge su tutte le fatture"
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    Ciclo AdE ↔ e-Bridge
                  </button>
                )}
                {bridgeStatus.connected && scalettaButton}
                {companySheetButton}

                <button
                  type="button"
                  onClick={stopSession}
                  className="flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-3 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50 transition-all active:scale-[0.97] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                >
                  <MonitorOff className="h-4 w-4" />
                  Ferma (ESC)
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                const next = !settings.voiceEnabled;
                onUpdateSettings({ voiceEnabled: next });
                if (next) liveAgent.unlockAudio();
              }}
              className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {settings.voiceEnabled ? (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  Voce AI Attiva
                </>
              ) : (
                <>
                  <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                  Voce AI Muta
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowMemoryModal(true)}
              title="Visualizza tutti i tasti, campi e flussi imparati automaticamente dall'AI"
              className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Brain className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              Memoria AI
              {learningStats.totalItems > 0 && (
                <span className="ml-0.5 rounded bg-indigo-50 dark:bg-indigo-950/70 px-1.5 py-0.5 text-[10px] font-semibold font-mono text-indigo-700 dark:text-indigo-300">
                  {learningStats.totalItems}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowManualUpload((v) => !v)}
              className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {showManualUpload ? 'Chiudi Foto/XML' : 'Carica Foto / XML'}
            </button>
          </div>
        </div>

        {/* Dual-Brain Autonomous Task Progress & Pause/Resume Checkpoint Bar */}
        {autonomousCp && autonomousCp.status !== 'idle' && (
          <div
            className={`border-t px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
              autonomousCp.status === 'running'
                ? 'border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/35 text-indigo-950 dark:text-indigo-100'
                : autonomousCp.status === 'completed'
                ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100'
                : 'border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {autonomousCp.status === 'running' ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              ) : autonomousCp.status === 'completed' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Pause className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>
                    {autonomousCp.status === 'running'
                      ? 'Lavoro autonomo Full HD in corso'
                      : autonomousCp.status === 'completed'
                      ? 'Lavoro autonomo completato e verificato'
                      : autonomousCp.status === 'awaiting_confirm'
                      ? 'In attesa della tua conferma'
                      : 'Lavoro salvato in pausa'}
                  </span>
                  <span className="font-mono text-[11px] opacity-75">
                    · {SPEED_MODE_LABEL_MAP[autonomousCp.speedMode]} · Step {autonomousCp.stepCount}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] opacity-90 truncate max-w-2xl">
                  {autonomousCp.progressSummary || autonomousCp.goal}
                </p>
                {autonomousCp.pauseReason && autonomousCp.status !== 'running' && autonomousCp.status !== 'completed' && (
                  <p className="mt-0.5 text-[11px] opacity-80">
                    {autonomousCp.pauseReason} — Puoi cliccare <strong>Riprendi da qui</strong> oppure dire <em>&quot;continua&quot;</em> a voce.
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {autonomousCp.status === 'running' ? (
                <>
                  <button
                    type="button"
                    onClick={handleManualPauseAutonomous}
                    className="flex items-center gap-1.5 rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-200 hover:bg-indigo-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Pause className="h-3.5 w-3.5" />
                    Pausa
                  </button>
                  <button
                    type="button"
                    onClick={handleManualStopAutonomous}
                    className="flex items-center gap-1.5 rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 whitespace-nowrap"
                  >
                    <Square className="h-3 w-3" />
                    Ferma
                  </button>
                </>
              ) : autonomousCp.status === 'completed' ? (
                <button
                  type="button"
                  onClick={handleDismissAutonomous}
                  className="flex items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-800 bg-white/80 dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-200 hover:bg-white whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  Chiudi
                </button>
              ) : (
                <>
                  {autonomousCp.status === 'awaiting_confirm' && autonomousCp.pendingSaveTarget ? (
                    <>
                      <button
                        type="button"
                        disabled={!bridgeStatus.connected}
                        onClick={handleConfirmHoverSaveAndContinue}
                        className="flex items-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Salva e passa alla prossima
                      </button>
                      <button
                        type="button"
                        disabled={!bridgeStatus.connected}
                        onClick={handleManualResumeAutonomous}
                        className="flex items-center gap-1.5 rounded-md border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-slate-800 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 whitespace-nowrap shrink-0"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Ho salvato io, continua
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!bridgeStatus.connected}
                      onClick={handleManualResumeAutonomous}
                      className="flex items-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Riprendi da qui
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDismissAutonomous}
                    className="flex items-center gap-1 rounded-md border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-white whitespace-nowrap shrink-0"
                  >
                    <X className="h-3.5 w-3.5" />
                    Azzera
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Mini-lista compatta live in alto: scaletta degli step pianificati e spuntati in tempo reale */}
        {autonomousCp && Array.isArray(autonomousCp.taskPlan) && autonomousCp.taskPlan.length > 0 && (() => {
          const steps = autonomousCp.taskPlan!;
          const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
          const visibleSteps = expandStepList ? steps : steps.slice(0, 6);
          const hasHidden = steps.length > 6;
          return (
            <div className="border-t border-slate-200/80 dark:border-slate-800/80 px-4 py-2 bg-slate-50/75 dark:bg-slate-950/35">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <ListOrdered className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Scaletta step
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {doneCount}/{steps.length} completati
                  </span>
                </div>
                {hasHidden && (
                  <button
                    type="button"
                    onClick={() => setExpandStepList((v) => !v)}
                    className="flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    {expandStepList ? (
                      <>
                        Mostra meno <ChevronUp className="h-3 w-3" />
                      </>
                    ) : (
                      <>
                        Tutti ({steps.length}) <ChevronDown className="h-3 w-3" />
                      </>
                    )}
                  </button>
                )}
              </div>

              <ol className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]">
                {visibleSteps.map((st, idx) => (
                  <li
                    key={st.id || idx}
                    title={st.note || st.title}
                    className={`flex items-center gap-1.5 min-w-0 max-w-full ${
                      st.status === 'done'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : st.status === 'active'
                        ? 'text-indigo-700 dark:text-indigo-300 font-semibold'
                        : st.status === 'failed'
                        ? 'text-red-600 dark:text-red-400 font-medium'
                        : st.status === 'skipped'
                        ? 'text-slate-400 dark:text-slate-500 line-through'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {st.status === 'done' ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : st.status === 'active' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : st.status === 'failed' ? (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    ) : st.status === 'skipped' ? (
                      <SkipForward className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Circle className="h-3 w-3 shrink-0 opacity-60" />
                    )}
                    <span className="font-mono tabular-nums text-[10.5px] opacity-75 shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="truncate max-w-[260px]">{st.title}</span>
                  </li>
                ))}
              </ol>
            </div>
          );
        })()}

        {/* Coda multi-fattura/file: visibile solo quando l'agente sta lavorando un batch (2+ elementi) */}
        {autonomousCp && Array.isArray(autonomousCp.queueState) && autonomousCp.queueState.length > 0 && (
          <div className="border-t border-slate-100 dark:border-slate-800/80 px-4 py-2.5 bg-slate-50/60 dark:bg-slate-950/25">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              <ListOrdered className="h-3.5 w-3.5" />
              Coda fatture/file (
              {autonomousCp.queueState.filter((q) => q.status === 'done').length}/{autonomousCp.queueState.length} completati)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {autonomousCp.queueState.map((q) => (
                <span
                  key={q.id}
                  title={q.note || q.name}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium max-w-[220px] ${
                    q.status === 'done'
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                      : q.status === 'active'
                      ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300'
                      : q.status === 'failed'
                      ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {q.status === 'done' ? (
                    <Check className="h-3 w-3 shrink-0" />
                  ) : q.status === 'active' ? (
                    <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                  ) : q.status === 'failed' ? (
                    <AlertCircle className="h-3 w-3 shrink-0" />
                  ) : null}
                  <span title={q.note} className="truncate">{q.name}{q.status === 'failed' && q.note ? ` · ${q.note}` : ''}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Helpful tiny keyboard hint while screen-sharing */}
        {isScreenSharing && (
          <div className="border-t border-slate-100 dark:border-slate-800/80 px-4 py-2 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-950/30">
            <span>
              Tieni premuto{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">{settings.pttShortcut}</strong>{' '}
              (o <strong className="font-mono text-slate-700 dark:text-slate-200">F9</strong>) per parlare ovunque su Windows, oppure spunta{' '}
              <strong>Microfono sempre aperto</strong> per parlare a mani libere.
            </span>
            {!bridgeStatus.connected && (
              <span className="text-amber-700 dark:text-amber-400">
                Nota: senza l’App Windows, la tastiera risponde solo quando questa scheda è attiva.
              </span>
            )}
          </div>
        )}

        {/* Optional Manual Screenshot / XML fallback */}
        {showManualUpload && (
          <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={screenFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const dataUrl = await fileToDataUrl(file);
                  setUploadedScreenUrl(dataUrl);
                  setLastFrameUrl(dataUrl);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => screenFileRef.current?.click()}
                className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" />
                {uploadedScreenUrl ? 'Cambia Screenshot e-Bridge' : 'Carica Screenshot Schermo'}
              </button>

              {invoices.length > 0 && (
                <select
                  value={selectedInvoiceId}
                  onChange={(e) => setSelectedInvoiceId(e.target.value)}
                  className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                >
                  <option value="">Confronto diretto da schermo (AdE + e-Bridge)</option>
                  {invoices.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      Confronta con XML: {inv.numero} — {inv.cedente.denominazione}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {uploadedScreenUrl && !isScreenSharing && (
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={handleAnalyzeScreenNow}
                className="rounded-md bg-[#0F2942] dark:bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 disabled:opacity-50"
              >
                {isAnalyzing ? 'Analisi...' : 'Analizza Screenshot'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Errors / Mic alerts */}
      {(errorMsg || liveAgent.liveError || liveAgent.micPermissionError) && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-800 dark:text-red-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg || liveAgent.micPermissionError || liveAgent.liveError}</span>
          </div>
          {screenPolicyBlocked && (
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={typeof window !== 'undefined' ? window.location.href : '#'}
                target="_blank"
                rel="noreferrer"
                className="rounded-md bg-red-700 hover:bg-red-600 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
              >
                Apri in nuova scheda
              </a>
              <button
                type="button"
                onClick={onOpenTestLab}
                className="rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-red-800 dark:text-red-200 whitespace-nowrap"
              >
                Vai al Test Reale RDP
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className={`grid gap-5 min-w-0 ${layoutGridClass}`}>
        {/* Left: Live Screen Viewport + Human Voice Conversation + Executed PC Actions */}
        <div className={`space-y-4 min-w-0 ${leftColClass}`}>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                <Radio
                  className={`h-3.5 w-3.5 ${
                    isScreenSharing ? 'text-sky-500' : 'text-slate-400'
                  }`}
                />
                <span>
                  {isScreenSharing
                    ? 'Diretta Schermo (visione continua AI in tempo reale)'
                    : 'Anteprima Schermo Remote Desktop / e-Bridge'}
                </span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                {statusDetail}
              </span>
            </div>

            <div className="relative bg-slate-950 aspect-video flex items-center justify-center overflow-hidden">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-contain ${isScreenSharing && !usingNativeCapture ? 'block' : 'hidden'}`}
              />

              {isScreenSharing && usingNativeCapture && nativeFrameUrl && (
                <img
                  src={nativeFrameUrl}
                  alt="Schermo Windows in diretta"
                  className="h-full w-full object-contain"
                />
              )}

              {!isScreenSharing && lastFrameUrl && (
                <img
                  src={lastFrameUrl}
                  alt="Schermata catturata"
                  className="h-full w-full object-contain"
                />
              )}

              {lastTargetMarker && (
                <div
                  className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${Math.max(2, Math.min(98, lastTargetMarker.x / 10))}%`,
                    top: `${Math.max(3, Math.min(97, lastTargetMarker.y / 10))}%`,
                  }}
                >
                  <div className="h-7 w-7 rounded-full border-2 border-sky-400 bg-sky-400/20 shadow-[0_0_14px_rgba(56,189,248,0.9)] animate-ping absolute inset-0" />
                  <div className="relative h-7 w-7 rounded-full border-2 border-yellow-300 bg-sky-500/30 flex items-center justify-center">
                    <div className="h-1.5 w-1.5 rounded-full bg-yellow-300" />
                  </div>
                </div>
              )}

              {!isScreenSharing && !lastFrameUrl && (
                <div className="max-w-md px-6 text-center space-y-3">
                  <Monitor className="mx-auto h-10 w-10 text-sky-400/80" />
                  <p className="text-sm font-medium text-slate-100">
                    Condividi lo schermo intero o la finestra Remote Desktop con e-Bridge
                  </p>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Premi <strong className="text-white">Avvia Condivisione Schermo + AI Live</strong>. Poi clicca il pulsante{' '}
                    <strong className="text-sky-300">Clicca per Parlare con AI</strong> (oppure attiva{' '}
                    <strong className="text-emerald-300">Microfono sempre aperto</strong>) per parlare in modo naturale.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Live Executed Windows PC Actions Feed (visible whenever actions run) */}
          {actionLogs.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <MousePointerClick className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Azioni eseguite realmente sul PC Windows
                </span>
                <button
                  type="button"
                  onClick={() => setActionLogs([])}
                  className="text-[11px] text-slate-500 hover:underline"
                >
                  Pulisci
                </button>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {actionLogs.map((a) => (
                  <div
                    key={a.id}
                    className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs ${
                      a.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                        : 'bg-red-50 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                    }`}
                  >
                    <span className="truncate">{a.ok ? `✓ ${a.label}` : `✕ ${a.label}`}</span>
                    <span className="font-mono text-[10px] opacity-70 shrink-0">{a.time}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Compact Human Voice Transcript Box */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="flex items-center justify-between mb-2.5">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Dialogo Vocale AI
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {liveAgent.connected
                  ? micIsOpen
                    ? 'Microfono APERTO'
                    : 'Microfono MUTO · Clicca "Parla con AI" o premi F9'
                  : 'Si attiva con la condivisione schermo'}
              </span>
            </div>

            {liveAgent.transcripts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nessun messaggio vocale ancora. Dopo aver condiviso lo schermo, clicca{' '}
                <strong className="text-slate-700 dark:text-slate-200">Clicca per Parlare con AI</strong> e chiedi ad esempio:{' '}
                <em>"Cosa vedi sullo schermo?"</em>, <em>"Riduci a icona Google"</em> (con App Windows attiva) oppure{' '}
                <em>"Qual è l’errore nella fattura?"</em>.
              </p>
            ) : (
              <div ref={transcriptBoxRef} className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {liveAgent.transcripts.slice(-10).map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-lg px-3 py-2 text-xs ${
                      item.role === 'user'
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 ml-8'
                        : 'bg-sky-50 dark:bg-sky-950/40 text-slate-900 dark:text-slate-100 mr-8'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      <span className="font-semibold">
                        {item.role === 'user' ? 'Tu' : 'Assistente AI'}
                      </span>
                      <span className="font-mono tabular-nums">{item.time}</span>
                    </div>
                    <p className="leading-relaxed">{item.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Verified Comparison & Save Confirmation Panel */}
        <div className={`space-y-4 ${rightColClass}`}>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Confronto Verificato AdE ↔ e-Bridge
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ogni campo verificato rimane visibile qui così puoi ricontrollare prima di salvare.
                </p>
              </div>
              {result && (
                <span
                  className={`text-xs font-semibold font-mono tabular-nums ${
                    diffCount > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {diffCount > 0 ? `${diffCount} differenze` : 'Tutto OK'}
                </span>
              )}
            </div>

            {!result ? (
              <div className="py-10 text-center space-y-2">
                <ClipboardCheck className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-700" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  In attesa della prima verifica
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Avvia la condivisione schermo e premi <strong>Confronta AdE ↔ e-Bridge</strong>, oppure prova subito l’automazione reale nel <strong>Test Reale Remote Desktop</strong>.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {result.invoiceMeta.controparte || 'Controparte non rilevata'}
                  </div>
                  <div className="text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    Fattura {result.invoiceMeta.numero || 'N.D.'} · Data {result.invoiceMeta.dataDocumento || 'N.D.'} · Totale {result.invoiceMeta.totaleDocumento || 'N.D.'}
                  </div>
                  <p className="pt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                    {result.summary}
                  </p>
                </div>

                {result.syncOrDateWarning && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <span>{result.syncOrDateWarning}</span>
                  </div>
                )}

                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {result.fields.map((field, idx) => {
                    const isMatch = field.status === 'match';
                    return (
                      <div
                        key={`${field.fieldName}-${idx}`}
                        className={`rounded-lg border p-3 text-xs ${
                          isMatch
                            ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                            : 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {field.fieldName}
                          </span>
                          {!isMatch ? (
                            <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(field.fixedInEBridge)}
                                onChange={() => toggleFieldFixed(idx)}
                                className="h-3.5 w-3.5 rounded border-slate-300"
                              />
                              Corretto
                            </label>
                          ) : (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              Coincide
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                          <div className="rounded bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-1.5">
                            <div className="font-sans text-[10px] text-emerald-700 dark:text-emerald-400">
                              Agenzia Entrate (Esatto)
                            </div>
                            <div className="text-slate-900 dark:text-slate-100 break-words">
                              {field.adeValue || '—'}
                            </div>
                          </div>
                          <div
                            className={`rounded px-2 py-1.5 ${
                              isMatch
                                ? 'bg-slate-50 dark:bg-slate-800/70'
                                : 'bg-red-50/70 dark:bg-red-950/30'
                            }`}
                          >
                            <div
                              className={`font-sans text-[10px] ${
                                isMatch
                                  ? 'text-slate-500 dark:text-slate-400'
                                  : 'text-red-700 dark:text-red-400'
                              }`}
                            >
                              Buffetti e-Bridge
                            </div>
                            <div className="text-slate-900 dark:text-slate-100 break-words">
                              {field.eBridgeValue || '—'}
                            </div>
                          </div>
                        </div>

                        {!isMatch && field.explanation && (
                          <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                            {field.explanation}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex items-center justify-between gap-3">
                  {savedConfirmed ? (
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Verifica confermata e salvata nel tuo account Firebase.
                    </div>
                  ) : (
                    <>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {settings.requireSaveConfirm
                          ? 'Controlla i dati sopra e conferma il salvataggio.'
                          : 'Modalità automatica attiva.'}
                      </span>
                      <button
                        type="button"
                        onClick={handleConfirmSave}
                        className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Conferma e Salva
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Categorized, Editable & Self-Correcting Skill & UI Memory Modal */}
      {showMemoryModal && (
        <MemoryInspectorModal
          profiles={learnedProfiles}
          stats={learningStats}
          autoEvents={memoryAutoEvents}
          bridgeConnected={bridgeStatus.connected}
          onClose={() => setShowMemoryModal(false)}
          onDeleteApp={(appKey) => onDeleteLearnedApp?.(appKey)}
          onForgetBridgeLocation={(appKey, label) => {
            postBridgeAction('/ui/forget-location', { appKey, label }).catch(() => {});
          }}
        />
      )}
    </div>
  );
};
