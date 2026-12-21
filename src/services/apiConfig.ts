import { APP_VERSION, compareSemver } from '../version';

const STORAGE_KEY_SERVER_URL = 'ponte_ebridge_api_server_url_v1';
const STORAGE_KEY_UPDATE_URL = 'ponte_ebridge_update_manifest_url_v1';

export interface DesktopRuntimeConfig {
  isStandaloneExe: boolean;
  frameless: boolean;
  supportsFullOta: boolean;
  installedVersion: string;
  apiServerUrl: string;
  updateManifestUrl: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  installedVersion: string;
  latestVersion?: string;
  hasUpdate: boolean;
  releasedAt?: string;
  notes?: string;
  bundleUrl?: string;
  sourceLabel?: string;
  error?: string;
}

interface PonteDesktopBootMeta {
  standalone?: boolean;
  frameless?: boolean;
  port?: number;
  version?: string;
}

function getInjectedDesktopMeta(): PonteDesktopBootMeta | null {
  if (typeof window === 'undefined') return null;
  const meta = (window as unknown as { __PONTE_DESKTOP__?: PonteDesktopBootMeta }).__PONTE_DESKTOP__;
  return meta && typeof meta === 'object' ? meta : null;
}

export function isRunningInsideStandaloneExe(): boolean {
  if (typeof window === 'undefined') return false;
  if (getInjectedDesktopMeta()?.standalone) return true;
  const host = window.location.hostname;
  const portNum = Number(window.location.port || '0');
  return (host === 'localhost' || host === '127.0.0.1') && portNum >= 47821 && portNum <= 47830;
}

export function isInitialFramelessDesktop(): boolean {
  const meta = getInjectedDesktopMeta();
  if (meta && typeof meta.frameless === 'boolean') return meta.frameless;
  return false;
}

let cachedRuntimeConfig: DesktopRuntimeConfig | null = null;

function normalizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function getStoredApiServerUrl(): string {
  if (typeof window === 'undefined') return '';
  if (!isRunningInsideStandaloneExe()) {
    return window.location.origin;
  }
  if (cachedRuntimeConfig?.apiServerUrl) {
    return normalizeUrl(cachedRuntimeConfig.apiServerUrl);
  }
  try {
    return normalizeUrl(localStorage.getItem(STORAGE_KEY_SERVER_URL) || '');
  } catch {
    return '';
  }
}

export function getStoredUpdateManifestUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = localStorage.getItem(STORAGE_KEY_UPDATE_URL);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore
  }
  if (cachedRuntimeConfig?.updateManifestUrl) {
    return cachedRuntimeConfig.updateManifestUrl;
  }
  const base = getStoredApiServerUrl();
  return base ? `${base}/api/releases/latest` : '/api/releases/latest';
}

export async function loadDesktopRuntimeConfig(): Promise<DesktopRuntimeConfig> {
  const standalone = isRunningInsideStandaloneExe();
  if (!standalone) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const cfg: DesktopRuntimeConfig = {
      isStandaloneExe: false,
      frameless: false,
      supportsFullOta: false,
      installedVersion: APP_VERSION,
      apiServerUrl: origin,
      updateManifestUrl: getStoredUpdateManifestUrl() || `${origin}/api/releases/latest`,
    };
    cachedRuntimeConfig = cfg;
    return cfg;
  }

  try {
    const resp = await fetch('/desktop/config', { cache: 'no-store' });
    if (resp.ok) {
      const data = (await resp.json()) as {
        installedVersion?: string;
        apiServerUrl?: string;
        updateManifestUrl?: string;
        frameless?: boolean;
        supportsFullOta?: boolean;
      };
      const apiServerUrl = normalizeUrl(data.apiServerUrl || getStoredApiServerUrl() || '');
      const updateManifestUrl =
        (data.updateManifestUrl || '').trim() ||
        (apiServerUrl ? `${apiServerUrl}/api/releases/latest` : '');

      const cfg: DesktopRuntimeConfig = {
        isStandaloneExe: true,
        frameless: Boolean(data.frameless),
        supportsFullOta: Boolean(data.supportsFullOta),
        installedVersion: data.installedVersion || APP_VERSION,
        apiServerUrl,
        updateManifestUrl,
      };
      cachedRuntimeConfig = cfg;
      try {
        if (apiServerUrl) localStorage.setItem(STORAGE_KEY_SERVER_URL, apiServerUrl);
        if (updateManifestUrl) localStorage.setItem(STORAGE_KEY_UPDATE_URL, updateManifestUrl);
      } catch {
        // ignore
      }
      return cfg;
    }
  } catch {
    // ignore
  }

  const fallback: DesktopRuntimeConfig = {
    isStandaloneExe: true,
    frameless: false,
    supportsFullOta: false,
    installedVersion: APP_VERSION,
    apiServerUrl: getStoredApiServerUrl(),
    updateManifestUrl: getStoredUpdateManifestUrl(),
  };
  cachedRuntimeConfig = fallback;
  return fallback;
}

export async function controlDesktopWindow(
  action: 'minimize' | 'toggle_maximize' | 'close'
): Promise<boolean> {
  if (!isRunningInsideStandaloneExe()) return false;
  try {
    const resp = await fetch('/desktop/window', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    if (resp.ok) return true;
  } catch {
    // fallback below
  }
  try {
    const bridge = (
      window as unknown as {
        pywebview?: { api?: { control_window?: (a: string) => Promise<{ ok?: boolean }> } };
      }
    ).pywebview?.api;
    if (bridge?.control_window) {
      const res = await bridge.control_window(action);
      return Boolean(res?.ok);
    }
  } catch {
    // ignore
  }
  return false;
}

export type DesktopResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export async function startDesktopWindowResize(edge: DesktopResizeEdge): Promise<boolean> {
  if (!isRunningInsideStandaloneExe()) return false;
  try {
    const resp = await fetch('/desktop/window', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start_resize', edge }),
    });
    if (resp.ok) return true;
  } catch {
    // fallback below
  }
  try {
    const bridge = (
      window as unknown as {
        pywebview?: { api?: { start_resize?: (e: string) => Promise<{ ok?: boolean }> } };
      }
    ).pywebview?.api;
    if (bridge?.start_resize) {
      const res = await bridge.start_resize(edge);
      return Boolean(res?.ok);
    }
  } catch {
    // ignore
  }
  return false;
}

export async function saveDesktopRemoteUrls(patch: {
  apiServerUrl?: string;
  updateManifestUrl?: string;
}): Promise<boolean> {
  const cleanApi = patch.apiServerUrl !== undefined ? normalizeUrl(patch.apiServerUrl) : undefined;
  const cleanUpdate =
    patch.updateManifestUrl !== undefined ? patch.updateManifestUrl.trim() : undefined;

  try {
    if (cleanApi !== undefined) localStorage.setItem(STORAGE_KEY_SERVER_URL, cleanApi);
    if (cleanUpdate !== undefined) localStorage.setItem(STORAGE_KEY_UPDATE_URL, cleanUpdate);
  } catch {
    // ignore
  }

  if (cachedRuntimeConfig) {
    cachedRuntimeConfig = {
      ...cachedRuntimeConfig,
      ...(cleanApi !== undefined ? { apiServerUrl: cleanApi } : {}),
      ...(cleanUpdate !== undefined ? { updateManifestUrl: cleanUpdate } : {}),
    };
  }

  if (isRunningInsideStandaloneExe()) {
    try {
      const resp = await fetch('/desktop/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(cleanApi !== undefined ? { apiServerUrl: cleanApi } : {}),
          ...(cleanUpdate !== undefined ? { updateManifestUrl: cleanUpdate } : {}),
        }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }
  return true;
}

export function resolveApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (!isRunningInsideStandaloneExe()) {
    return cleanPath;
  }
  const base = getStoredApiServerUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export function resolveLiveWebSocketUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/live';
  if (!isRunningInsideStandaloneExe()) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/live`;
  }
  const base = getStoredApiServerUrl();
  if (base.startsWith('https://')) {
    return `wss://${base.slice('https://'.length)}/live`;
  }
  if (base.startsWith('http://')) {
    return `ws://${base.slice('http://'.length)}/live`;
  }
  return 'ws://localhost:3000/live';
}

export function isPrivateDevServerUrl(url: string): boolean {
  const lower = (url || '').toLowerCase();
  return lower.includes('ais-dev-') || lower.includes('ais-pre-');
}

export function formatAiNetworkError(err: unknown, fallback: string): string {
  const rawMsg = err instanceof Error ? err.message : '';
  const isNetworkFail =
    !rawMsg ||
    /failed to fetch|networkerror|load failed|connessione live interrotta/i.test(rawMsg);

  if (isRunningInsideStandaloneExe() && isNetworkFail) {
    const base = getStoredApiServerUrl();
    if (!base) {
      return 'Nessun Server AI pubblico configurato nell’App Windows. Vai in Impostazioni → URL Server AI Pubblico e incolla l’indirizzo ottenuto dopo aver cliccato Pubblica.';
    }
    if (isPrivateDevServerUrl(base)) {
      return 'L’App Desktop sta puntando all’anteprima privata di sviluppo (ais-dev-...), che Google blocca fuori dal browser. Pubblica l’app (pulsante Pubblica) e incolla l’URL pubblico in Impostazioni → URL Server AI Pubblico (oppure usa l’app nel browser con il .exe aperto in sottofondo per il controllo PC!).';
    }
    return `Server AI non raggiungibile (${base}). Controlla la connessione Internet oppure verifica l’URL in Impostazioni.`;
  }

  return rawMsg || fallback;
}

export async function testAiServerConnection(
  serverUrl: string
): Promise<{ ok: boolean; liveReady?: boolean; version?: string; error?: string }> {
  const clean = normalizeUrl(serverUrl);
  if (!clean || !/^https?:\/\//i.test(clean)) {
    return { ok: false, error: 'Inserisci un URL valido (es. https://tua-app.run.app).' };
  }
  const healthUrl = `${clean}/api/health`;
  try {
    const target = isRunningInsideStandaloneExe()
      ? `/desktop/check-update?url=${encodeURIComponent(healthUrl)}`
      : healthUrl;
    const resp = await fetch(target, { cache: 'no-store' });
    if (!resp.ok) {
      return { ok: false, error: `Server non raggiungibile (HTTP ${resp.status}).` };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      liveReady?: boolean;
      version?: string;
      error?: string;
    };
    if (data.ok === false) {
      return { ok: false, error: data.error || 'Il server richiede login privato.' };
    }
    return {
      ok: true,
      liveReady: Boolean(data.liveReady),
      version: data.version,
    };
  } catch {
    return {
      ok: false,
      error: isPrivateDevServerUrl(clean)
        ? 'Questo è un URL privato di anteprima (ais-dev-...): pubblica l’app per avere un URL pubblico funzionante.'
        : 'Impossibile contattare il server AI. Verifica che l’URL pubblicato sia corretto.',
    };
  }
}

/**
 * Checks for updates against either our own /api/releases/latest manifest
 * OR a public GitHub Releases API URL (https://api.github.com/repos/USER/REPO/releases/latest).
 */
export async function checkForAppUpdates(
  installedVersion: string,
  manifestUrlOverride?: string
): Promise<UpdateCheckResult> {
  let targetUrl = (manifestUrlOverride || getStoredUpdateManifestUrl() || '').trim();
  if (!targetUrl) {
    return {
      ok: false,
      installedVersion,
      hasUpdate: false,
      error: 'Inserisci un URL di aggiornamento (es. il tuo server pubblicato oppure GitHub Releases).',
    };
  }

  // If the user pasted only the published server root (e.g. https://ponte-ebridge-xxx.run.app),
  // automatically append /api/releases/latest so it doesn't hit index.html.
  if (/^https?:\/\/[^/]+\/?$/i.test(targetUrl) && !targetUrl.toLowerCase().includes('api.github.com')) {
    targetUrl = `${targetUrl.replace(/\/+$/, '')}/api/releases/latest`;
  }

  // Add cache-buster for our own manifest endpoint so proxies/WebView2 never return an older version.
  const requestUrl =
    targetUrl.includes('/api/releases/latest') && !targetUrl.includes('_t=')
      ? `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}_t=${Date.now()}`
      : targetUrl;

  try {
    // When running inside the Windows .exe, proxy via /desktop/check-update to avoid CORS blocks on custom hosts
    const fetchUrl = isRunningInsideStandaloneExe()
      ? `/desktop/check-update?url=${encodeURIComponent(requestUrl)}`
      : requestUrl;

    const resp = await fetch(fetchUrl, { cache: 'no-store' });
    if (!resp.ok) {
      return {
        ok: false,
        installedVersion,
        hasUpdate: false,
        error: `Server aggiornamenti non raggiungibile (HTTP ${resp.status}). Se usi l’app pubblicata, verifica che l’URL pubblico sia attivo.`,
      };
    }

    const raw = (await resp.json()) as Record<string, unknown>;
    if (raw.ok === false && typeof raw.error === 'string') {
      return {
        ok: false,
        installedVersion,
        hasUpdate: false,
        error: raw.error,
      };
    }

    // Support GitHub Releases API format automatically!
    if (typeof raw.tag_name === 'string') {
      const latestVersion = raw.tag_name.replace(/^v/i, '');
      const assets = Array.isArray(raw.assets)
        ? (raw.assets as Array<{ name?: string; browser_download_url?: string }>)
        : [];
      const zipAsset =
        assets.find((a) => (a.name || '').toLowerCase().includes('bundle') && (a.name || '').endsWith('.zip')) ||
        assets.find((a) => (a.name || '').toLowerCase().endsWith('.zip'));
      return {
        ok: true,
        installedVersion,
        latestVersion,
        hasUpdate: compareSemver(latestVersion, installedVersion) > 0,
        releasedAt: typeof raw.published_at === 'string' ? raw.published_at.slice(0, 10) : undefined,
        notes: typeof raw.body === 'string' ? raw.body.slice(0, 400) : 'Nuova release disponibile su GitHub.',
        bundleUrl: zipAsset?.browser_download_url,
        sourceLabel: 'GitHub Releases',
      };
    }

    // Standard Ponte e-Bridge AI manifest (/api/releases/latest)
    const latestVersion = String(raw.version || '');
    if (!latestVersion) {
      return {
        ok: false,
        installedVersion,
        hasUpdate: false,
        error: 'Risposta del server aggiornamenti non valida (versione mancante).',
      };
    }

    return {
      ok: true,
      installedVersion,
      latestVersion,
      hasUpdate: compareSemver(latestVersion, installedVersion) > 0,
      releasedAt: typeof raw.releasedAt === 'string' ? raw.releasedAt : undefined,
      notes: typeof raw.notes === 'string' ? raw.notes : undefined,
      bundleUrl: typeof raw.bundleUrl === 'string' ? raw.bundleUrl : undefined,
      sourceLabel: 'Server Ponte e-Bridge AI',
    };
  } catch (err: unknown) {
    return {
      ok: false,
      installedVersion,
      hasUpdate: false,
      error:
        err instanceof Error
          ? `Impossibile verificare aggiornamenti: ${err.message}`
          : 'Errore di rete durante la verifica aggiornamenti.',
    };
  }
}

export async function applyStandaloneExeUpdate(
  bundleUrl: string,
  targetVersion: string
): Promise<{ ok: boolean; needsRestart?: boolean; error?: string }> {
  if (!isRunningInsideStandaloneExe()) {
    return {
      ok: false,
      error: 'L’aggiornamento automatico diretto funziona dentro l’App Desktop Windows (.exe).',
    };
  }
  try {
    const resp = await fetch('/desktop/apply-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundleUrl, targetVersion }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      needsRestart?: boolean;
      error?: string;
    };
    if (!resp.ok || data.ok === false) {
      return { ok: false, error: data.error || 'Impossibile applicare l’aggiornamento.' };
    }
    return { ok: true, needsRestart: Boolean(data.needsRestart) };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Errore durante il download dell’aggiornamento.',
    };
  }
}

export async function restartStandaloneExe(): Promise<boolean> {
  if (!isRunningInsideStandaloneExe()) return false;
  try {
    const resp = await fetch('/desktop/restart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    return resp.ok;
  } catch {
    return false;
  }
}
