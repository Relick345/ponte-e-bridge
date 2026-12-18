import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  MousePointerClick,
  Play,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  Square,
  Volume2,
} from 'lucide-react';
import {
  DittaProfile,
  LivePhase,
  ScreenAuditRecord,
  UserSettingsState,
} from '../types/invoice';
import { useGeminiLiveAgent } from '../hooks/useGeminiLiveAgent';
import { formatAiNetworkError, resolveApiUrl } from '../services/apiConfig';

interface RemoteDesktopTestLabViewProps {
  ditta: DittaProfile;
  settings: UserSettingsState;
  onOpenSettings: () => void;
  onLiveOverlayChange: (state: {
    active: boolean;
    phase: LivePhase;
    statusDetail: string;
    isAiSpeaking: boolean;
    isPttActive: boolean;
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

interface EBridgeFormState {
  numeroDocumento: string;
  dataDocumento: string;
  tipoDocumento: string;
  ragioneSociale: string;
  partitaIva: string;
  imponibile: string;
  aliquotaIva: string;
  naturaIva: string;
  totaleDocumento: string;
}

interface TestScenario {
  id: string;
  label: string;
  subtitle: string;
  adeDocument: EBridgeFormState;
  corruptedEBridge: EBridgeFormState;
}

interface StructuredFix {
  fieldKey: keyof EBridgeFormState;
  fieldLabel: string;
  wrongValue: string;
  correctValue: string;
  reason: string;
  spokenNote: string;
}

interface StructuredCompareResponse {
  spokenStart: string;
  spokenEnd: string;
  doubtQuestion: string;
  fixes: StructuredFix[];
}

const FIELD_ORDER: { key: keyof EBridgeFormState; label: string }[] = [
  { key: 'numeroDocumento', label: 'Numero Documento' },
  { key: 'dataDocumento', label: 'Data Documento' },
  { key: 'tipoDocumento', label: 'Tipo Documento' },
  { key: 'ragioneSociale', label: 'Ragione Sociale Fornitore' },
  { key: 'partitaIva', label: 'Partita IVA' },
  { key: 'imponibile', label: 'Imponibile (€)' },
  { key: 'aliquotaIva', label: 'Aliquota IVA (%)' },
  { key: 'naturaIva', label: 'Natura IVA' },
  { key: 'totaleDocumento', label: 'Totale Documento (€)' },
];

const TEST_SCENARIOS: TestScenario[] = [
  {
    id: 'utc_mojibake',
    label: 'Fattura 1 — Data slittata + Nome corrotto + Natura IVA',
    subtitle: 'Caso tipico di importazione e-Bridge con fuso UTC e caratteri accentati alterati',
    adeDocument: {
      numeroDocumento: 'FT-2026/00418',
      dataDocumento: '14/03/2026',
      tipoDocumento: 'TD01 — Fattura',
      ragioneSociale: 'Società Elettrica Città di Milano S.r.l.',
      partitaIva: '04829100963',
      imponibile: '1.250,00',
      aliquotaIva: '0',
      naturaIva: 'N2.2',
      totaleDocumento: '1.250,00',
    },
    corruptedEBridge: {
      numeroDocumento: 'FT-2026/00418',
      dataDocumento: '13/03/2026',
      tipoDocumento: 'TD01 — Fattura',
      ragioneSociale: 'SocietÃ Elettrica CittÃ di M',
      partitaIva: '4829100963',
      imponibile: '1.250,00',
      aliquotaIva: '0',
      naturaIva: '',
      totaleDocumento: '1.250,00',
    },
  },
  {
    id: 'totale_squadrato',
    label: 'Fattura 2 — Totale squadrato + Prefisso perso',
    subtitle: 'e-Bridge tronca il prefisso documento e calcola un totale errato',
    adeDocument: {
      numeroDocumento: 'A/2026/1192',
      dataDocumento: '18/03/2026',
      tipoDocumento: 'TD24 — Fattura Differita',
      ragioneSociale: 'Forniture Industriali Brambilla & Figli S.p.A.',
      partitaIva: '01938470152',
      imponibile: '2.400,00',
      aliquotaIva: '22',
      naturaIva: '',
      totaleDocumento: '2.928,00',
    },
    corruptedEBridge: {
      numeroDocumento: '1192',
      dataDocumento: '18/03/2026',
      tipoDocumento: 'TD01 — Fattura',
      ragioneSociale: 'Forniture Industriali Brambi',
      partitaIva: '01938470152',
      imponibile: '2.400,00',
      aliquotaIva: '22',
      naturaIva: '',
      totaleDocumento: '2.982,00',
    },
  },
  {
    id: 'nota_credito',
    label: 'Fattura 3 — Nota di Credito TD04 con data errata',
    subtitle: 'Tipo documento importato come TD01 invece di TD04',
    adeDocument: {
      numeroDocumento: 'NC-2026/087',
      dataDocumento: '21/03/2026',
      tipoDocumento: 'TD04 — Nota di Credito',
      ragioneSociale: 'Logistica Adriatica Trasporti S.r.l.',
      partitaIva: '02746150408',
      imponibile: '480,00',
      aliquotaIva: '22',
      naturaIva: '',
      totaleDocumento: '585,60',
    },
    corruptedEBridge: {
      numeroDocumento: 'NC-2026/087',
      dataDocumento: '20/03/2026',
      tipoDocumento: 'TD01 — Fattura',
      ragioneSociale: 'Logistica Adriatica Trasport',
      partitaIva: '02746150408',
      imponibile: '480,00',
      aliquotaIva: '22',
      naturaIva: '',
      totaleDocumento: '585,60',
    },
  },
];

const SPEED_MS: Record<UserSettingsState['rdpSpeed'], { step: number; char: number }> = {
  safe: { step: 520, char: 42 },
  normal: { step: 300, char: 24 },
  fast: { step: 150, char: 12 },
};

export const RemoteDesktopTestLabView: React.FC<RemoteDesktopTestLabViewProps> = ({
  ditta,
  settings,
  onOpenSettings,
  onLiveOverlayChange,
  onRecordCompletedAudit,
}) => {
  const [scenarioId, setScenarioId] = useState<string>(TEST_SCENARIOS[0].id);
  const activeScenario =
    TEST_SCENARIOS.find((s) => s.id === scenarioId) || TEST_SCENARIOS[0];

  const [ebridgeForm, setEbridgeForm] = useState<EBridgeFormState>({
    ...TEST_SCENARIOS[0].corruptedEBridge,
  });
  const [phase, setPhase] = useState<LivePhase>('idle');
  const [statusDetail, setStatusDetail] = useState('Pronto per il test reale nel browser');
  const [isRunning, setIsRunning] = useState(false);
  const [activeFieldKey, setActiveFieldKey] = useState<keyof EBridgeFormState | null>(null);
  const [lastActionKeystroke, setLastActionKeystroke] = useState<string>('');
  const [fixedKeys, setFixedKeys] = useState<Set<keyof EBridgeFormState>>(new Set());
  const [appliedFixes, setAppliedFixes] = useState<StructuredFix[]>([]);
  const [doubtQuestion, setDoubtQuestion] = useState<string>('');
  const [savedInForm, setSavedInForm] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<boolean>(false);
  const workSnapshotRef = useRef<string>('');
  const inputRefs = useRef<Partial<Record<keyof EBridgeFormState, HTMLInputElement | null>>>({});

  const liveAgent = useGeminiLiveAgent({
    voiceEnabled: settings.voiceEnabled,
    voiceName: settings.voiceName,
    pttShortcut: settings.pttShortcut,
    enabledForPtt: isRunning || phase === 'awaiting_confirm' || phase === 'completed',
    getLiveWorkSnapshot: () => workSnapshotRef.current,
  });

  const { disconnect: disconnectLive } = liveAgent;

  const stopTest = useCallback(() => {
    abortRef.current = true;
    setIsRunning(false);
    setActiveFieldKey(null);
    setLastActionKeystroke('Fermato con ESC');
    setPhase('idle');
    setStatusDetail('Automazione fermata dall’utente');
    disconnectLive();
  }, [disconnectLive]);

  const onOverlayChangeRef = useRef(onLiveOverlayChange);
  onOverlayChangeRef.current = onLiveOverlayChange;
  const stopTestRef = useRef(stopTest);
  stopTestRef.current = stopTest;

  useEffect(() => {
    const overlayActive = isRunning || phase === 'awaiting_confirm';
    onOverlayChangeRef.current({
      active: overlayActive,
      phase,
      statusDetail,
      isAiSpeaking: liveAgent.isAiSpeaking,
      isPttActive: liveAgent.isPttActive,
      onStop: () => stopTestRef.current(),
    });
  }, [isRunning, phase, statusDetail, liveAgent.isAiSpeaking, liveAgent.isPttActive]);

  useEffect(() => {
    return () => {
      abortRef.current = true;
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

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, ms);
    });

  const handleSelectScenario = (id: string) => {
    if (isRunning) return;
    const found = TEST_SCENARIOS.find((s) => s.id === id) || TEST_SCENARIOS[0];
    setScenarioId(found.id);
    setEbridgeForm({ ...found.corruptedEBridge });
    setFixedKeys(new Set());
    setAppliedFixes([]);
    setDoubtQuestion('');
    setSavedInForm(false);
    setErrorMsg(null);
    setPhase('idle');
    setActiveFieldKey(null);
    setLastActionKeystroke('');
    setStatusDetail('Pronto per il test reale nel browser');
  };

  const handleResetForm = () => {
    handleSelectScenario(scenarioId);
  };

  const finalizeSave = useCallback(
    (fixesList: StructuredFix[], modeUsed: 'confirm_first' | 'auto_save') => {
      setSavedInForm(true);
      setPhase('completed');
      setStatusDetail('Fattura salvata dentro e-Bridge (Remote Desktop)');
      setLastActionKeystroke(modeUsed === 'auto_save' ? 'Ctrl+S (Auto-Salvataggio)' : 'Salvataggio confermato');
      setActiveFieldKey(null);

      const localAudit: ScreenAuditRecord = {
        id: `rdp_${Date.now()}`,
        dittaId: ditta.id,
        checkedAt: new Date().toISOString(),
        mode: 'split_single',
        completed: true,
        savedInEBridge: true,
        saveModeUsed: modeUsed === 'auto_save' ? 'auto' : 'confirmed',
        controlModeUsed: settings.controlMode,
        result: {
          summary: `Test Reale Remote Desktop: corrette ${fixesList.length} discrepanze su ${activeScenario.adeDocument.numeroDocumento}.`,
          adeSourceDetected: true,
          eBridgeScreenDetected: true,
          invoiceMeta: {
            numero: activeScenario.adeDocument.numeroDocumento,
            dataDocumento: activeScenario.adeDocument.dataDocumento,
            controparte: activeScenario.adeDocument.ragioneSociale,
            partitaIva: activeScenario.adeDocument.partitaIva,
            totaleDocumento: `€ ${activeScenario.adeDocument.totaleDocumento}`,
            tipoDocumento: activeScenario.adeDocument.tipoDocumento,
          },
          syncOrDateWarning: '',
          fields: fixesList.map((f) => ({
            fieldName: f.fieldLabel,
            category: 'altro',
            status: 'mismatch',
            adeValue: f.correctValue,
            eBridgeValue: f.wrongValue,
            explanation: f.reason,
            whereToFixInEBridge: f.fieldLabel,
            fixedInEBridge: true,
          })),
        },
      };

      onRecordCompletedAudit({
        localAudit,
        cloudSummary: {
          dittaName: ditta.ragioneSociale,
          invoiceNumber: activeScenario.adeDocument.numeroDocumento,
          supplierName: activeScenario.adeDocument.ragioneSociale,
          status: fixesList.length > 0 ? 'discrepancies_found' : 'match',
          summary: `Corretti ${fixesList.length} campi via ${settings.controlMode} in Remote Desktop.`,
          diffCount: fixesList.length,
          savedInEBridge: true,
          saveModeUsed: modeUsed,
          controlModeUsed: settings.controlMode,
        },
      });
    },
    [activeScenario, ditta, onRecordCompletedAudit, settings.controlMode]
  );

  const handleRunRealTest = async () => {
    setErrorMsg(null);
    setSavedInForm(false);
    setFixedKeys(new Set());
    setAppliedFixes([]);
    setDoubtQuestion('');
    abortRef.current = false;
    setIsRunning(true);
    setPhase('connecting');
    setStatusDetail('Connessione AI Live e confronto documenti...');

    try {
      // Connect Gemini Live voice in parallel so user can ask questions mid-work with Push-to-Talk!
      const liveConnectedPromise = liveAgent.connect(
        `Stai eseguendo un test reale su Buffetti e-Bridge in Remote Desktop per la fattura ${activeScenario.adeDocument.numeroDocumento} di ${activeScenario.adeDocument.ragioneSociale}. Modalità controllo: ${settings.controlMode}.`
      );

      // Call REAL backend AI comparison (/api/compare-structured)
      const comparePromise = fetch(resolveApiUrl('/api/compare-structured'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          controlMode: settings.controlMode,
          adeDocument: activeScenario.adeDocument,
          eBridgeForm: ebridgeForm,
        }),
      });

      const [, resp] = await Promise.all([liveConnectedPromise, comparePromise]);
      if (abortRef.current) return;

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Errore nel confronto AI.');
      }

      const plan = data as StructuredCompareResponse;
      const validFixes = (plan.fixes || []).filter((f) =>
        FIELD_ORDER.some((fo) => fo.key === f.fieldKey)
      );
      setAppliedFixes(validFixes);
      if (plan.doubtQuestion) setDoubtQuestion(plan.doubtQuestion);

      setPhase('watching');
      setStatusDetail(`Individuate ${validFixes.length} correzioni da eseguire in e-Bridge`);
      workSnapshotRef.current = `PIANO PRONTO: Trovati ${validFixes.length} errori su ${activeScenario.adeDocument.ragioneSociale}: ${validFixes.map((f) => f.fieldLabel).join(', ')}. Inizio a correggere campo per campo.`;
      if (plan.spokenStart) {
        liveAgent.speakShortStatus(plan.spokenStart);
      }

      await sleep(750);
      if (abortRef.current) return;

      if (validFixes.length === 0) {
        setIsRunning(false);
        setPhase('completed');
        setStatusDetail('Tutti i campi in e-Bridge coincidono già con Agenzia delle Entrate');
        liveAgent.speakShortStatus('I dati coincidono già tutti, non serve alcuna correzione.');
        finalizeSave([], settings.requireSaveConfirm ? 'confirm_first' : 'auto_save');
        return;
      }

      setPhase('fixing');
      const timing = SPEED_MS[settings.rdpSpeed];

      // Step through fields in real DOM order using chosen control mode (Hybrid Tab / Keyboard Tab / Mouse Vision)
      let currentIndex = -1;
      for (let i = 0; i < validFixes.length; i++) {
        if (abortRef.current) return;
        const fix = validFixes[i];
        const targetIdx = FIELD_ORDER.findIndex((f) => f.key === fix.fieldKey);

        // Update local snapshot ref (sent only if user presses PTT, preserving Gemini Live KV cache speed!)
        workSnapshotRef.current = `LAVORO IN CORSO (${i + 1}/${validFixes.length}): Sto correggendo "${fix.fieldLabel}" da "${fix.wrongValue || 'vuoto'}" a "${fix.correctValue}". Rimangono ${validFixes.length - i - 1} campi.`;

        // Simulate realistic Tab jumps when hybrid_tab or keyboard_tab is selected
        if (settings.controlMode !== 'mouse_vision' && currentIndex >= 0 && targetIdx > currentIndex) {
          for (let stepIdx = currentIndex + 1; stepIdx <= targetIdx; stepIdx++) {
            if (abortRef.current) return;
            const stepKey = FIELD_ORDER[stepIdx].key;
            setActiveFieldKey(stepKey);
            setLastActionKeystroke(`Tab → ${FIELD_ORDER[stepIdx].label}`);
            const el = inputRefs.current[stepKey];
            el?.focus();
            await sleep(Math.round(timing.step * 0.6));
          }
        } else {
          setActiveFieldKey(fix.fieldKey);
          setLastActionKeystroke(
            settings.controlMode === 'mouse_vision'
              ? `Click AI su "${fix.fieldLabel}"`
              : `Click ancoraggio → ${fix.fieldLabel}`
          );
          const el = inputRefs.current[fix.fieldKey];
          el?.focus();
          await sleep(timing.step);
        }

        currentIndex = targetIdx;
        if (abortRef.current) return;

        // Select existing corrupted value (Ctrl+A)
        const targetInput = inputRefs.current[fix.fieldKey];
        targetInput?.focus();
        targetInput?.select();
        setStatusDetail(`Correggo ${fix.fieldLabel}: "${fix.correctValue}"`);
        setLastActionKeystroke(`Ctrl+A → Sostituzione (${fix.fieldLabel})`);
        await sleep(timing.step);
        if (abortRef.current) return;

        // Physically rewrite field value character-by-character so the user watches it live!
        const finalVal = fix.correctValue;
        setEbridgeForm((prev) => ({ ...prev, [fix.fieldKey]: '' }));
        for (let c = 1; c <= finalVal.length; c++) {
          if (abortRef.current) return;
          const partial = finalVal.slice(0, c);
          setEbridgeForm((prev) => ({ ...prev, [fix.fieldKey]: partial }));
          await sleep(timing.char);
        }

        setFixedKeys((prev) => new Set(prev).add(fix.fieldKey));
        setLastActionKeystroke(`✓ ${fix.fieldLabel} aggiornato`);
        await sleep(timing.step);
      }

      if (abortRef.current) return;
      setActiveFieldKey(null);
      setIsRunning(false);

      if (settings.requireSaveConfirm) {
        setPhase('awaiting_confirm');
        setStatusDetail('Correzioni completate — controlla e premi Conferma e Salva');
        workSnapshotRef.current = `CORREZIONI COMPLETATE: Tutti i ${validFixes.length} campi sono stati aggiornati in e-Bridge. Ora sono in attesa della conferma dell'utente per salvare.`;
        liveAgent.speakShortStatus(
          plan.spokenEnd ||
            'Ho finito di correggere tutti i campi su e-Bridge. Dai un’occhiata e dimmi se posso salvare.'
        );
      } else {
        workSnapshotRef.current = `SALVATAGGIO AUTOMATICO: Tutti i ${validFixes.length} campi corretti e salvati automaticamente in e-Bridge.`;
        liveAgent.speakShortStatus(
          'Fatto, ho corretto tutti i campi e ho salvato la fattura automaticamente in e-Bridge.'
        );
        finalizeSave(validFixes, 'auto_save');
      }
    } catch (err: unknown) {
      setIsRunning(false);
      setPhase('idle');
      setStatusDetail('Errore connessione server AI');
      setErrorMsg(formatAiNetworkError(err, 'Errore imprevisto nel test.'));
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Test Reale: Remote Desktop (e-Bridge) + Agenzia delle Entrate
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Prova dal vivo il bordo blu attivo, il controllo veloce con <strong className="text-slate-800 dark:text-slate-200">Mouse + Tab</strong> sui campi reali e la voce AI multitasking: mentre corregge, tieni premuto <strong className="font-mono text-slate-800 dark:text-slate-200">{settings.pttShortcut}</strong> e chiedi <em>"Cosa stai facendo adesso?"</em>.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Cambia Velocità / Conferma
        </button>
      </div>

      {/* Control Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={scenarioId}
            disabled={isRunning}
            onChange={(e) => handleSelectScenario(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {TEST_SCENARIOS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          {!isRunning ? (
            <button
              type="button"
              onClick={handleRunRealTest}
              className="flex items-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Avvia Agente AI Reale
            </button>
          ) : (
            <button
              type="button"
              onClick={stopTest}
              className="flex items-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5" />
              Ferma Subito (ESC)
            </button>
          )}

          <button
            type="button"
            disabled={isRunning}
            onClick={handleResetForm}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Ripristina Errori
          </button>

          {/* Push-to-Talk button (works via Hold Ctrl+Space OR Hold/Click button) with live VU meter */}
          {liveAgent.connected && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                liveAgent.startPtt();
              }}
              onMouseUp={() => liveAgent.stopPtt()}
              onMouseLeave={() => {
                if (liveAgent.isPttActive) liveAgent.stopPtt();
              }}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold select-none whitespace-nowrap transition-colors ${
                liveAgent.isPttActive
                  ? 'border-emerald-500 bg-emerald-600 text-white'
                  : liveAgent.isProcessingReply
                  ? 'border-sky-400 bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200'
                  : 'border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200'
              }`}
            >
              {liveAgent.isPttActive ? (
                <>
                  <Mic className="h-3.5 w-3.5 shrink-0" />
                  <span>Parla ora...</span>
                  <span className="flex items-end gap-0.5 h-3.5 w-7" aria-hidden="true">
                    {[20, 45, 70, 90].map((threshold, idx) => (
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
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>Risposta AI...</span>
                </>
              ) : (
                <>
                  <MicOff className="h-3.5 w-3.5 shrink-0" />
                  <span>Tieni premuto qui o {settings.pttShortcut} per parlare</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Live Action Telemetry */}
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          {settings.controlMode === 'mouse_vision' ? (
            <MousePointerClick className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          ) : (
            <Keyboard className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          )}
          <span className="font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200">
            {lastActionKeystroke || 'Pronto · Puoi anche modificare a mano i campi a destra prima di avviare'}
          </span>
        </div>
      </div>

      {(errorMsg || liveAgent.micPermissionError || liveAgent.liveError) && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg || liveAgent.micPermissionError || liveAgent.liveError}</span>
        </div>
      )}

      {/* Split Screen: Left AdE Portal vs Right Remote Desktop e-Bridge Editable Form */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* LEFT WINDOW: Agenzia delle Entrate (Source of Truth) */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
          <div className="flex items-center justify-between bg-[#0F2942] px-4 py-2.5 text-white">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Agenzia delle Entrate — Fatture e Corrispettivi (Originale SdI)
            </div>
            <span className="font-mono text-[11px] text-sky-200">Fonte Certa XML</span>
          </div>

          <div className="p-4 space-y-2.5 flex-1">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pb-1">
              {activeScenario.subtitle}
            </p>
            {FIELD_ORDER.map(({ key, label }) => {
              const adeVal = activeScenario.adeDocument[key];
              const ebVal = ebridgeForm[key];
              const mismatch = adeVal.trim() !== ebVal.trim();
              return (
                <div
                  key={key}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${
                    mismatch
                      ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/40 dark:bg-amber-950/20'
                      : 'border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                  }`}
                >
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">{label}</span>
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100 text-right break-words">
                    {adeVal || '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT WINDOW: Simulated Windows Remote Desktop -> Buffetti e-Bridge REAL EDITABLE INPUTS */}
        <div className="rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
          {/* Remote Desktop Connection Bar */}
          <div className="flex items-center justify-between bg-sky-700 px-4 py-2 text-white">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Monitor className="h-4 w-4 text-sky-200" />
              Desktop Remoto — PC Ufficio (192.168.1.45) · Buffetti e-Bridge
            </div>
            <span className="text-[11px] text-sky-100 font-mono">
              {isRunning ? 'AI attiva' : savedInForm ? 'Salvato' : 'Modificabile'}
            </span>
          </div>

          <div className="p-4 space-y-2.5 flex-1">
            {FIELD_ORDER.map(({ key, label }) => {
              const adeVal = activeScenario.adeDocument[key];
              const ebVal = ebridgeForm[key];
              const isMismatch = adeVal.trim() !== ebVal.trim();
              const isFocusedByAi = activeFieldKey === key;
              const isFixed = fixedKeys.has(key) && !isMismatch;

              return (
                <div key={key} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <label
                    htmlFor={`eb_${key}`}
                    className="col-span-5 text-slate-600 dark:text-slate-400 font-medium truncate"
                  >
                    {label}
                  </label>
                  <div className="col-span-7 relative">
                    <input
                      id={`eb_${key}`}
                      ref={(el) => {
                        inputRefs.current[key] = el;
                      }}
                      type="text"
                      value={ebVal}
                      onChange={(e) =>
                        setEbridgeForm((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      className={`w-full rounded-md border px-2.5 py-1.5 font-mono text-xs transition-all focus:outline-none ${
                        isFocusedByAi
                          ? 'border-sky-500 ring-2 ring-sky-400/50 bg-sky-50 dark:bg-sky-950/50 text-slate-900 dark:text-white'
                          : isFixed
                          ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                          : isMismatch
                          ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/20 text-red-900 dark:text-red-200'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                      }`}
                    />
                    {isFocusedByAi && (
                      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-sans font-semibold text-sky-600 dark:text-sky-400">
                        AI
                      </span>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Doubt / Confirmation / Save Footer inside e-Bridge */}
            <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              {doubtQuestion && phase === 'awaiting_confirm' && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  <strong>Nota AI:</strong> {doubtQuestion}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                {savedInForm ? (
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Fattura salvata in e-Bridge e registrata nel cloud Firebase!
                  </div>
                ) : phase === 'awaiting_confirm' ? (
                  <>
                    <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
                      Controlla i campi verdi sopra e conferma il salvataggio:
                    </span>
                    <button
                      type="button"
                      onClick={() => finalizeSave(appliedFixes, 'confirm_first')}
                      className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Conferma e Salva in e-Bridge
                    </button>
                  </>
                ) : isRunning ? (
                  <div className="flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-300">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {statusDetail}
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Modalità salvataggio attiva:{' '}
                    <strong>
                      {settings.requireSaveConfirm ? 'Chiede conferma prima di salvare' : 'Salva automaticamente'}
                    </strong>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Multitasking Voice Transcript Strip */}
      {liveAgent.transcripts.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <Volume2 className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            Voce AI in diretta durante le correzioni
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {liveAgent.transcripts.slice(-5).map((t) => (
              <div key={t.id} className="text-xs text-slate-700 dark:text-slate-300">
                <span className="font-mono text-[10px] text-slate-400 mr-2">{t.time}</span>
                <strong className="mr-1.5 text-slate-900 dark:text-white">
                  {t.role === 'user' ? 'Tu:' : 'AI:'}
                </strong>
                <span>{t.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
