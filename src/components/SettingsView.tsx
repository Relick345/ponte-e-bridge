import React, { useEffect, useState } from 'react';
import {
  EmailAuthProvider,
  linkWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  User,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Keyboard,
  KeyRound,
  Lock,
  LogOut,
  Mic,
  Moon,
  RefreshCw,
  Save,
  ShieldCheck,
  Sun,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { auth, FIREBASE_CONSOLE_AUTH_URL } from '../firebase';
import { APP_RELEASE_DATE, APP_VERSION } from '../version';
import {
  applyStandaloneExeUpdate,
  checkForAppUpdates,
  loadDesktopRuntimeConfig,
  restartStandaloneExe,
  saveDesktopRemoteUrls,
  testAiServerConnection,
  UpdateCheckResult,
} from '../services/apiConfig';
import {
  AdeCredentialsPlain,
  ControlMode,
  PttShortcut,
  RdpSpeed,
  UserSettingsState,
  VoiceName,
  WorkspaceLayoutMode,
} from '../types/invoice';

interface SettingsViewProps {
  user: User;
  settings: UserSettingsState;
  adeCredentials: AdeCredentialsPlain | null;
  adeHint: string;
  cloudSyncStatus: 'synced' | 'saving' | 'unverified';
  onUpdateSettings: (patch: Partial<UserSettingsState>) => void;
  onSaveAdeCredentials: (creds: AdeCredentialsPlain) => Promise<void>;
  onDeleteAdeCredentials: () => Promise<void>;
  onRefreshUser: () => Promise<void>;
  onOpenWindowsExe?: () => void;
}

const EMPTY_ADE: AdeCredentialsPlain = {
  authMethod: 'fisconline',
  codiceUtente: '',
  password: '',
  pin: '',
  codiceFiscaleDelegante: '',
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  settings,
  adeCredentials,
  adeHint,
  cloudSyncStatus,
  onUpdateSettings,
  onSaveAdeCredentials,
  onDeleteAdeCredentials,
  onRefreshUser,
  onOpenWindowsExe,
}) => {
  const [adeForm, setAdeForm] = useState<AdeCredentialsPlain>(adeCredentials || EMPTY_ADE);
  const [showAdeSecrets, setShowAdeSecrets] = useState(false);
  const [savingVault, setSavingVault] = useState(false);
  const [vaultMessage, setVaultMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [linkingPwd, setLinkingPwd] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{
    tone: 'ok' | 'err';
    text: string;
    showConsoleLink?: boolean;
  } | null>(null);
  const [verifMsg, setVerifMsg] = useState<string | null>(null);

  // Version & Auto-Updater state
  const [installedVersion, setInstalledVersion] = useState<string>(APP_VERSION);
  const [isStandaloneExe, setIsStandaloneExe] = useState<boolean>(false);
  const [supportsFullOta, setSupportsFullOta] = useState<boolean>(false);
  const [apiServerUrl, setApiServerUrl] = useState<string>('');
  const [updateManifestUrl, setUpdateManifestUrl] = useState<string>('');
  const [savingUrls, setSavingUrls] = useState<boolean>(false);
  const [urlsFeedback, setUrlsFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [applyingUpdate, setApplyingUpdate] = useState<boolean>(false);
  const [applyFeedback, setApplyFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (adeCredentials) {
      setAdeForm(adeCredentials);
    }
  }, [adeCredentials]);

  useEffect(() => {
    loadDesktopRuntimeConfig()
      .then((cfg) => {
        setInstalledVersion(cfg.installedVersion || APP_VERSION);
        setIsStandaloneExe(cfg.isStandaloneExe);
        setSupportsFullOta(Boolean(cfg.supportsFullOta));
        setApiServerUrl(cfg.apiServerUrl || '');
        setUpdateManifestUrl(cfg.updateManifestUrl || '');
      })
      .catch(() => {});
  }, []);

  const handleSaveRemoteUrls = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUrls(true);
    setUrlsFeedback(null);
    const cleanApi = apiServerUrl.trim().replace(/\/+$/, '');
    const rawUpdate = updateManifestUrl.trim();
    const shouldFollowApi =
      !rawUpdate ||
      (cleanApi &&
        /\/api\/releases\/latest(\?.*)?$/i.test(rawUpdate) &&
        !rawUpdate.startsWith(cleanApi));
    const cleanUpdate = shouldFollowApi
      ? cleanApi
        ? `${cleanApi}/api/releases/latest`
        : ''
      : rawUpdate;
    setApiServerUrl(cleanApi);
    setUpdateManifestUrl(cleanUpdate);
    await saveDesktopRemoteUrls({
      apiServerUrl: cleanApi,
      updateManifestUrl: cleanUpdate,
    });
    if (cleanApi) {
      const probe = await testAiServerConnection(cleanApi);
      setUrlsFeedback(
        probe.ok
          ? {
              tone: 'ok',
              text: `Server AI Pubblico CONNESSO (v${probe.version || installedVersion})! Voce Live, Test Reale e Aggiornamenti sono ora attivi.`,
            }
          : {
              tone: 'err',
              text:
                probe.error ||
                'Indirizzi salvati, ma il server non ha risposto come server pubblico.',
            }
      );
    } else {
      setUrlsFeedback({
        tone: 'ok',
        text: 'Indirizzi salvati correttamente.',
      });
    }
    setSavingUrls(false);
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setApplyFeedback(null);
    const res = await checkForAppUpdates(installedVersion, updateManifestUrl.trim() || undefined);
    setUpdateResult(res);
    setCheckingUpdate(false);
  };

  const handleApplyUpdate = async () => {
    if (!updateResult?.bundleUrl || !updateResult.latestVersion) return;
    setApplyingUpdate(true);
    setApplyFeedback(null);
    const res = await applyStandaloneExeUpdate(updateResult.bundleUrl, updateResult.latestVersion);
    setApplyingUpdate(false);
    if (res.ok) {
      if (res.needsRestart) {
        setApplyFeedback({
          tone: 'ok',
          text: `Aggiornamento v${updateResult.latestVersion} installato (interfaccia + motore Windows)! Riavvio automatico dell’app...`,
        });
        window.setTimeout(async () => {
          const restarted = await restartStandaloneExe();
          if (!restarted) window.location.reload();
        }, 900);
      } else {
        setApplyFeedback({
          tone: 'ok',
          text: `Aggiornamento v${updateResult.latestVersion} installato! Riavvio dell’interfaccia in corso...`,
        });
        window.setTimeout(() => {
          window.location.reload();
        }, 1100);
      }
    } else {
      setApplyFeedback({
        tone: 'err',
        text: res.error || 'Impossibile completare l’aggiornamento automatico.',
      });
    }
  };

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  const hasGoogleProvider = user.providerData.some((p) => p.providerId === 'google.com');

  const handleSaveVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setVaultMessage(null);
    if (!adeForm.codiceUtente.trim() || !adeForm.password.trim()) {
      setVaultMessage({
        tone: 'err',
        text: 'Inserisci almeno Codice Utente (o Codice Fiscale) e Password.',
      });
      return;
    }
    setSavingVault(true);
    try {
      await onSaveAdeCredentials(adeForm);
      setVaultMessage({
        tone: 'ok',
        text: 'Credenziali cifrate (AES-256) e salvate nel tuo account Firebase. Verranno ripristinate automaticamente ad ogni accesso.',
      });
    } catch (err: unknown) {
      setVaultMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Impossibile salvare nel cloud.',
      });
    } finally {
      setSavingVault(false);
    }
  };

  const handleClearVault = async () => {
    setSavingVault(true);
    setVaultMessage(null);
    try {
      await onDeleteAdeCredentials();
      setAdeForm(EMPTY_ADE);
      setVaultMessage({ tone: 'ok', text: 'Credenziali rimosse dal tuo account cloud.' });
    } catch {
      setVaultMessage({ tone: 'err', text: 'Impossibile rimuovere le credenziali adesso.' });
    } finally {
      setSavingVault(false);
    }
  };

  const handleLinkPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdFeedback(null);
    if (!user.email) return;
    if (newPassword.length < 6) {
      setPwdFeedback({ tone: 'err', text: 'La password deve avere almeno 6 caratteri.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdFeedback({ tone: 'err', text: 'Le due password non coincidono.' });
      return;
    }
    setLinkingPwd(true);
    try {
      const cred = EmailAuthProvider.credential(user.email, newPassword);
      await linkWithCredential(user, cred);
      setNewPassword('');
      setConfirmPassword('');
      await onRefreshUser();
      setPwdFeedback({
        tone: 'ok',
        text: 'Password collegata! Ora puoi entrare sia con Google che con Email e Password.',
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setPwdFeedback({
          tone: 'err',
          text: 'Abilita prima il provider "Email/Password" in Firebase Console per collegare una password.',
          showConsoleLink: true,
        });
      } else if (code === 'auth/requires-recent-login') {
        setPwdFeedback({
          tone: 'err',
          text: 'Per sicurezza esci e rientra con Google, poi imposta la password.',
        });
      } else {
        setPwdFeedback({ tone: 'err', text: 'Impossibile collegare la password in questo momento.' });
      }
    } finally {
      setLinkingPwd(false);
    }
  };

  const [resetEmailFeedback, setResetEmailFeedback] = useState<string | null>(null);

  const handleResendVerification = async () => {
    setVerifMsg(null);
    try {
      await sendEmailVerification(user);
      setVerifMsg(
        `Email di verifica inviata a ${user.email}. Controlla anche la cartella Spam / Posta indesiderata (mittente: noreply@...), poi premi "Ho verificato, aggiorna".`
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/too-many-requests') {
        setVerifMsg(
          'Firebase ha temporaneamente limitato gli invii per questa email. Controlla in Spam oppure attendi qualche minuto e riprova.'
        );
      } else {
        setVerifMsg(`Errore invio email di verifica (${code || 'imprevisto'}). Puoi comunque continuare a usare e salvare tutto normalmente.`);
      }
    }
  };

  const handleSendResetEmail = async () => {
    if (!user.email) return;
    setResetEmailFeedback(null);
    try {
      await sendPasswordResetEmail(auth, user.email);
      setResetEmailFeedback(
        `Email di reset password inviata a ${user.email} (controlla anche Spam / Posta indesiderata).`
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      setResetEmailFeedback(
        code === 'auth/too-many-requests'
          ? 'Troppe richieste ravvicinate. Attendi qualche minuto prima di riprovare.'
          : `Impossibile inviare il reset password (${code || 'errore temporaneo'}).`
      );
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Impostazioni Account & Automazione
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Tutte le preferenze sono salvate sul tuo account Firebase personale e sincronizzate automaticamente. Nessuna chiave API da configurare.
          </p>
        </div>
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {cloudSyncStatus === 'saving'
            ? 'Salvataggio cloud...'
            : cloudSyncStatus === 'unverified'
            ? 'Email da verificare per sync cloud'
            : 'Sincronizzato su Firebase'}
        </div>
      </div>

      {/* Email Verification Notice (informational only — cloud sync is ALREADY active!) */}
      {!user.emailVerified && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong>Email non ancora confermata ({user.email})</strong> — il salvataggio cloud Firebase funziona già comunque. Se non trovi l’email controlla <strong>Spam / Posta indesiderata</strong> oppure premi "Reinvia email di verifica".
              {verifMsg && <p className="mt-1 font-medium">{verifMsg}</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <button
              type="button"
              onClick={onRefreshUser}
              className="flex items-center gap-1.5 rounded-md bg-amber-700 hover:bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Ho verificato, aggiorna
            </button>
            <button
              type="button"
              onClick={handleResendVerification}
              className="rounded-md border border-amber-400 dark:border-amber-700 px-3 py-1.5 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40"
            >
              Reinvia email di verifica
            </button>
          </div>
        </div>
      )}

      {/* 1. Account & Sicurezza */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Account & Accesso Persistente
            </h2>
          </div>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Esci dall’Account
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
            <div className="text-slate-500 dark:text-slate-400">Account connesso</div>
            <div className="mt-1 font-semibold text-slate-900 dark:text-white">
              {user.displayName || 'Operatore Studio'}
            </div>
            <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
              {user.email}
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3 flex flex-col justify-between gap-2">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Metodi di accesso attivi</div>
              <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                {[
                  hasGoogleProvider ? 'Google' : null,
                  hasPasswordProvider ? 'Email + Password' : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Standard'}
              </div>
              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                Sessione salvata localmente: resti loggata automaticamente
              </div>
            </div>
            {user.email && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleSendResetEmail}
                  className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline"
                >
                  Invia email di reset password (Firebase)
                </button>
                {resetEmailFeedback && (
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {resetEmailFeedback}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Link Password to Google Account if not yet linked */}
        {!hasPasswordProvider && user.email && (
          <form
            onSubmit={handleLinkPassword}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <KeyRound className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              Collega una Password personale al tuo account Google
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Così potrai accedere anche digitando solo email e password da un altro computer.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="password"
                minLength={6}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Nuova password (min. 6 caratteri)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
              <input
                type="password"
                minLength={6}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Conferma password"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            {pwdFeedback && (
              <div
                className={`text-xs ${
                  pwdFeedback.tone === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-800 dark:text-amber-300'
                } space-y-1`}
              >
                <p>{pwdFeedback.text}</p>
                {pwdFeedback.showConsoleLink && (
                  <a
                    href={FIREBASE_CONSOLE_AUTH_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                  >
                    Apri Firebase Console → Attiva Email/Password
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={linkingPwd}
              className="rounded-lg bg-[#0F2942] dark:bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 disabled:opacity-50"
            >
              {linkingPwd ? 'Collegamento...' : 'Imposta Password Account'}
            </button>
          </form>
        )}
      </section>

      {/* 2. Credenziali Agenzia delle Entrate (Fisconline / Entratel) Encrypted Cloud Vault */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Credenziali Agenzia delle Entrate (Fisconline / Entratel)
            </h2>
          </div>
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            {adeCredentials
              ? `Salvate cifrate AES-256 · Utente ${adeHint || 'configurato'}`
              : 'Cifratura locale AES-GCM 256-bit prima del salvataggio su Firebase'}
          </span>
        </div>

        <form onSubmit={handleSaveVault} className="space-y-4">
          <div className="flex items-center gap-2">
            {(['fisconline', 'entratel'] as const).map((method) => (
              <button
                key={method}
                type="button"
                onClick={() => setAdeForm((prev) => ({ ...prev, authMethod: method }))}
                className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                  adeForm.authMethod === method
                    ? 'border-[#0F2942] dark:border-sky-500 bg-[#0F2942] dark:bg-sky-600 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                }`}
              >
                {method === 'fisconline' ? 'Fisconline' : 'Entratel (Intermediario)'}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setShowAdeSecrets((v) => !v)}
              className="ml-auto flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              {showAdeSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showAdeSecrets ? 'Nascondi' : 'Mostra dati'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Codice Utente / Codice Fiscale
              </label>
              <input
                type="text"
                value={adeForm.codiceUtente}
                onChange={(e) => setAdeForm((prev) => ({ ...prev, codiceUtente: e.target.value }))}
                placeholder="RSSMRA70A41F205X"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Password Portale AdE
              </label>
              <input
                type={showAdeSecrets ? 'text' : 'password'}
                value={adeForm.password}
                onChange={(e) => setAdeForm((prev) => ({ ...prev, password: e.target.value }))}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                PIN Fisconline / Codice PIN Entratel
              </label>
              <input
                type={showAdeSecrets ? 'text' : 'password'}
                value={adeForm.pin}
                onChange={(e) => setAdeForm((prev) => ({ ...prev, pin: e.target.value }))}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                C.F. / P.IVA Delegante (opzionale)
              </label>
              <input
                type="text"
                value={adeForm.codiceFiscaleDelegante}
                onChange={(e) =>
                  setAdeForm((prev) => ({ ...prev, codiceFiscaleDelegante: e.target.value }))
                }
                placeholder="Se operi come intermediario delegato"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {vaultMessage && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
                vaultMessage.tone === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
              }`}
            >
              {vaultMessage.tone === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{vaultMessage.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="submit"
              disabled={savingVault}
              className="flex items-center gap-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingVault ? 'Cifratura e salvataggio...' : 'Salva Credenziali nel Cloud Firebase'}
            </button>

            {adeCredentials && (
              <button
                type="button"
                disabled={savingVault}
                onClick={handleClearVault}
                className="flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Elimina dal Cloud
              </button>
            )}
          </div>
        </form>
      </section>

      {/* 3. Controllo Remote Desktop (Mouse + Tab) & Salvataggio */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <Keyboard className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Controllo Remote Desktop (e-Bridge) & Salvataggio
          </h2>
        </div>

        <div className="space-y-2.5">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Metodo di navigazione e modifica campi dentro Remote Desktop
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                [
                  'hybrid_tab',
                  'Ibrido Mouse + Tab (Consigliato)',
                  'Usa il mouse solo dove serve e poi Tab / Ctrl+A / Ctrl+V velocissimi.',
                ],
                [
                  'keyboard_tab',
                  'Solo Tastiera (Tab + Scorciatoie)',
                  'Zero movimenti mouse, perfetto se il Remote Desktop ha ritardo.',
                ],
                [
                  'mouse_vision',
                  'Visione Mouse AI',
                  'Clicca ogni singolo campo leggendone le coordinate visive.',
                ],
              ] as [ControlMode, string, string][]
            ).map(([key, title, desc]) => (
              <button
                key={key}
                type="button"
                onClick={() => onUpdateSettings({ controlMode: key })}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  settings.controlMode === key
                    ? 'border-sky-600 dark:border-sky-400 bg-sky-50/70 dark:bg-sky-950/40'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-white">{title}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {desc}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Velocità digitazione su Remote Desktop
            </div>
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(
                [
                  ['safe', 'Sicura (RDP lento)'],
                  ['normal', 'Normale'],
                  ['fast', 'Veloce'],
                ] as [RdpSpeed, string][]
              ).map(([spd, label]) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => onUpdateSettings({ rdpSpeed: spd })}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    settings.rdpSpeed === spd
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Chiedi conferma prima di salvare (oppure Pieno controllo)
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {settings.requireSaveConfirm
                  ? 'Attivo (Sicuro): corregge tutto, posiziona il mouse su Salva senza premere e aspetta il tuo OK.'
                  : 'Pieno controllo attivo: salva in autonomia in e-Bridge e passa subito alla fattura successiva senza restrizioni (ESC ferma sempre tutto).'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.requireSaveConfirm}
              onClick={() =>
                onUpdateSettings({ requireSaveConfirm: !settings.requireSaveConfirm })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                settings.requireSaveConfirm ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  settings.requireSaveConfirm ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* 4. Voce AI, Push-to-Talk & Bordo Blu */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <Mic className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Voce AI Live, Push-to-Talk & Bordo Blu Schermo
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Risposte vocali brevi AI
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Parla in italiano naturale mentre lavora senza bloccarsi.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.voiceEnabled}
              onClick={() => onUpdateSettings({ voiceEnabled: !settings.voiceEnabled })}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                settings.voiceEnabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  settings.voiceEnabled ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Bordo Blu luminoso a tutto schermo
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Illumina il perimetro dello schermo quando l’AI è attiva.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.blueBorderEnabled}
              onClick={() => onUpdateSettings({ blueBorderEnabled: !settings.blueBorderEnabled })}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                settings.blueBorderEnabled ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  settings.blueBorderEnabled ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Tasto Microfono Push-to-Talk (ascolta SOLO quando premuto)
            </label>
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(['Ctrl+Space', 'Alt+V', 'F9'] as PttShortcut[]).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => onUpdateSettings({ pttShortcut: sc })}
                  className={`rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                    settings.pttShortcut === sc
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Voce dell’Assistente AI
            </label>
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(['Kore', 'Aoede', 'Zephyr', 'Puck'] as VoiceName[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onUpdateSettings({ voiceName: v })}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    settings.voiceName === v
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 5. Aspetto & Layout */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <ShieldCheck className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Tema e Layout Predefinito
          </h2>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">Tema Colore</div>
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'light' })}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                Chiaro
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'dark' })}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                  settings.theme === 'dark'
                    ? 'bg-slate-950 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                Scuro
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Layout Schermata AI Live
            </div>
            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(
                [
                  ['studio', 'Studio'],
                  ['sidebar_compact', 'Compatto'],
                  ['doc_verify', 'Affiancato'],
                ] as [WorkspaceLayoutMode, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onUpdateSettings({ layoutMode: m })}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    settings.layoutMode === m
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 6. Versione App, Server AI & Aggiornamenti Automatici */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Versione App & Aggiornamenti Automatici
            </h2>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
              v{installedVersion}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500 dark:text-slate-400">
              {isStandaloneExe ? 'App Desktop Windows Standalone' : `Web · ${APP_RELEASE_DATE}`}
            </span>
          </div>
        </div>

        {isStandaloneExe && !supportsFullOta && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-950 dark:text-amber-100">
            <div className="space-y-0.5 max-w-2xl">
              <div className="font-semibold">
                Nuovo contenitore Windows disponibile (rimuove barra nera e icona Python)
              </div>
              <p className="text-[11px] opacity-90">
                Stai usando il vecchio eseguibile: riesegui una sola volta l’installer da <strong>App Windows (.exe)</strong> per ottenere la finestra moderna senza barra nera, l’icona ufficiale sulla barra applicazioni e l’auto-aggiornamento completo anche del motore Windows.
              </p>
            </div>
            {onOpenWindowsExe && (
              <button
                type="button"
                onClick={onOpenWindowsExe}
                className="rounded-lg bg-amber-700 hover:bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
              >
                Scarica nuovo .exe →
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4">
          <div className="space-y-0.5 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              Controlla nuove versioni rilasciate
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Nell’App Windows (.exe) l’aggiornamento si scarica e si installa con 1 clic senza dover rimandare lo ZIP o reinstallare l’eseguibile.
            </p>
          </div>
          <button
            type="button"
            disabled={checkingUpdate || applyingUpdate}
            onClick={handleCheckUpdates}
            className="flex items-center gap-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 hover:bg-[#173a5e] dark:hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            {checkingUpdate ? 'Verifica in corso...' : 'Verifica aggiornamenti'}
          </button>
        </div>

        {updateResult && (
          <div
            className={`rounded-lg border p-4 text-xs space-y-2.5 ${
              !updateResult.ok
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                : updateResult.hasUpdate
                ? 'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-950 dark:text-sky-100'
                : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            {!updateResult.ok ? (
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{updateResult.error}</span>
              </div>
            ) : updateResult.hasUpdate ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold">
                    Nuova versione disponibile: v{updateResult.latestVersion}
                    {updateResult.sourceLabel ? ` (${updateResult.sourceLabel})` : ''}
                  </div>
                  {updateResult.releasedAt && (
                    <span className="font-mono text-[11px] opacity-80">
                      {updateResult.releasedAt}
                    </span>
                  )}
                </div>
                {updateResult.notes && (
                  <p className="text-[11px] leading-relaxed opacity-90 whitespace-pre-line">
                    {updateResult.notes}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {isStandaloneExe && updateResult.bundleUrl ? (
                    <button
                      type="button"
                      disabled={applyingUpdate}
                      onClick={handleApplyUpdate}
                      className="flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {applyingUpdate
                        ? 'Download e installazione...'
                        : `Scarica e Aggiorna Ora a v${updateResult.latestVersion}`}
                    </button>
                  ) : updateResult.bundleUrl ? (
                    <a
                      href={updateResult.bundleUrl}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Scarica pacchetto v{updateResult.latestVersion} (.zip)
                    </a>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Sei già all’ultima versione disponibile (v{updateResult.latestVersion || installedVersion}).
                  </span>
                </div>
                {isStandaloneExe && updateResult.bundleUrl && (
                  <button
                    type="button"
                    disabled={applyingUpdate}
                    onClick={handleApplyUpdate}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 hover:bg-emerald-100/60 dark:hover:bg-emerald-900/40 px-3 py-1.5 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200 disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" />
                    {applyingUpdate
                      ? 'Reinstallazione in corso...'
                      : `Forza reinstallazione v${updateResult.latestVersion || installedVersion}`}
                  </button>
                )}
              </div>
            )}

            {applyFeedback && (
              <div
                className={`pt-1 font-medium ${
                  applyFeedback.tone === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-red-700 dark:text-red-300'
                }`}
              >
                {applyFeedback.text}
              </div>
            )}
          </div>
        )}

        {/* Public Server AI & Update Channel URLs */}
        <form onSubmit={handleSaveRemoteUrls} className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                URL Server AI Pubblico (per Voice Live & Confronto AI)
              </label>
              <input
                type="url"
                value={apiServerUrl}
                onChange={(e) => {
                  const nextApi = e.target.value;
                  setApiServerUrl(nextApi);
                  const cleanNext = nextApi.trim().replace(/\/+$/, '');
                  if (!updateManifestUrl.trim() || /\/api\/releases\/latest(\?.*)?$/i.test(updateManifestUrl.trim())) {
                    setUpdateManifestUrl(cleanNext ? `${cleanNext}/api/releases/latest` : '');
                  }
                }}
                placeholder="https://la-tua-app-pubblicata.run.app"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Canale Aggiornamenti (Server /api/releases/latest o GitHub Releases)
              </label>
              <input
                type="url"
                value={updateManifestUrl}
                onChange={(e) => setUpdateManifestUrl(e.target.value)}
                placeholder="https://api.github.com/repos/utente/repo/releases/latest"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Supporta automaticamente sia il tuo server pubblicato (<span className="font-mono">/api/releases/latest</span>) sia una release pubblica su GitHub (<span className="font-mono">https://api.github.com/repos/UTENTE/REPO/releases/latest</span> con allegato il file ZIP di aggiornamento).
          </p>

          {urlsFeedback && (
            <p
              className={`text-xs font-medium ${
                urlsFeedback.tone === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-800 dark:text-amber-300'
              }`}
            >
              {urlsFeedback.text}
            </p>
          )}

          <button
            type="submit"
            disabled={savingUrls}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {savingUrls ? 'Salvataggio...' : 'Salva Indirizzi Server e Aggiornamenti'}
          </button>
        </form>
      </section>
    </div>
  );
};
