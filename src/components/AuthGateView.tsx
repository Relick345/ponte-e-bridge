import React, { useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getRedirectResult,
  GoogleAuthProvider,
  linkWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Minus,
  Moon,
  ShieldCheck,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { auth, FIREBASE_CONSOLE_AUTH_URL, googleProvider } from '../firebase';
import { controlDesktopWindow, isRunningInsideStandaloneExe } from '../services/apiConfig';
import { ThemeMode } from '../types/invoice';

interface AuthGateViewProps {
  theme: ThemeMode;
  isFramelessDesktop?: boolean;
  onToggleTheme: () => void;
  /** When user signed in via Google and hasn't yet linked a password (optional enforcement) */
  pendingPasswordLinkUser?: User | null;
  onSkipPasswordLink?: () => void;
  onPasswordLinked?: () => void;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  theme,
  isFramelessDesktop = false,
  onToggleTheme,
  pendingPasswordLinkUser,
  onSkipPasswordLink,
  onPasswordLinked,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsConsoleEnable, setNeedsConsoleEnable] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [waitingExternalGoogle, setWaitingExternalGoogle] = useState(false);
  const authPollTimerRef = useRef<number | null>(null);

  const stopAuthPolling = () => {
    if (authPollTimerRef.current !== null) {
      window.clearInterval(authPollTimerRef.current);
      authPollTimerRef.current = null;
    }
    setWaitingExternalGoogle(false);
  };

  useEffect(() => {
    // Handle any pending Firebase redirect result cleanly on mount
    getRedirectResult(auth).catch(() => {});
    return () => {
      if (authPollTimerRef.current !== null) {
        window.clearInterval(authPollTimerRef.current);
      }
    };
  }, []);

  const handleGoogleLogin = async () => {
    setError(null);
    setInfoMsg(null);
    setNeedsConsoleEnable(false);
    stopAuthPolling();

    // Inside Windows .exe (Edge WebView2), window.open breaks popup window.opener:
    // use the official Desktop OAuth loopback handoff in the user's real browser!
    const isDesktopWebView =
      isRunningInsideStandaloneExe() &&
      (typeof (window as unknown as { pywebview?: unknown }).pywebview !== 'undefined' ||
        isFramelessDesktop);

    if (isDesktopWebView) {
      setLoading(true);
      try {
        const startResp = await fetch('/desktop/auth-start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });

        if (startResp.status === 404) {
          // Older v2.4.0 .exe updated via OTA: fall back to redirect flow
          await signInWithRedirect(auth, googleProvider);
          return;
        }

        const startData = (await startResp.json().catch(() => ({}))) as {
          ok?: boolean;
          state?: string;
          error?: string;
        };

        if (!startResp.ok || !startData.ok || !startData.state) {
          throw new Error(startData.error || 'Impossibile avviare l’accesso Google dal browser.');
        }

        const state = startData.state;
        setWaitingExternalGoogle(true);
        setInfoMsg(
          'Si è aperta una scheda nel tuo browser: premi "Conferma Accesso con Google" lì e tornerai automaticamente collegato in questa app.'
        );

        const startedAt = Date.now();
        authPollTimerRef.current = window.setInterval(async () => {
          if (Date.now() - startedAt > 240000) {
            stopAuthPolling();
            setLoading(false);
            setError('Tempo scaduto per l’accesso Google. Riprova.');
            return;
          }
          try {
            const pollResp = await fetch(
              `/desktop/auth-poll?state=${encodeURIComponent(state)}`,
              { cache: 'no-store' }
            );
            if (!pollResp.ok) return;
            const poll = (await pollResp.json()) as {
              status?: string;
              idToken?: string;
              accessToken?: string;
              error?: string;
            };

            if (poll.status === 'done' && (poll.idToken || poll.accessToken)) {
              stopAuthPolling();
              const cred = GoogleAuthProvider.credential(
                poll.idToken || null,
                poll.accessToken || null
              );
              await signInWithCredential(auth, cred);
              setLoading(false);
            } else if (poll.status === 'error') {
              stopAuthPolling();
              setLoading(false);
              setInfoMsg(null);
              setError(poll.error || 'Accesso con Google annullato.');
            } else if (poll.status === 'expired') {
              stopAuthPolling();
              setLoading(false);
              setInfoMsg(null);
              setError('Sessione di accesso scaduta. Riprova.');
            }
          } catch {
            // keep polling on transient error
          }
        }, 700);
        return;
      } catch (err: unknown) {
        stopAuthPolling();
        setLoading(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Accesso con Google non riuscito. Riprova tra un secondo.'
        );
        return;
      }
    }

    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Finestra di accesso Google chiusa prima di completare.');
      } else {
        setError('Accesso con Google non riuscito. Riprova tra un secondo.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setNeedsConsoleEnable(false);

    if (!email.trim() || password.length < 6) {
      setError('Inserisci una email valida e una password di almeno 6 caratteri.');
      return;
    }

    if (mode === 'register' && password !== confirmPassword) {
      setError('Le due password non coincidono.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 80) });
        }
        try {
          await sendEmailVerification(cred.user);
          setInfoMsg(
            'Account creato! Ti abbiamo inviato un’email di verifica (controlla anche Spam / Posta indesiderata). Puoi già usare subito l’app.'
          );
        } catch (verifErr: unknown) {
          const vCode = (verifErr as { code?: string })?.code || '';
          setInfoMsg(
            vCode === 'auth/too-many-requests'
              ? 'Account creato! Troppe richieste di email ravvicinate: potrai reinviare la verifica tra qualche minuto da Impostazioni.'
              : 'Account creato! Puoi già usare subito l’app e reinviare la verifica email da Impostazioni.'
          );
        }
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setNeedsConsoleEnable(true);
        setError(
          'Il metodo Email e Password non è ancora attivato nella console Firebase. Puoi entrare subito con Google oppure abilitare Email/Password in 10 secondi.'
        );
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setError('Email o password non corretti. Se hai dimenticato la password premi "Password dimenticata?" qui sopra, oppure entra con Google.');
      } else if (code === 'auth/email-already-in-use') {
        setError('Questa email è già registrata. Passa ad "Accedi" oppure premi "Password dimenticata?".');
      } else {
        setError('Impossibile completare l’accesso. Controlla i dati e riprova.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMsg(null);
    setNeedsConsoleEnable(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Scrivi prima la tua email nel campo sopra, poi premi "Password dimenticata?".');
      return;
    }

    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setInfoMsg(
        `Email di reset password inviata a ${trimmedEmail}! Controlla la posta (anche la cartella Spam / Posta indesiderata) e segui il link per scegliere la nuova password.`
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/user-not-found') {
        setError('Nessun account trovato con questa email. Controlla l’indirizzo o registrati.');
      } else if (code === 'auth/invalid-email') {
        setError('Indirizzo email non valido.');
      } else if (code === 'auth/too-many-requests') {
        setError('Troppe richieste inviate. Attendi qualche minuto prima di riprovare.');
      } else {
        setError(`Impossibile inviare l’email di reset (${code || 'errore temporaneo'}). Riprova tra poco.`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLinkPasswordToGoogle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPasswordLinkUser || !pendingPasswordLinkUser.email) return;
    setError(null);
    setNeedsConsoleEnable(false);

    if (password.length < 6) {
      setError('Scegli una password di almeno 6 caratteri.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Le due password non coincidono.');
      return;
    }

    setLoading(true);
    try {
      const credential = EmailAuthProvider.credential(pendingPasswordLinkUser.email, password);
      await linkWithCredential(pendingPasswordLinkUser, credential);
      onPasswordLinked?.();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setNeedsConsoleEnable(true);
        setError(
          'Per collegare una password all’account Google, abilita prima il provider "Email/Password" in Firebase Console (link qui sotto), oppure continua subito nell’app.'
        );
      } else if (code === 'auth/provider-already-linked') {
        onPasswordLinked?.();
      } else if (code === 'auth/requires-recent-login') {
        setError('Sessione non recente: disconnettiti e rientra con Google per impostare la password.');
      } else {
        setError('Impossibile salvare la password adesso. Puoi impostarla in qualsiasi momento da Impostazioni.');
      }
    } finally {
      setLoading(false);
    }
  };

  // Post-Google password linking step
  if (pendingPasswordLinkUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-10">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-sky-700 dark:text-sky-400">
                Ultimo passaggio · Account Google collegato
              </div>
              <h1 className="mt-1 text-xl font-semibold text-slate-900 dark:text-slate-100">
                Imposta una password personale
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Così potrai accedere a <strong className="text-slate-900 dark:text-slate-100">{pendingPasswordLinkUser.email}</strong> sia con Google che inserendo solo email e password. Resterai comunque sempre loggata.
              </p>
            </div>
            <KeyRound className="h-6 w-6 text-[#0F2942] dark:text-sky-400 shrink-0" />
          </div>

          <form onSubmit={handleLinkPasswordToGoogle} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nuova Password (min. 6 caratteri)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Scegli una password sicura"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Conferma Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ripeti la password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
                {needsConsoleEnable && (
                  <a
                    href={FIREBASE_CONSOLE_AUTH_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400 hover:underline"
                  >
                    Apri Firebase Console → Attiva Email/Password
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={onSkipPasswordLink}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Imposta più tardi
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
              >
                {loading ? 'Salvataggio...' : 'Salva Password ed Entra'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Minimal Top Bar (also acts as frameless titlebar on Windows .exe) */}
      <header
        onDoubleClick={() => {
          if (isFramelessDesktop) controlDesktopWindow('toggle_maximize');
        }}
        className={`shrink-0 flex items-center justify-between px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 select-none ${
          isFramelessDesktop ? 'pywebview-drag-region pr-3' : ''
        }`}
      >
        <div className="flex items-center gap-2.5 text-base font-bold tracking-tight text-[#0F2942] dark:text-white whitespace-nowrap">
          <img
            src="./app-icon.png"
            alt="Logo Ponte e-Bridge"
            referrerPolicy="no-referrer"
            className="h-7 w-7 rounded-md shrink-0 shadow-xs"
          />
          <span>Ponte e-Bridge</span>
        </div>
        <div className="flex items-center gap-2 no-drag">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-slate-600" />}
            {theme === 'dark' ? 'Tema Chiaro' : 'Tema Scuro'}
          </button>

          {isFramelessDesktop && (
            <div className="flex items-center gap-0.5 ml-1 pl-2 border-l border-slate-200 dark:border-slate-800">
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
                aria-label="Chiudi Ponte e-Bridge"
                onClick={() => controlDesktopWindow('close')}
                className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-red-500 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center px-4 py-10">
        <div className="grid w-full max-w-4xl grid-cols-1 gap-8 lg:grid-cols-12 items-center">
          {/* Left value proposition */}
          <div className="lg:col-span-6 space-y-5">
            <div className="text-xs font-medium text-sky-700 dark:text-sky-400">
              Assistente AI Live · Buffetti e-Bridge & Agenzia delle Entrate
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
              Controlla e corregge le fatture su Remote Desktop in tempo reale.
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Accedi una sola volta con il tuo account personale: tutte le impostazioni, le credenziali cifrate Fisconline/Entratel, il metodo di salvataggio e lo storico restano salvati e sincronizzati. Nessuna chiave API richiesta.
            </p>

            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">Accesso sempre attivo:</strong> rimani collegata automaticamente senza rifare il login ogni giorno.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">AI Live vocale con Push-to-Talk:</strong> guarda lo schermo in diretta e risponde solo quando premi il tasto microfono.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">Account separati e cifrati:</strong> ogni operatore ha il proprio archivio privato su Firebase.
                </span>
              </div>
            </div>
          </div>

          {/* Right Auth Card */}
          <div className="lg:col-span-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 space-y-5">
              {/* Mode Switch */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors ${
                    mode === 'login'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Accedi al tuo Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors ${
                    mode === 'register'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Crea Nuovo Account
                </button>
              </div>

              {/* Google 1-click button */}
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleLogin}
                className="w-full flex items-center justify-center gap-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {waitingExternalGoogle ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
                    In attesa conferma nel browser...
                  </>
                ) : (
                  <>
                    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                      />
                      <path
                        fill="#34A853"
                        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                    {mode === 'login' ? 'Continua con Google (Consigliato)' : 'Registrati subito con Google'}
                  </>
                )}
              </button>

              {waitingExternalGoogle && (
                <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 p-3 text-xs text-sky-900 dark:text-sky-200 flex items-center justify-between gap-3">
                  <span>Completa l’accesso nella scheda del browser appena aperta.</span>
                  <button
                    type="button"
                    onClick={() => {
                      stopAuthPolling();
                      setLoading(false);
                      setInfoMsg(null);
                    }}
                    className="font-semibold underline shrink-0"
                  >
                    Annulla
                  </button>
                </div>
              )}

              <div className="relative flex items-center justify-center">
                <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                <span className="bg-white dark:bg-slate-900 px-3 text-[11px] text-slate-400 whitespace-nowrap">
                  oppure con Email e Password
                </span>
                <div className="w-full border-t border-slate-200 dark:border-slate-800" />
              </div>

              <form onSubmit={handleEmailAuth} className="space-y-3.5">
                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Nome Operatore / Studio
                    </label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="es. Maria Rossi — Studio Commerciale"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nome@studiocommerciale.it"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={handlePasswordReset}
                        className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline disabled:opacity-50"
                      >
                        Password dimenticata?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                </div>

                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Conferma Password
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Ripeti password"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {error && (
                  <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-800 dark:text-red-300 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                    {needsConsoleEnable && (
                      <a
                        href={FIREBASE_CONSOLE_AUTH_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                      >
                        Abilita Email/Password su Firebase Console
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}

                {infoMsg && (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-800 dark:text-emerald-300">
                    {infoMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#0F2942] dark:bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 disabled:opacity-50 transition-colors"
                >
                  {loading
                    ? 'Accesso in corso...'
                    : mode === 'login'
                    ? 'Accedi con Email e Password'
                    : 'Crea Account e Resta Connessa'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

/**
 * Dedicated lightweight page opened in the user's real Chrome/Edge browser
 * when clicking "Continua con Google" inside the Windows .exe (Edge WebView2).
 * Completes signInWithPopup cleanly in Chrome and hands the Google credential back
 * to the local .exe on http://localhost:47821/desktop/auth-complete.
 */
export const DesktopGoogleAuthHandoff: React.FC<{ stateToken: string }> = ({ stateToken }) => {
  const [status, setStatus] = useState<'ready' | 'working' | 'done' | 'error'>('ready');
  const [message, setMessage] = useState<string>('');

  const handleConfirm = async () => {
    setStatus('working');
    setMessage('');
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const idToken = cred?.idToken || '';
      const accessToken = cred?.accessToken || '';

      if (!idToken && !accessToken) {
        throw new Error('Google non ha restituito un token valido. Riprova.');
      }

      const resp = await fetch('/desktop/auth-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: stateToken,
          idToken,
          accessToken,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || data.ok === false) {
        throw new Error(data.error || 'Impossibile inviare il login all’app Desktop.');
      }

      setStatus('done');
      setMessage(
        `Accesso completato come ${result.user.email || 'utente Google'}! Puoi chiudere questa scheda e tornare su Ponte e-Bridge.`
      );
      window.setTimeout(() => {
        try {
          window.close();
        } catch {
          // ignore
        }
      }, 1500);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const msg =
        code === 'auth/popup-closed-by-user'
          ? 'Finestra Google chiusa prima di completare. Premi di nuovo il pulsante qui sotto.'
          : err instanceof Error
          ? err.message
          : 'Errore durante l’accesso Google.';
      setStatus('error');
      setMessage(msg);
      fetch('/desktop/auth-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: stateToken, error: msg }),
      }).catch(() => {});
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-5 text-center">
        <div className="flex items-center justify-center gap-2 text-base font-bold tracking-tight text-[#0F2942] dark:text-white">
          <img
            src="./app-icon.png"
            alt="Logo Ponte e-Bridge"
            referrerPolicy="no-referrer"
            className="h-6 w-6 rounded-md shrink-0"
          />
          <span>Ponte e-Bridge</span>
        </div>

        {status === 'done' ? (
          <div className="space-y-3">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
            <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">{message}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              L’app Windows Ponte e-Bridge sta già aprendo il tuo account...
            </p>
          </div>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Premi il pulsante qui sotto per selezionare il tuo account Google nel browser e collegarlo subito all’app desktop Windows.
            </p>

            <button
              type="button"
              disabled={status === 'working'}
              onClick={handleConfirm}
              className="w-full flex items-center justify-center gap-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 hover:bg-[#173a5e] dark:hover:bg-sky-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50 transition-colors"
            >
              {status === 'working' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Accesso con Google in corso...
                </>
              ) : (
                'Conferma Accesso con Google'
              )}
            </button>

            {status === 'error' && message && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-800 dark:text-red-300 text-left">
                {message}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
