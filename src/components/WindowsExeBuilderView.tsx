import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Globe,
  Keyboard,
  Laptop,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import {
  AdeCredentialsPlain,
  DittaProfile,
  RegistryContact,
  UserSettingsState,
} from '../types/invoice';
import { APP_VERSION } from '../version';
import { downloadWindowsAgentZip } from '../utils/windowsAgentGenerator';
import { checkDesktopBridgeStatus, DesktopBridgeStatus } from '../services/desktopBridgeClient';
import {
  getStoredApiServerUrl,
  getStoredUpdateManifestUrl,
  isRunningInsideStandaloneExe,
} from '../services/apiConfig';

interface WindowsExeBuilderViewProps {
  ditta: DittaProfile;
  registry: RegistryContact[];
  settings: UserSettingsState;
  adeCredentials: AdeCredentialsPlain | null;
  onOpenSettings: () => void;
}

const CONTROL_LABELS: Record<UserSettingsState['controlMode'], string> = {
  hybrid_tab: 'Ibrido RDP (Mouse ancoraggio + Tab veloce)',
  keyboard_tab: 'Solo Tastiera (Tab + Scorciatoie)',
  mouse_vision: 'Visione Mouse AI',
};

export const WindowsExeBuilderView: React.FC<WindowsExeBuilderViewProps> = ({
  ditta,
  registry,
  settings,
  adeCredentials,
  onOpenSettings,
}) => {
  const defaultServerUrl =
    getStoredApiServerUrl() ||
    (typeof window !== 'undefined' && !isRunningInsideStandaloneExe()
      ? window.location.origin
      : '');

  const [serverUrlInput, setServerUrlInput] = useState<string>(defaultServerUrl);
  const [updateUrlInput, setUpdateUrlInput] = useState<string>(() => {
    const saved = getStoredUpdateManifestUrl();
    if (saved && saved.startsWith('http')) return saved;
    return defaultServerUrl ? `${defaultServerUrl}/api/releases/latest` : '';
  });

  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<DesktopBridgeStatus>({ connected: false });
  const [checkingBridge, setCheckingBridge] = useState(false);

  const probeBridge = async () => {
    setCheckingBridge(true);
    const st = await checkDesktopBridgeStatus(1400);
    setBridgeStatus(st);
    setCheckingBridge(false);
  };

  useEffect(() => {
    probeBridge();
  }, []);

  const isDevPreviewUrl = serverUrlInput.includes('ais-dev-');

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    setDownloaded(false);
    try {
      const cleanServer = serverUrlInput.trim().replace(/\/+$/, '');
      const cleanUpdate =
        updateUrlInput.trim() || (cleanServer ? `${cleanServer}/api/releases/latest` : '');
      await downloadWindowsAgentZip({
        ditta,
        registry,
        settings,
        backendUrl: cleanServer,
        updateManifestUrl: cleanUpdate,
        adeMethod: adeCredentials?.authMethod || 'fisconline',
      });
      setDownloaded(true);
    } catch (err: unknown) {
      setDownloadError(
        err instanceof Error
          ? err.message
          : 'Impossibile scaricare il pacchetto Windows standalone.'
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            App Desktop Windows Standalone (.exe) · v{APP_VERSION}
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Contiene in locale <strong>tutti i file reali dell’app Ponte e-Bridge</strong> (finestra moderna senza barra nera, icona ufficiale nella barra applicazioni, controllo reale mouse/tastiera e auto-aggiornamento completo con 1 clic).
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Impostazioni & Aggiornamenti
        </button>
      </div>

      {/* Live Local Bridge Connection Status */}
      <div
        className={`rounded-xl border px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
          bridgeStatus.connected
            ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
            : 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <MousePointerClick className="h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">
              {bridgeStatus.connected
                ? `App Desktop Windows ATTIVA (v${bridgeStatus.version || APP_VERSION} · ${bridgeStatus.screenWidth}×${bridgeStatus.screenHeight}) — Controllo PC pronto`
                : 'App Windows (.exe) non ancora attiva su questo computer'}
            </div>
            <div className="text-[11px] opacity-85 mt-0.5">
              {bridgeStatus.connected
                ? 'Tutti i comandi vocali, clic, Tab, cattura schermo 1:1 e aggiornamento automatico con 1 clic sono già attivi.'
                : 'Scarica e installa il pacchetto standalone qui sotto: funziona su qualunque PC Windows senza account Google di sviluppo.'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={probeBridge}
          disabled={checkingBridge}
          className="flex items-center gap-1.5 rounded-lg border border-current/25 bg-white/80 dark:bg-slate-900/80 px-3 py-1.5 text-xs font-semibold hover:bg-white dark:hover:bg-slate-900 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingBridge ? 'animate-spin' : ''}`} />
          {checkingBridge ? 'Controllo...' : 'Rileva App Windows'}
        </button>
      </div>

      {/* Main Download Hero Card */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-xl">
            <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4" />
              100% Standalone in locale (http://localhost:47821) · Zero login AI Studio · Auto-Updater integrato
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Pacchetto Standalone v{APP_VERSION} per {ditta.ragioneSociale}
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Crea il nuovo <strong>Ponte_eBridge.exe</strong> nativo con icona ufficiale su Desktop, Menu Start e barra applicazioni, finestra moderna senza barra nera e <strong>Auto-Updater completo</strong> (da v2.5.5 in poi si aggiorna in 1 clic senza dover mai più reinstallare!).
            </p>
          </div>

          <button
            type="button"
            disabled={downloading}
            onClick={handleDownload}
            className="flex items-center gap-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 hover:bg-[#173a5e] dark:hover:bg-sky-500 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            {downloading ? 'Creazione pacchetto standalone...' : `Scarica App Windows v${APP_VERSION} (.zip)`}
          </button>
        </div>

        {/* Optional Public Server AI & Update Channel Inputs */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Globe className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            Indirizzo Server AI Pubblico & Canale Aggiornamenti (modificabile anche dopo in Impostazioni)
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                URL Server AI Pubblico
              </label>
              <input
                type="url"
                value={serverUrlInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setServerUrlInput(val);
                  if (!updateUrlInput || updateUrlInput.endsWith('/api/releases/latest')) {
                    const clean = val.trim().replace(/\/+$/, '');
                    setUpdateUrlInput(clean ? `${clean}/api/releases/latest` : '');
                  }
                }}
                placeholder="https://la-tua-app-pubblicata.run.app"
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                URL Canale Aggiornamenti (Server o GitHub Releases)
              </label>
              <input
                type="url"
                value={updateUrlInput}
                onChange={(e) => setUpdateUrlInput(e.target.value)}
                placeholder="https://api.github.com/repos/utente/repo/releases/latest"
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {isDevPreviewUrl && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              Nota: l’app .exe si aprirà comunque <strong>subito in locale senza login AI Studio</strong> su qualsiasi PC. Se vuoi distribuirla ad altri PC per usare anche la Voce AI e gli aggiornamenti online senza il tuo account Google, pubblica l’app (pulsante <strong>Pubblica / Share</strong>) e inserisci qui (o in Impostazioni) l’URL pubblico oppure il link GitHub Releases.
            </p>
          )}
        </div>

        {downloadError && (
          <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-800 dark:text-red-200 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{downloadError}</span>
          </div>
        )}

        {downloaded && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              Pacchetto standalone v{APP_VERSION} scaricato! Estrai tutto lo ZIP sul PC Windows e fai doppio clic su{' '}
              <strong className="font-mono">Installa_Ponte_eBridge.bat</strong> (chiude in automatico la vecchia versione e installa quella nuova).
            </span>
          </div>
        )}

        {/* Synced Configuration Summary */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
              <Keyboard className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              Controllo Remote Desktop
            </div>
            <div className="mt-1 font-semibold text-slate-900 dark:text-white">
              {CONTROL_LABELS[settings.controlMode]}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Velocità: {settings.rdpSpeed} · Precisione DPI 1:1
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
              <Monitor className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              Bordo Blu Monitor (Win32)
            </div>
            <div className="mt-1 font-semibold text-slate-900 dark:text-white">
              {settings.blueBorderEnabled ? 'Attivo su tutto il monitor' : 'Disattivato'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Visibile sopra Remote Desktop & e-Bridge
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
              <Laptop className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              Aggiornamenti 1-Clic
            </div>
            <div className="mt-1 font-semibold text-slate-900 dark:text-white">
              Auto-Updater v{APP_VERSION} incluso
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Impostazioni → Verifica aggiornamenti
            </div>
          </div>
        </div>
      </div>

      {/* 3-Step Installation Guide */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          {
            step: '1',
            title: 'Estrai la cartella ZIP',
            desc: 'Fai tasto destro sul file scaricato e scegli "Estrai tutto..." su qualsiasi PC Windows.',
          },
          {
            step: '2',
            title: 'Doppio clic sul file .bat',
            desc: 'Avvia Installa_Ponte_eBridge.bat: chiude la vecchia versione, compila Ponte_eBridge.exe con icona ufficiale e finestra senza barra nera e crea il collegamento sul Desktop.',
          },
          {
            step: '3',
            title: 'Apri subito e aggiorna in 1 clic',
            desc: 'Ponte e-Bridge si apre subito con il tuo account. Da questa versione in poi anche finestra, icona e scorciatoie si aggiornano automaticamente da Impostazioni.',
          },
        ].map((item) => (
          <div
            key={item.step}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 dark:bg-sky-950 text-xs font-bold font-mono text-sky-700 dark:text-sky-300">
              {item.step}
            </span>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{item.title}</h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {item.desc}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};
