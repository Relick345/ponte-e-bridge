import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  CloudCheck,
  Download,
  FileCheck2,
  FilePlus2,
  FlaskConical,
  FolderArchive,
  Laptop,
  Loader2,
  Minus,
  MonitorCheck,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Sun,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { auth } from './firebase';
import {
  AdeCredentialsPlain,
  CloudAuditSummary,
  DittaProfile,
  LivePhase,
  ParsedInvoice,
  RegistryContact,
  ScreenAuditRecord,
  UserSettingsState,
} from './types/invoice';
import {
  DEFAULT_USER_SETTINGS,
  deleteAdeVault,
  deleteCloudUiMemoryProfile,
  ensureUserProfileDoc,
  loadAdeVault,
  loadCloudAudits,
  loadCloudUiMemory,
  loadUserSettings,
  saveAdeVault,
  saveCloudAudit,
  saveCloudUiMemoryProfile,
  saveUserSettings,
} from './services/userCloudStore';
import { uiLearningMemory } from './services/uiLearningMemory';
import { buildSampleBatchInvoices, DEFAULT_DITTE, DEFAULT_REGISTRY } from './data/sampleInvoices';
import { importInvoiceFiles } from './utils/fatturaParser';
import {
  analyzeContinuity,
  analyzeInvoiceAnomalies,
  applyAutoFixesToInvoice,
} from './utils/anomalyEngine';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGateView, DesktopGoogleAuthHandoff } from './components/AuthGateView';
import { FramelessResizeHandles } from './components/FramelessResizeHandles';
import { LiveBlueBorderOverlay } from './components/LiveBlueBorderOverlay';
import { LiveScreenCompareView } from './components/LiveScreenCompareView';
import { RemoteDesktopTestLabView } from './components/RemoteDesktopTestLabView';
import { WindowsExeBuilderView } from './components/WindowsExeBuilderView';
import { SettingsView } from './components/SettingsView';
import { InvoiceInspector } from './components/InvoiceInspector';
import { ContinuityView } from './components/ContinuityView';
import { RegistryView } from './components/RegistryView';
import { ExportBridgeView } from './components/ExportBridgeView';
import { DittaModal } from './components/DittaModal';
import { APP_VERSION } from './version';
import {
  applyStandaloneExeUpdate,
  checkForAppUpdates,
  controlDesktopWindow,
  isInitialFramelessDesktop,
  isRunningInsideStandaloneExe,
  loadDesktopRuntimeConfig,
  restartStandaloneExe,
  UpdateCheckResult,
} from './services/apiConfig';

type ActiveSection = 'live_ai' | 'test_lab' | 'archive' | 'windows_exe' | 'settings';
type ArchiveSubTab = 'cloud_audits' | 'xml_invoices' | 'continuity' | 'registry' | 'export';
type InvoiceFilter = 'all' | 'issues' | 'verified' | 'passiva' | 'attiva';

const STORAGE_KEYS = {
  ditte: 'ponte_fatturapa_ditte_v1',
  registry: 'ponte_fatturapa_registry_v1',
  invoices: 'ponte_fatturapa_invoices_v1',
  screenAudits: 'ponte_fatturapa_screen_audits_v1',
  settingsFallback: 'ponte_ebridge_settings_v2',
  skippedPwdPrompt: 'ponte_ebridge_skip_pwd_link_v1',
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function fmtEuro(n: number): string {
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
  }).format(n);
}

function fmtDateIt(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  return iso;
}

function PonteAppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [skipPwdLinkForUid, setSkipPwdLinkForUid] = useState<string>(() =>
    loadJson(STORAGE_KEYS.skippedPwdPrompt, '')
  );
  const [installedVersion, setInstalledVersion] = useState<string>(APP_VERSION);
  const [isStandaloneExe, setIsStandaloneExe] = useState<boolean>(() =>
    isRunningInsideStandaloneExe()
  );
  const [isFramelessDesktop, setIsFramelessDesktop] = useState<boolean>(() =>
    isInitialFramelessDesktop()
  );
  const [updateManifestUrl, setUpdateManifestUrl] = useState<string>('');
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [applyingUpdate, setApplyingUpdate] = useState<boolean>(false);

  const [settings, setSettings] = useState<UserSettingsState>(() => ({
    ...DEFAULT_USER_SETTINGS,
    ...loadJson<Partial<UserSettingsState>>(STORAGE_KEYS.settingsFallback, {}),
  }));
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'synced' | 'saving' | 'unverified'>(
    'synced'
  );
  const [adeCredentials, setAdeCredentials] = useState<AdeCredentialsPlain | null>(null);
  const [adeHint, setAdeHint] = useState('');
  const [cloudAudits, setCloudAudits] = useState<CloudAuditSummary[]>([]);

  const [ditte, setDitte] = useState<DittaProfile[]>(() =>
    loadJson(STORAGE_KEYS.ditte, DEFAULT_DITTE)
  );
  const [registry, setRegistry] = useState<RegistryContact[]>(() =>
    loadJson(STORAGE_KEYS.registry, DEFAULT_REGISTRY)
  );
  const [allInvoices, setAllInvoices] = useState<ParsedInvoice[]>(() =>
    loadJson(STORAGE_KEYS.invoices, [])
  );
  const [screenAudits, setScreenAudits] = useState<ScreenAuditRecord[]>(() =>
    loadJson(STORAGE_KEYS.screenAudits, [])
  );

  const [section, setSection] = useState<ActiveSection>('live_ai');
  const [archiveTab, setArchiveTab] = useState<ArchiveSubTab>('cloud_audits');
  const [filter, setFilter] = useState<InvoiceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [showDittaModal, setShowDittaModal] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Global full-screen luminous blue border overlay state (primitives only)
  const [liveOverlay, setLiveOverlay] = useState<{
    active: boolean;
    phase: LivePhase;
    statusDetail: string;
    isAiSpeaking: boolean;
    isPttActive: boolean;
    continuousMic: boolean;
    hasMicToggle: boolean;
  }>({
    active: false,
    phase: 'idle',
    statusDetail: '',
    isAiSpeaking: false,
    isPttActive: false,
    continuousMic: false,
    hasMicToggle: false,
  });

  const overlayStopRef = useRef<() => void>(() => {});
  const overlayToggleMicRef = useRef<(() => void) | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const hydratedCloudRef = useRef<boolean>(false);

  const activeDitta = useMemo(
    () => ditte.find((d) => d.id === settings.activeDittaId) || ditte[0],
    [ditte, settings.activeDittaId]
  );

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
    try {
      localStorage.setItem(STORAGE_KEYS.settingsFallback, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Load standalone Windows .exe runtime config (version + frameless window + server URLs)
  useEffect(() => {
    loadDesktopRuntimeConfig()
      .then((cfg) => {
        setInstalledVersion(cfg.installedVersion || APP_VERSION);
        setIsStandaloneExe(cfg.isStandaloneExe);
        setIsFramelessDesktop(Boolean(cfg.frameless));
        setUpdateManifestUrl(cfg.updateManifestUrl || '');
        // Controllo silenzioso all'avvio: se c'è un aggiornamento il tastino in alto si accende da solo.
        checkForAppUpdates(cfg.installedVersion || APP_VERSION, cfg.updateManifestUrl || undefined)
          .then(setUpdateResult)
          .catch(() => {});
      })
      .catch(() => {});
  }, []);

  const handleHeaderCheckUpdates = useCallback(async () => {
    setCheckingUpdate(true);
    const res = await checkForAppUpdates(installedVersion, updateManifestUrl.trim() || undefined);
    setUpdateResult(res);
    setCheckingUpdate(false);
  }, [installedVersion, updateManifestUrl]);

  const handleHeaderApplyUpdate = useCallback(async () => {
    if (!updateResult?.bundleUrl || !updateResult.latestVersion) return;
    if (!isStandaloneExe) {
      window.open(updateResult.bundleUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setApplyingUpdate(true);
    const res = await applyStandaloneExeUpdate(updateResult.bundleUrl, updateResult.latestVersion);
    setApplyingUpdate(false);
    if (res.ok) {
      window.setTimeout(async () => {
        const restarted = await restartStandaloneExe();
        if (!restarted) window.location.reload();
      }, 900);
    }
  }, [updateResult, isStandaloneExe]);

  // Persist local XML batch & registry caches
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.ditte, JSON.stringify(ditte));
      localStorage.setItem(STORAGE_KEYS.registry, JSON.stringify(registry));
      localStorage.setItem(STORAGE_KEYS.invoices, JSON.stringify(allInvoices));
      localStorage.setItem(STORAGE_KEYS.screenAudits, JSON.stringify(screenAudits));
    } catch {
      // ignore
    }
  }, [ditte, registry, allInvoices, screenAudits]);

  const hydrateFromFirebase = useCallback(async (u: User) => {
    try {
      // Master Gate: ALWAYS ensure /users/{uid} exists before accessing subcollections
      await ensureUserProfileDoc(u);
      const [remoteSettings, vault, remoteAudits, remoteUiMemory] = await Promise.all([
        loadUserSettings(u),
        loadAdeVault(u),
        loadCloudAudits(u),
        loadCloudUiMemory(u).catch(() => []),
      ]);
      hydratedCloudRef.current = true;
      setSettings(remoteSettings);
      setAdeCredentials(vault.credentials);
      setAdeHint(vault.hint);
      setCloudAudits(remoteAudits);
      uiLearningMemory.hydrateFromCloud(remoteUiMemory);
      uiLearningMemory.setCloudSyncHandler(async (profile) => {
        await saveCloudUiMemoryProfile(u, profile);
      });
      setCloudSyncStatus('synced');
    } catch (err) {
      console.error('Firebase hydration error:', err);
    }
  }, []);

  useEffect(() => {
    let resolved = false;
    const safetyTimer = window.setTimeout(() => {
      if (!resolved) {
        setAuthReady(true);
      }
    }, 5000);

    const unsub = onAuthStateChanged(auth, (currentUser) => {
      resolved = true;
      window.clearTimeout(safetyTimer);
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        hydrateFromFirebase(currentUser);
      } else {
        hydratedCloudRef.current = false;
        uiLearningMemory.setCloudSyncHandler(null);
        setAdeCredentials(null);
        setAdeHint('');
        setCloudAudits([]);
      }
    });
    return () => {
      window.clearTimeout(safetyTimer);
      unsub();
    };
  }, [hydrateFromFirebase]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<UserSettingsState>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (user && hydratedCloudRef.current) {
          setCloudSyncStatus('saving');
          if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = window.setTimeout(() => {
            saveUserSettings(user, next)
              .then(() => setCloudSyncStatus('synced'))
              .catch(() => setCloudSyncStatus('synced'));
          }, 700);
        }
        return next;
      });
    },
    [user]
  );

  const handleSaveAdeCredentials = useCallback(
    async (creds: AdeCredentialsPlain) => {
      if (!user) return;
      await ensureUserProfileDoc(user);
      const { hint } = await saveAdeVault(user, creds);
      setAdeCredentials(creds);
      setAdeHint(hint);
    },
    [user]
  );

  const handleDeleteAdeCredentials = useCallback(async () => {
    if (!user) return;
    await deleteAdeVault(user);
    setAdeCredentials(null);
    setAdeHint('');
  }, [user]);

  const handleRefreshUser = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    const refreshed = auth.currentUser;
    setUser(refreshed);
    if (refreshed) {
      await hydrateFromFirebase(refreshed);
    }
  }, [hydrateFromFirebase]);

  const handleRecordCompletedAudit = useCallback(
    (payload: {
      localAudit: ScreenAuditRecord;
      cloudSummary: Omit<CloudAuditSummary, 'id' | 'createdAtIso'>;
    }) => {
      setScreenAudits((prev) => [payload.localAudit, ...prev]);
      if (user) {
        saveCloudAudit(user, payload.cloudSummary)
          .then((saved) => {
            if (saved) {
              setCloudAudits((prev) => [saved, ...prev]);
            }
          })
          .catch((err) => console.error('Cloud audit save error:', err));
      }
    },
    [user]
  );

  const handleLiveOverlayChange = useCallback(
    (state: {
      active: boolean;
      phase: LivePhase;
      statusDetail: string;
      isAiSpeaking: boolean;
      isPttActive: boolean;
      continuousMic?: boolean;
      onToggleMic?: () => void;
      onStop: () => void;
    }) => {
      overlayStopRef.current = state.onStop;
      overlayToggleMicRef.current = state.onToggleMic;
      const nextContinuous = Boolean(state.continuousMic);
      const nextHasToggle = Boolean(state.onToggleMic);
      setLiveOverlay((prev) => {
        if (
          prev.active === state.active &&
          prev.phase === state.phase &&
          prev.statusDetail === state.statusDetail &&
          prev.isAiSpeaking === state.isAiSpeaking &&
          prev.isPttActive === state.isPttActive &&
          prev.continuousMic === nextContinuous &&
          prev.hasMicToggle === nextHasToggle
        ) {
          return prev;
        }
        return {
          active: state.active,
          phase: state.phase,
          statusDetail: state.statusDetail,
          isAiSpeaking: state.isAiSpeaking,
          isPttActive: state.isPttActive,
          continuousMic: nextContinuous,
          hasMicToggle: nextHasToggle,
        };
      });
    },
    []
  );

  const handleOverlayEmergencyStop = useCallback(() => {
    overlayStopRef.current();
  }, []);

  const handleOverlayToggleMic = useCallback(() => {
    overlayToggleMicRef.current?.();
  }, []);

  // XML Invoices metrics & actions (preserved inside Archivio & Fatture)
  const dittaInvoices = useMemo(
    () =>
      allInvoices
        .filter((i) => i.dittaId === activeDitta.id)
        .sort((a, b) => b.dataDocumento.localeCompare(a.dataDocumento)),
    [allInvoices, activeDitta.id]
  );

  const inspectedInvoice = useMemo(
    () => dittaInvoices.find((i) => i.id === inspectedId) || null,
    [dittaInvoices, inspectedId]
  );

  const metrics = useMemo(() => {
    const active = dittaInvoices.filter((i) => !i.esclusaDaExport);
    const withIssues = active.filter((i) =>
      i.anomalie.some((a) => !a.resolved && a.severity !== 'info')
    );
    const autoFixableCount = active.filter((i) =>
      i.anomalie.some((a) => !a.resolved && a.autoFixable)
    ).length;
    const continuity = analyzeContinuity(dittaInvoices);
    return {
      totalCount: dittaInvoices.length,
      issuesCount: withIssues.length,
      autoFixableCount,
      continuityAlerts: continuity.dateGaps.length + continuity.numberingGaps.length,
    };
  }, [dittaInvoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dittaInvoices.filter((inv) => {
      const openIssues = inv.anomalie.some((a) => !a.resolved && a.severity !== 'info');
      if (filter === 'issues' && !openIssues) return false;
      if (filter === 'verified' && !inv.verificata) return false;
      if (filter === 'passiva' && inv.direction !== 'passiva') return false;
      if (filter === 'attiva' && inv.direction !== 'attiva') return false;
      if (!q) return true;
      const party = inv.direction === 'passiva' ? inv.cedente : inv.cessionario;
      return (
        party.denominazione.toLowerCase().includes(q) ||
        party.partitaIva.toLowerCase().includes(q) ||
        inv.numero.toLowerCase().includes(q) ||
        inv.dataDocumento.includes(q)
      );
    });
  }, [dittaInvoices, filter, searchQuery]);

  const handleFilesSelected = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setIsImporting(true);
    setBannerMessage(null);
    try {
      const { imported, failed } = await importInvoiceFiles(
        files,
        activeDitta,
        registry,
        dittaInvoices
      );
      if (imported.length > 0) {
        setAllInvoices((prev) => [...imported, ...prev]);
        setSection('archive');
        setArchiveTab('xml_invoices');
      }
      if (imported.length > 0 && failed.length === 0) {
        setBannerMessage({
          tone: 'success',
          text: `Importate ${imported.length} fatture elettroniche.`,
        });
      } else if (failed.length > 0) {
        setBannerMessage({
          tone: 'warning',
          text: `Importate ${imported.length} fatture. Non letti: ${failed.length} file.`,
        });
      }
    } finally {
      setIsImporting(false);
    }
  };

  const handleLoadSampleBatch = () => {
    const sample = buildSampleBatchInvoices(activeDitta, registry);
    setAllInvoices((prev) => [
      ...prev.filter((i) => i.dittaId !== activeDitta.id),
      ...sample,
    ]);
    setSelectedIds(new Set());
    setFilter('all');
    setBannerMessage({
      tone: 'warning',
      text: `Caricato lotto di prova di ${sample.length} fatture con anomalie reali.`,
    });
  };

  const handleAutoFixAll = () => {
    const targetSet = selectedIds.size > 0 ? selectedIds : new Set(dittaInvoices.map((i) => i.id));
    setAllInvoices((prev) =>
      prev.map((inv) =>
        inv.dittaId === activeDitta.id && targetSet.has(inv.id)
          ? applyAutoFixesToInvoice(inv)
          : inv
      )
    );
  };

  const handleUpdateInvoice = (updated: ParsedInvoice) => {
    setAllInvoices((prev) => prev.map((inv) => (inv.id === updated.id ? updated : inv)));
  };

  const handleSavePartyToRegistry = (invoice: ParsedInvoice) => {
    const party = invoice.direction === 'passiva' ? invoice.cedente : invoice.cessionario;
    const cleanPiva = party.partitaIva.replace(/^IT/i, '').trim();
    if (!cleanPiva) return;
    setRegistry((prev) => {
      const existing = prev.find((c) => c.partitaIva.replace(/^IT/i, '') === cleanPiva);
      if (existing) {
        return prev.map((c) =>
          c.id === existing.id ? { ...c, denominazioneCanonica: party.denominazione } : c
        );
      }
      return [
        {
          id: `reg_${Date.now()}`,
          partitaIva: cleanPiva,
          codiceFiscale: party.codiceFiscale || cleanPiva,
          denominazioneCanonica: party.denominazione,
          tipo: invoice.direction === 'passiva' ? 'Fornitore' : 'Cliente',
          contoDefault: invoice.contoContabile,
          causaleDefault: invoice.causaleContabile,
          comune: party.comune,
          provincia: party.provincia,
        },
        ...prev,
      ];
    });
  };

  const handleRealignInvoicesWithRegistry = () => {
    setAllInvoices((prev) => {
      const nextList: ParsedInvoice[] = [];
      for (const inv of prev) {
        if (inv.dittaId !== activeDitta.id) {
          nextList.push(inv);
          continue;
        }
        const refreshed = analyzeInvoiceAnomalies(
          inv,
          registry,
          nextList.filter((x) => x.dittaId === activeDitta.id)
        );
        nextList.push({
          ...inv,
          anomalie: refreshed,
          verificata: refreshed.every((a) => a.resolved || a.severity === 'info'),
        });
      }
      return nextList;
    });
  };

  // Dedicated Google Sign-In handoff page opened in Chrome/Edge by the Windows .exe
  const urlParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  if (urlParams?.get('desktop_google_auth') === '1' && urlParams.get('state')) {
    return <DesktopGoogleAuthHandoff stateToken={urlParams.get('state') || ''} />;
  }

  // Loading splash while Firebase resolves persistent local session
  if (!authReady) {
    return (
      <div className="h-screen flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
        <FramelessResizeHandles enabled={isFramelessDesktop} />
        {isFramelessDesktop && (
          <div
            onDoubleClick={() => controlDesktopWindow('toggle_maximize')}
            className="h-11 shrink-0 px-4 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 select-none pywebview-drag-region"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <img
                src="./app-icon.png"
                alt="Logo Ponte e-Bridge"
                referrerPolicy="no-referrer"
                className="h-5 w-5 rounded-md shrink-0"
              />
              <span>Ponte e-Bridge</span>
            </div>
            <div className="flex items-center gap-0.5 no-drag">
              <button
                type="button"
                title="Riduci a icona"
                aria-label="Riduci a icona"
                onClick={() => controlDesktopWindow('minimize')}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Ingrandisci / Ripristina"
                aria-label="Ingrandisci o ripristina finestra"
                onClick={() => controlDesktopWindow('toggle_maximize')}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Square className="h-3 w-3" />
              </button>
              <button
                type="button"
                title="Chiudi"
                aria-label="Chiudi Ponte e-Bridge"
                onClick={() => controlDesktopWindow('close')}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-red-500 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 flex items-center justify-center">
          <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600 dark:text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-sky-600" />
            Ripristino sessione account...
          </div>
        </div>
      </div>
    );
  }

  // Auth Gate when signed out
  if (!user) {
    return (
      <>
        <FramelessResizeHandles enabled={isFramelessDesktop} />
        <AuthGateView
          theme={settings.theme}
          isFramelessDesktop={isFramelessDesktop}
          onToggleTheme={() =>
            handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
        />
      </>
    );
  }

  // Optional 1-time password linking step right after Google sign-in
  const hasPasswordLinked = user.providerData.some((p) => p.providerId === 'password');
  const shouldPromptPasswordLink = !hasPasswordLinked && skipPwdLinkForUid !== user.uid;

  if (shouldPromptPasswordLink) {
    return (
      <>
        <FramelessResizeHandles enabled={isFramelessDesktop} />
        <AuthGateView
          theme={settings.theme}
          isFramelessDesktop={isFramelessDesktop}
          onToggleTheme={() =>
            handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
          pendingPasswordLinkUser={user}
          onSkipPasswordLink={() => {
            setSkipPwdLinkForUid(user.uid);
            try {
              localStorage.setItem(STORAGE_KEYS.skippedPwdPrompt, JSON.stringify(user.uid));
            } catch {
              // ignore
            }
          }}
          onPasswordLinked={async () => {
            setSkipPwdLinkForUid(user.uid);
            try {
              localStorage.setItem(STORAGE_KEYS.skippedPwdPrompt, JSON.stringify(user.uid));
            } catch {
              // ignore
            }
            await handleRefreshUser();
          }}
        />
      </>
    );
  }

  const sectionLabel: Record<ActiveSection, string> = {
    live_ai: 'Assistente AI Live',
    test_lab: 'Test Reale (Remote Desktop)',
    archive: 'Archivio & Fatture',
    windows_exe: 'App Windows (.exe)',
    settings: 'Impostazioni',
  };

  return (
    <div className="h-screen w-full overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <FramelessResizeHandles enabled={isFramelessDesktop} />
      {/* Global Full-Screen Luminous Blue Active Border Overlay */}
      <LiveBlueBorderOverlay
        active={liveOverlay.active}
        phase={liveOverlay.phase}
        statusDetail={liveOverlay.statusDetail}
        isAiSpeaking={liveOverlay.isAiSpeaking}
        isPttActive={liveOverlay.isPttActive}
        continuousMic={liveOverlay.continuousMic}
        pttShortcut={settings.pttShortcut}
        blueBorderEnabled={settings.blueBorderEnabled}
        onToggleMic={liveOverlay.hasMicToggle ? handleOverlayToggleMic : undefined}
        onEmergencyStop={handleOverlayEmergencyStop}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".xml,.p7m,.zip"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Clean 5-Section Fixed Sidebar (collapses smoothly to sleek icon rail on narrow windows <768px) */}
      <aside className="h-full w-16 md:w-56 xl:w-64 shrink-0 border-r border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden no-print transition-[width] duration-150">
        <div
          onDoubleClick={() => {
            if (isFramelessDesktop) controlDesktopWindow('toggle_maximize');
          }}
          className={`h-14 shrink-0 flex items-center justify-center md:justify-start gap-2.5 px-2 md:px-4 border-b border-slate-200/90 dark:border-slate-800 select-none ${
            isFramelessDesktop ? 'pywebview-drag-region' : ''
          }`}
        >
          <img
            src="./app-icon.png"
            alt="Logo Ponte e-Bridge"
            referrerPolicy="no-referrer"
            className="h-7 w-7 rounded-lg shrink-0 ring-1 ring-black/5 dark:ring-white/10"
          />
          <span className="hidden md:inline font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Ponte e-Bridge
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* Active Ditta Selector (hidden in compact rail mode) */}
          <div className="hidden md:block p-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="ditta-select"
                className="text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Ditta Contabile
              </label>
              <button
                type="button"
                onClick={() => setShowDittaModal(true)}
                className="flex items-center gap-0.5 text-xs font-medium text-[#0F2942] dark:text-sky-400 hover:underline whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                Nuova
              </button>
            </div>
            <select
              id="ditta-select"
              value={activeDitta.id}
              onChange={(e) => {
                handleUpdateSettings({ activeDittaId: e.target.value });
                setSelectedIds(new Set());
                setInspectedId(null);
              }}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {ditte.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.codiceDittaEBridge} — {d.ragioneSociale}
                </option>
              ))}
            </select>
            <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              P.IVA {activeDitta.partitaIva} · IVA {activeDitta.regimeIva}
            </div>
          </div>

          {/* 5 Primary Navigation Links */}
          <nav className="p-2 md:p-3 space-y-1">
            {(
              [
                ['live_ai', 'Assistente AI Live', MonitorCheck, 0],
                ['test_lab', 'Test Reale (RDP)', FlaskConical, 0],
                ['archive', 'Archivio & Fatture', FolderArchive, metrics.issuesCount],
                ['windows_exe', 'App Windows (.exe)', Laptop, 0],
                ['settings', 'Impostazioni', Settings2, 0],
              ] as [ActiveSection, string, React.ComponentType<{ className?: string }>, number][]
            ).map(([key, label, Icon, badgeCount]) => (
              <button
                key={key}
                type="button"
                title={label}
                aria-label={label}
                onClick={() => setSection(key)}
                className={`w-full flex items-center justify-center md:justify-between rounded-md px-2 md:px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap relative ${
                  section === key
                    ? 'bg-[#0F2942]/10 dark:bg-sky-500/15 text-[#0F2942] dark:text-sky-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="hidden md:inline">{label}</span>
                </span>
                {badgeCount > 0 && (
                  <span className="hidden md:inline font-mono text-xs font-semibold tabular-nums text-red-700 dark:text-red-400">
                    {badgeCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        {/* Account & Light/Dark Footer (always pinned at bottom-left) */}
        <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-2 md:p-4 space-y-2 md:space-y-3 bg-white dark:bg-slate-900">
          {/* Compact Theme Toggle for narrow windows (<768px) */}
          <div className="flex md:hidden justify-center">
            <button
              type="button"
              title={settings.theme === 'dark' ? 'Passa a tema chiaro' : 'Passa a tema scuro'}
              aria-label="Cambia tema"
              onClick={() =>
                handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
              }
              className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>

          <div className="hidden md:flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Tema</span>
            <div className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => handleUpdateSettings({ theme: 'light' })}
                className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                Chiaro
              </button>
              <button
                type="button"
                onClick={() => handleUpdateSettings({ theme: 'dark' })}
                className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
                  settings.theme === 'dark'
                    ? 'bg-slate-950 text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                Scuro
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSection('settings')}
            title={`${user.displayName || 'Account Studio'} — v${installedVersion}`}
            className="hidden md:block w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
          >
            <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {user.displayName || 'Account Studio'}
            </div>
            <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {user.email}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span className="font-mono">v{installedVersion}</span>
              <span>{isStandaloneExe ? 'App Windows' : 'Aggiornamenti →'}</span>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Area: Fixed Top Bar + Inner Scrollable Workspace */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {/* Strict Top Bar Contract (always pinned at top; acts as frameless window titlebar on Windows desktop) */}
        <header
          onDoubleClick={() => {
            if (isFramelessDesktop) controlDesktopWindow('toggle_maximize');
          }}
          className={`h-14 shrink-0 border-b border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 lg:px-6 flex items-center justify-between gap-4 select-none no-print ${
            isFramelessDesktop ? 'pywebview-drag-region pr-2 lg:pr-2' : ''
          }`}
        >
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="font-mono text-xs text-slate-400 dark:text-slate-500 shrink-0 hidden sm:inline">
              Ditta {activeDitta.codiceDittaEBridge}
            </span>
            <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
            <span className="font-medium text-slate-600 dark:text-slate-300 truncate">
              {activeDitta.ragioneSociale}
            </span>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="font-semibold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              {sectionLabel[section]}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 no-drag">
            {updateResult?.ok && updateResult.hasUpdate ? (
              <button
                type="button"
                title={`Aggiorna a v${updateResult.latestVersion}${updateResult.notes ? ` — ${updateResult.notes}` : ''}`}
                disabled={applyingUpdate}
                onClick={handleHeaderApplyUpdate}
                className="flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-all active:scale-[0.96] disabled:opacity-60 animate-pulse focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
              >
                <Download className={`h-3.5 w-3.5 ${applyingUpdate ? 'animate-bounce' : ''}`} />
                <span className="hidden sm:inline">
                  {applyingUpdate ? 'Aggiornamento...' : `Aggiorna a v${updateResult.latestVersion}`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                title={
                  updateResult?.ok
                    ? `Sei già all'ultima versione (v${installedVersion})`
                    : 'Verifica aggiornamenti disponibili'
                }
                disabled={checkingUpdate}
                onClick={handleHeaderCheckUpdates}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 transition-all active:scale-[0.96] disabled:opacity-60"
              >
                {updateResult?.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                )}
                <span className="hidden sm:inline">
                  {checkingUpdate ? 'Verifica...' : updateResult?.ok ? 'Aggiornato' : 'Aggiorna'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSection('test_lab')}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 transition-all active:scale-[0.96]"
            >
              <FlaskConical className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              Test Reale RDP
            </button>
            {!isStandaloneExe && (
              <button
                type="button"
                onClick={() => setSection('windows_exe')}
                className="flex items-center gap-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 px-3 py-1.5 text-xs font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 whitespace-nowrap shrink-0 transition-colors"
              >
                <Laptop className="h-3.5 w-3.5" />
                App Windows
              </button>
            )}

            {/* Integrated sleek Windows window controls (only when frameless desktop window is active) */}
            {isFramelessDesktop && (
              <div className="flex items-center gap-0.5 ml-2 pl-2 border-l border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  title="Riduci a icona"
                  aria-label="Riduci a icona"
                  onClick={() => controlDesktopWindow('minimize')}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Ingrandisci / Ripristina"
                  aria-label="Ingrandisci o ripristina finestra"
                  onClick={() => controlDesktopWindow('toggle_maximize')}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <Square className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Chiudi"
                  aria-label="Chiudi finestra"
                  onClick={() => controlDesktopWindow('close')}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-red-500 hover:text-white transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Scrollable Inner Viewport */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
          <main className="min-w-0 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {section === 'live_ai' && (
            <LiveScreenCompareView
              ditta={activeDitta}
              invoices={dittaInvoices}
              registry={registry}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onOpenSettings={() => setSection('settings')}
              onOpenTestLab={() => setSection('test_lab')}
              onOpenWindowsExe={() => setSection('windows_exe')}
              adeCredentials={adeCredentials}
              onDeleteLearnedApp={
                user
                  ? (appKey: string) => {
                      deleteCloudUiMemoryProfile(user, appKey).catch(() => {});
                    }
                  : undefined
              }
              onLiveOverlayChange={handleLiveOverlayChange}
              onRecordCompletedAudit={handleRecordCompletedAudit}
            />
          )}

          {section === 'test_lab' && (
            <RemoteDesktopTestLabView
              ditta={activeDitta}
              settings={settings}
              onOpenSettings={() => setSection('settings')}
              onLiveOverlayChange={handleLiveOverlayChange}
              onRecordCompletedAudit={handleRecordCompletedAudit}
            />
          )}

          {section === 'windows_exe' && (
            <WindowsExeBuilderView
              ditta={activeDitta}
              registry={registry}
              settings={settings}
              adeCredentials={adeCredentials}
              onOpenSettings={() => setSection('settings')}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              user={user}
              settings={settings}
              adeCredentials={adeCredentials}
              adeHint={adeHint}
              cloudSyncStatus={cloudSyncStatus}
              onUpdateSettings={handleUpdateSettings}
              onSaveAdeCredentials={handleSaveAdeCredentials}
              onDeleteAdeCredentials={handleDeleteAdeCredentials}
              onRefreshUser={handleRefreshUser}
              onOpenWindowsExe={() => setSection('windows_exe')}
            />
          )}

          {section === 'archive' && (
            <div className="space-y-5">
              {/* Clean Sub-Navigation for Archive & Legacy XML Tools */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                  {(
                    [
                      ['cloud_audits', `Storico Verifiche Cloud (${cloudAudits.length})`, CloudCheck],
                      ['xml_invoices', `Fatture XML / P7M (${dittaInvoices.length})`, FileCheck2],
                      ['continuity', `Continuità 3gg (${metrics.continuityAlerts})`, CalendarClock],
                      ['registry', `Rubrica (${registry.length})`, BookOpen],
                      ['export', 'Esporta ZIP e-Bridge', FolderArchive],
                    ] as [ArchiveSubTab, string, React.ComponentType<{ className?: string }>][]
                  ).map(([tabKey, label, Icon]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setArchiveTab(tabKey)}
                      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        archiveTab === tabKey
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

              {/* Subtab 1: Cloud Audits History (Firestore) */}
              {archiveTab === 'cloud_audits' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Storico Verifiche AI Salvate su Firebase
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Ogni fattura verificata o corretta in e-Bridge viene registrata privatamente nel tuo account.
                      </p>
                    </div>
                  </div>

                  {cloudAudits.length === 0 ? (
                    <div className="p-10 text-center space-y-2">
                      <CloudCheck className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-700" />
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        Nessuna verifica salvata nel cloud ancora
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Completa una verifica in <strong>Assistente AI Live</strong> oppure nel <strong>Test Reale (RDP)</strong> per vederla salvata qui.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Data / Ora</th>
                            <th className="px-4 py-2.5 font-medium">Fattura</th>
                            <th className="px-4 py-2.5 font-medium">Controparte</th>
                            <th className="px-4 py-2.5 font-medium">Differenze</th>
                            <th className="px-4 py-2.5 font-medium">Controllo</th>
                            <th className="px-4 py-2.5 font-medium">Salvataggio</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {cloudAudits.map((a) => (
                            <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {new Date(a.createdAtIso).toLocaleString('it-IT', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </td>
                              <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-white">
                                {a.invoiceNumber}
                              </td>
                              <td className="px-4 py-3 text-slate-800 dark:text-slate-200">
                                {a.supplierName}
                              </td>
                              <td className="px-4 py-3 font-mono tabular-nums">
                                {a.diffCount > 0 ? `${a.diffCount} corrette` : 'Coincide'}
                              </td>
                              <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                                {a.controlModeUsed === 'hybrid_tab'
                                  ? 'Mouse + Tab'
                                  : a.controlModeUsed === 'keyboard_tab'
                                  ? 'Solo Tab'
                                  : 'Mouse AI'}
                              </td>
                              <td className="px-4 py-3 font-medium text-emerald-700 dark:text-emerald-400">
                                {a.saveModeUsed === 'auto_save' ? 'Automatico' : 'Confermato'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Subtab 2: XML / P7M Acquisition */}
              {archiveTab === 'xml_invoices' && (
                <div className="space-y-4">
                  {bannerMessage && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-xs">
                      <div className="flex items-center gap-2">
                        {bannerMessage.tone === 'success' ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : bannerMessage.tone === 'warning' ? (
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                        ) : (
                          <AlertCircle className="h-4 w-4 text-red-600" />
                        )}
                        <span>{bannerMessage.text}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBannerMessage(null)}
                        className="underline text-slate-500"
                      >
                        Chiudi
                      </button>
                    </div>
                  )}

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      if (e.dataTransfer.files) handleFilesSelected(e.dataTransfer.files);
                    }}
                    className={`rounded-xl border border-dashed p-6 text-center transition-colors ${
                      isDragging
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <FilePlus2 className="mx-auto h-7 w-7 text-[#0F2942] dark:text-sky-400" />
                    <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                      Trascina qui fatture XML / P7M / ZIP dell’Agenzia delle Entrate
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        disabled={isImporting}
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-semibold text-white"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {isImporting ? 'Lettura...' : 'Seleziona File'}
                      </button>
                      <button
                        type="button"
                        onClick={handleLoadSampleBatch}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Carica Lotto di Prova
                      </button>
                    </div>
                  </div>

                  {dittaInvoices.length > 0 && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              placeholder="Cerca fornitore o numero..."
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              className="w-56 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-3 py-1.5 text-xs"
                            />
                          </div>
                          {(['all', 'issues', 'verified'] as InvoiceFilter[]).map((k) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setFilter(k)}
                              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                                filter === k
                                  ? 'bg-[#0F2942] dark:bg-sky-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {k === 'all' ? 'Tutte' : k === 'issues' ? 'Con anomalie' : 'Verificate'}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          {metrics.autoFixableCount > 0 && (
                            <button
                              type="button"
                              onClick={handleAutoFixAll}
                              className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              <Wrench className="h-3.5 w-3.5" />
                              Correggi Automatiche ({metrics.autoFixableCount})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setAllInvoices((prev) =>
                                prev.filter((i) => i.dittaId !== activeDitta.id)
                              );
                            }}
                            className="flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Svuota
                          </button>
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                            <tr>
                              <th className="px-4 py-2.5 font-medium">Data</th>
                              <th className="px-4 py-2.5 font-medium">Numero</th>
                              <th className="px-4 py-2.5 font-medium">Controparte</th>
                              <th className="px-4 py-2.5 font-medium text-right">Totale</th>
                              <th className="px-4 py-2.5 font-medium">Stato</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {filteredInvoices.map((inv) => {
                              const party =
                                inv.direction === 'passiva' ? inv.cedente : inv.cessionario;
                              const openErrs = inv.anomalie.filter(
                                (a) => !a.resolved && a.severity !== 'info'
                              ).length;
                              return (
                                <tr
                                  key={inv.id}
                                  onClick={() => setInspectedId(inv.id)}
                                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                >
                                  <td className="px-4 py-2.5 font-mono tabular-nums">
                                    {fmtDateIt(inv.dataDocumento)}
                                  </td>
                                  <td className="px-4 py-2.5 font-mono font-semibold">
                                    {inv.numero}
                                  </td>
                                  <td className="px-4 py-2.5">{party.denominazione}</td>
                                  <td className="px-4 py-2.5 font-mono tabular-nums text-right">
                                    {fmtEuro(inv.importoTotaleDocumento)}
                                  </td>
                                  <td className="px-4 py-2.5">
                                    {openErrs > 0 ? (
                                      <span className="font-medium text-red-700 dark:text-red-400">
                                        {openErrs} anomalie
                                      </span>
                                    ) : (
                                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                        Pronta
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {archiveTab === 'continuity' && (
                <ContinuityView
                  ditta={activeDitta}
                  invoices={dittaInvoices}
                  onTriggerImport={() => fileInputRef.current?.click()}
                />
              )}

              {archiveTab === 'registry' && (
                <RegistryView
                  registry={registry}
                  onAddContact={(c) => setRegistry((prev) => [c, ...prev])}
                  onUpdateContact={(u) =>
                    setRegistry((prev) => prev.map((c) => (c.id === u.id ? u : c)))
                  }
                  onDeleteContact={(id) =>
                    setRegistry((prev) => prev.filter((c) => c.id !== id))
                  }
                  onRealignInvoices={handleRealignInvoicesWithRegistry}
                />
              )}

              {archiveTab === 'export' && (
                <ExportBridgeView ditta={activeDitta} invoices={dittaInvoices} registry={registry} />
              )}
            </div>
          )}
          </main>
        </div>
      </div>

      {/* Drawers & Modals */}
      {inspectedInvoice && (
        <InvoiceInspector
          invoice={inspectedInvoice}
          onClose={() => setInspectedId(null)}
          onUpdate={handleUpdateInvoice}
          onAutoFix={(invoiceId) =>
            setAllInvoices((prev) =>
              prev.map((inv) => (inv.id === invoiceId ? applyAutoFixesToInvoice(inv) : inv))
            )
          }
          onSaveToRegistry={handleSavePartyToRegistry}
        />
      )}

      {showDittaModal && (
        <DittaModal
          onClose={() => setShowDittaModal(false)}
          onSave={(d) => {
            setDitte((prev) => [...prev, d]);
            handleUpdateSettings({ activeDittaId: d.id });
            setShowDittaModal(false);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PonteAppShell />
    </ErrorBoundary>
  );
}
