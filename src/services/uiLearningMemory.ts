import { ForegroundControlBox, ForegroundWindowRect } from '../utils/agentSkills';

export type LearnedItemKind =
  | 'button'
  | 'field'
  | 'tab'
  | 'menu'
  | 'shortcut'
  | 'workflow'
  | 'skill_fix';

export type LearnedMemoryCategoryFilter = 'all' | 'skills' | 'flows' | 'ui';

export function getMemoryCategoryGroup(
  kind: LearnedItemKind
): Exclude<LearnedMemoryCategoryFilter, 'all'> {
  if (kind === 'skill_fix') return 'skills';
  if (kind === 'shortcut' || kind === 'workflow') return 'flows';
  return 'ui';
}

export interface MemoryAutoEvent {
  id: string;
  timestamp: string;
  appKey: string;
  appName: string;
  action: 'added' | 'updated' | 'deleted' | 'auto_pruned';
  label: string;
  reason: string;
}

export interface LearnedUiItem {
  id: string;
  label: string;
  kind: LearnedItemKind;
  /** Screen-normalized coordinates 0..1000 (last verified) */
  x?: number;
  y?: number;
  /** Window-relative coordinates 0..1000 so learned buttons survive window move/resize/snap! */
  relX?: number;
  relY?: number;
  note: string;
  hits: number;
  misses: number;
  /** 0..100 computed confidence score */
  confidence: number;
  source: 'auto_action' | 'ai_vision' | 'uia_scan' | 'bridge_sync' | 'skill_correction' | 'user_edited';
  updatedAt: string;
}

export interface LearnedAppProfile {
  appKey: string;
  displayName: string;
  category: 'ade' | 'ebridge' | 'browser' | 'google' | 'windows' | 'office' | 'other';
  items: LearnedUiItem[];
  updatedAt: string;
}

export interface LearnedPromptHint {
  label: string;
  kind: LearnedItemKind;
  x?: number;
  y?: number;
  projectedFromWindow?: boolean;
  confidence: number;
  hits: number;
  note?: string;
}

export interface LearningStats {
  appsCount: number;
  totalItems: number;
  totalHits: number;
  skillFixesCount: number;
  flowsCount: number;
  uiElementsCount: number;
}

export interface AiLearnedInsightInput {
  /** save = add/refine (default); fix = the stored entry was wrong, replace it; forget = delete it. */
  op?: 'save' | 'fix' | 'forget';
  label: string;
  kind?: LearnedItemKind;
  x?: number;
  y?: number;
  note?: string;
}

const STORAGE_KEY = 'ponte_ai_visual_memory_v2';
const EVENTS_STORAGE_KEY = 'ponte_ai_memory_events_v1';
const MAX_APPS = 36;
const MAX_ITEMS_PER_APP = 35;
const MAX_AUTO_EVENTS = 40;
/** Rules and menu paths (no coordinates) get their own room, so clicks never push them out. */
const MAX_FACTS_PER_APP = 20;

function isPositionItem(it: LearnedUiItem): boolean {
  return typeof it.x === 'number' && typeof it.y === 'number';
}

function rankItem(it: LearnedUiItem): number {
  return it.confidence * 10 + it.hits;
}

/** Keeps the best positions and the newest facts, each group within its own cap. */
export function trimProfileItems(items: LearnedUiItem[]): LearnedUiItem[] {
  const positions = items.filter(isPositionItem).sort((a, b) => rankItem(b) - rankItem(a)).slice(0, MAX_ITEMS_PER_APP);
  const facts = items
    .filter((it) => !isPositionItem(it))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_FACTS_PER_APP);
  return [...positions, ...facts];
}

export function sanitizeMemoryDocId(rawKey: string): string {
  const clean = rawKey
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  return clean || 'app_generica';
}

export function deriveAppContext(foreground?: {
  title?: string;
  processName?: string;
  isBrowser?: boolean;
  isExcel?: boolean;
  isDesktopExcel?: boolean;
}): {
  appKey: string;
  displayName: string;
  category: LearnedAppProfile['category'];
} {
  const proc = String(foreground?.processName || '').trim().toLowerCase();
  const title = String(foreground?.title || '').trim();
  const tLow = title.toLowerCase();

  // Agenzia delle Entrate (web portal inside any browser)
  if (/cassetto fiscale|versamenti f24|quietanz/i.test(tLow)) {
    return {
      appKey: 'web_ade_cassetto_fiscale',
      displayName: 'Agenzia delle Entrate (Cassetto Fiscale / F24)',
      category: 'ade',
    };
  }
  if (
    /agenzia.*entrat|fatture.*corrispettiv|ivaservizi|fisconline|entratel/i.test(tLow)
  ) {
    return {
      appKey: 'web_agenzia_entrate',
      displayName: 'Agenzia delle Entrate (Fatture e Corrispettivi)',
      category: 'ade',
    };
  }

  // Buffetti e-Bridge (native or inside Remote Desktop / RDP)
  if (
    /e-bridge|ebridge|buffetti|prima nota|contabilit|studio digitale|azienda digitale/i.test(tLow) ||
    /ebridge|buffetti/i.test(proc)
  ) {
    return {
      appKey: 'app_buffetti_ebridge',
      displayName: 'Buffetti e-Bridge',
      category: 'ebridge',
    };
  }

  if (proc === 'mstsc.exe' || /desktop remoto|remote desktop/i.test(tLow)) {
    return {
      appKey: 'rdp_buffetti_ebridge',
      displayName: 'Desktop Remoto (e-Bridge / Gestionale)',
      category: 'ebridge',
    };
  }

  // Specific web apps inside Chrome / Edge / Brave / Firefox
  const isBrowser =
    Boolean(foreground?.isBrowser) ||
    /chrome\.exe|msedge\.exe|brave\.exe|firefox\.exe|opera\.exe/i.test(proc);

  if (isBrowser) {
    if (/webmail.*pec|aruba.*pec|legalmail|infocert|postecert|namirial.*pec/i.test(tLow)) {
      return { appKey: 'web_pec_mail', displayName: 'Webmail PEC', category: 'other' };
    }
    if (/whatsapp/i.test(tLow)) {
      return { appKey: 'web_whatsapp', displayName: 'WhatsApp Web', category: 'other' };
    }
    if (/youtube/i.test(tLow)) {
      return { appKey: 'web_youtube', displayName: 'YouTube', category: 'google' };
    }
    if (/gmail|posta in arrivo|mail\.google/i.test(tLow)) {
      return { appKey: 'web_gmail', displayName: 'Gmail', category: 'google' };
    }
    if (/google drive|il mio drive/i.test(tLow)) {
      return { appKey: 'web_google_drive', displayName: 'Google Drive', category: 'google' };
    }
    if (/google sheets|fogli google/i.test(tLow)) {
      return { appKey: 'web_google_sheets', displayName: 'Google Fogli', category: 'google' };
    }
    if (/google docs|documenti google/i.test(tLow)) {
      return { appKey: 'web_google_docs', displayName: 'Google Documenti', category: 'google' };
    }
    if (/google calendar|calendario/i.test(tLow)) {
      return { appKey: 'web_google_calendar', displayName: 'Google Calendar', category: 'google' };
    }
    if (/google maps/i.test(tLow)) {
      return { appKey: 'web_google_maps', displayName: 'Google Maps', category: 'google' };
    }
    if (/google meet|meet\.google/i.test(tLow)) {
      return { appKey: 'web_google_meet', displayName: 'Google Meet', category: 'google' };
    }
    if (/google traduttore|google translate/i.test(tLow)) {
      return { appKey: 'web_google_translate', displayName: 'Google Traduttore', category: 'google' };
    }
    if (/excel|office\.com|onedrive/i.test(tLow)) {
      return { appKey: 'web_excel_online', displayName: 'Excel Online', category: 'office' };
    }
    if (/outlook/i.test(tLow)) {
      return { appKey: 'web_outlook', displayName: 'Outlook Web', category: 'office' };
    }
    return {
      appKey: sanitizeMemoryDocId(`browser_${proc || 'chrome'}`),
      displayName: proc.includes('edge') ? 'Microsoft Edge' : 'Google Chrome',
      category: 'browser',
    };
  }

  if (foreground?.isDesktopExcel || proc === 'excel.exe') {
    return { appKey: 'win_excel_desktop', displayName: 'Microsoft Excel', category: 'office' };
  }
  if (proc === 'winword.exe') {
    return { appKey: 'win_word', displayName: 'Microsoft Word', category: 'office' };
  }
  if (proc === 'powerpnt.exe') {
    return { appKey: 'win_powerpoint', displayName: 'Microsoft PowerPoint', category: 'office' };
  }
  if (proc === 'outlook.exe' || proc === 'olk.exe' || proc === 'thunderbird.exe') {
    return { appKey: 'win_email_client', displayName: 'Outlook / Posta', category: 'office' };
  }
  if (proc === 'whatsapp.exe' || proc === 'telegram.exe' || proc === 'ms-teams.exe' || proc === 'teams.exe') {
    return {
      appKey: sanitizeMemoryDocId(`chat_${proc.replace(/\.exe$/i, '')}`),
      displayName: proc.includes('teams') ? 'Microsoft Teams' : proc.includes('telegram') ? 'Telegram' : 'WhatsApp',
      category: 'other',
    };
  }
  if (/dike|gosign|arubasign|firmacerta|desktoptelematico|entratel/i.test(proc + tLow)) {
    return { appKey: 'win_firma_telematico', displayName: 'Firma Digitale / Desktop Telematico', category: 'ade' };
  }
  if (proc === 'vlc.exe' || proc === 'spotify.exe') {
    return {
      appKey: sanitizeMemoryDocId(`media_${proc.replace(/\.exe$/i, '')}`),
      displayName: proc === 'vlc.exe' ? 'VLC Media Player' : 'Spotify',
      category: 'other',
    };
  }
  if (proc === 'explorer.exe') {
    return { appKey: 'win_esplora_file', displayName: 'Esplora File Windows', category: 'windows' };
  }
  if (proc === 'taskmgr.exe') {
    return { appKey: 'win_gestione_attivita', displayName: 'Gestione Attività', category: 'windows' };
  }
  if (proc === 'systemsettings.exe' || /impostazioni/i.test(tLow)) {
    return { appKey: 'win_impostazioni', displayName: 'Impostazioni Windows', category: 'windows' };
  }
  if (proc === 'notepad.exe') {
    return { appKey: 'win_blocco_note', displayName: 'Blocco Note', category: 'windows' };
  }
  if (proc === 'windowsterminal.exe' || proc === 'powershell.exe' || proc === 'cmd.exe') {
    return { appKey: 'win_terminale', displayName: 'Terminale Windows', category: 'windows' };
  }
  if (proc === 'acrobat.exe' || proc === 'acrord32.exe' || /\.pdf\b/i.test(tLow)) {
    return { appKey: 'win_pdf_viewer', displayName: 'Lettore PDF', category: 'office' };
  }

  const baseName = proc
    ? proc.replace(/\.exe$/i, '')
    : title.split(/[-|—]/).pop()?.trim().slice(0, 32) || 'windows_generico';

  return {
    appKey: sanitizeMemoryDocId(`app_${baseName}`),
    displayName: baseName.charAt(0).toUpperCase() + baseName.slice(1),
    category: 'other',
  };
}

function clamp1000(n: number): number {
  return Math.max(0, Math.min(1000, Math.round(n)));
}

function computeRelCoords(
  x: number | undefined,
  y: number | undefined,
  rect?: ForegroundWindowRect
): { relX?: number; relY?: number } {
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    !rect ||
    rect.width < 80 ||
    rect.height < 80
  ) {
    return {};
  }
  const rx = ((x - rect.left) / rect.width) * 1000;
  const ry = ((y - rect.top) / rect.height) * 1000;
  if (rx < -20 || rx > 1020 || ry < -20 || ry > 1020) {
    return {};
  }
  return { relX: clamp1000(rx), relY: clamp1000(ry) };
}

function projectItemToCurrentWindow(
  item: LearnedUiItem,
  rect?: ForegroundWindowRect
): { x?: number; y?: number; projected: boolean } {
  if (
    typeof item.relX === 'number' &&
    typeof item.relY === 'number' &&
    rect &&
    rect.width >= 80 &&
    rect.height >= 80
  ) {
    return {
      x: clamp1000(rect.left + (item.relX / 1000) * rect.width),
      y: clamp1000(rect.top + (item.relY / 1000) * rect.height),
      projected: true,
    };
  }
  return { x: item.x, y: item.y, projected: false };
}

function normalizeLabelKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/\b(zoom 4x|micro-zoom|click|hover|pulsante|tasto|icona)\b/gi, '')
    .replace(/[^a-z0-9àèéìòù]+/gi, ' ')
    .trim()
    .slice(0, 72);
}

function calcConfidence(hits: number, misses: number, source: LearnedUiItem['source']): number {
  const base =
    source === 'user_edited'
      ? 92
      : source === 'uia_scan'
      ? 78
      : source === 'skill_correction'
      ? 76
      : source === 'ai_vision'
      ? 68
      : 72;
  const score = base + Math.min(26, hits * 6) - misses * 18;
  return Math.max(10, Math.min(99, Math.round(score)));
}

function isUsefulUiLabel(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.length > 90) return false;
  // Ignore transient single-invoice numbers, raw URLs, or generic step text
  if (/^(step \d+|attesa|wait|scroll|http|www\.|\d{5,})/i.test(s)) return false;
  return true;
}

class UiLearningMemoryManager {
  private profiles: Map<string, LearnedAppProfile> = new Map();
  private autoEvents: MemoryAutoEvent[] = [];
  private dirtyAppKeys: Set<string> = new Set();
  private listeners: Set<() => void> = new Set();
  private cloudSyncHandler: ((profile: LearnedAppProfile) => Promise<void>) | null = null;
  private syncTimer: number | null = null;

  constructor() {
    this.loadFromLocalStorage();
  }

  private loadFromLocalStorage() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LearnedAppProfile[];
        if (Array.isArray(parsed)) {
          for (const p of parsed) {
            if (p && p.appKey && Array.isArray(p.items)) {
              this.profiles.set(p.appKey, {
                ...p,
                items: trimProfileItems(p.items),
              });
            }
          }
        }
      }
      const rawEvents = window.localStorage.getItem(EVENTS_STORAGE_KEY);
      if (rawEvents) {
        const parsedEvents = JSON.parse(rawEvents) as MemoryAutoEvent[];
        if (Array.isArray(parsedEvents)) {
          this.autoEvents = parsedEvents.slice(0, MAX_AUTO_EVENTS);
        }
      }
    } catch {
      // ignore corrupted storage
    }
  }

  private persistLocal() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const ordered = this.getAllProfiles().slice(0, MAX_APPS);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ordered));
      window.localStorage.setItem(
        EVENTS_STORAGE_KEY,
        JSON.stringify(this.autoEvents.slice(0, MAX_AUTO_EVENTS))
      );
    } catch {
      // ignore storage quota errors
    }
  }

  private pushAutoEvent(ev: Omit<MemoryAutoEvent, 'id' | 'timestamp'>) {
    const entry: MemoryAutoEvent = {
      id: `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...ev,
    };
    this.autoEvents = [entry, ...this.autoEvents].slice(0, MAX_AUTO_EVENTS);
  }

  public getAutoEvents(): MemoryAutoEvent[] {
    return [...this.autoEvents];
  }

  public clearAutoEvents() {
    if (this.autoEvents.length === 0) return;
    this.autoEvents = [];
    this.emit();
  }

  private emit() {
    this.persistLocal();
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this.scheduleCloudFlush();
  }

  private scheduleCloudFlush() {
    if (!this.cloudSyncHandler || this.dirtyAppKeys.size === 0) return;
    if (typeof window === 'undefined') return;
    if (this.syncTimer) window.clearTimeout(this.syncTimer);
    // Debounced flush >= 2.5s to strictly respect Firestore write quotas
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      this.flushDirtyToCloud().catch(() => {});
    }, 2500);
  }

  public setCloudSyncHandler(handler: ((profile: LearnedAppProfile) => Promise<void>) | null) {
    this.cloudSyncHandler = handler;
  }

  public async flushDirtyToCloud(): Promise<void> {
    if (!this.cloudSyncHandler || this.dirtyAppKeys.size === 0) return;
    const keys = Array.from(this.dirtyAppKeys);
    this.dirtyAppKeys.clear();
    for (const k of keys) {
      const profile = this.profiles.get(k);
      if (profile) {
        try {
          await this.cloudSyncHandler(profile);
        } catch {
          // keep local copy safe even if offline
        }
      }
    }
  }

  public hydrateFromCloud(cloudProfiles: LearnedAppProfile[]) {
    if (!Array.isArray(cloudProfiles) || cloudProfiles.length === 0) return;
    let changed = false;
    for (const cp of cloudProfiles) {
      if (!cp || !cp.appKey || !Array.isArray(cp.items)) continue;
      const existing = this.profiles.get(cp.appKey);
      if (!existing) {
        this.profiles.set(cp.appKey, {
          ...cp,
          items: trimProfileItems(cp.items),
        });
        changed = true;
      } else {
        // Merge by normalized label keeping higher hit count / newer timestamp
        const mergedMap = new Map<string, LearnedUiItem>();
        for (const it of [...existing.items, ...cp.items]) {
          const k = normalizeLabelKey(it.label) || it.id;
          const prev = mergedMap.get(k);
          if (!prev || it.hits > prev.hits || it.updatedAt > prev.updatedAt) {
            mergedMap.set(k, it);
          }
        }
        const mergedItems = trimProfileItems(Array.from(mergedMap.values()));
        this.profiles.set(cp.appKey, {
          ...existing,
          displayName: existing.displayName || cp.displayName,
          items: mergedItems,
          updatedAt: cp.updatedAt > existing.updatedAt ? cp.updatedAt : existing.updatedAt,
        });
        changed = true;
      }
    }
    if (changed) {
      this.persistLocal();
      this.listeners.forEach((fn) => fn());
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getAllProfiles(): LearnedAppProfile[] {
    return Array.from(this.profiles.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  public getStats(): LearningStats {
    let totalItems = 0;
    let totalHits = 0;
    let skillFixesCount = 0;
    let flowsCount = 0;
    let uiElementsCount = 0;
    for (const p of this.profiles.values()) {
      totalItems += p.items.length;
      for (const it of p.items) {
        totalHits += it.hits;
        const group = getMemoryCategoryGroup(it.kind);
        if (group === 'skills') skillFixesCount++;
        else if (group === 'flows') flowsCount++;
        else uiElementsCount++;
      }
    }
    return {
      appsCount: this.profiles.size,
      totalItems,
      totalHits,
      skillFixesCount,
      flowsCount,
      uiElementsCount,
    };
  }

  private getOrCreateProfile(
    foreground?: Parameters<typeof deriveAppContext>[0]
  ): LearnedAppProfile {
    const ctx = deriveAppContext(foreground);
    let profile = this.profiles.get(ctx.appKey);
    if (!profile) {
      profile = {
        appKey: ctx.appKey,
        displayName: ctx.displayName,
        category: ctx.category,
        items: [],
        updatedAt: new Date().toISOString(),
      };
      this.profiles.set(ctx.appKey, profile);
    }
    return profile;
  }

  public learnElement(params: {
    foreground?: Parameters<typeof deriveAppContext>[0] & { rect?: ForegroundWindowRect };
    label: string;
    kind: LearnedItemKind;
    x?: number;
    y?: number;
    note?: string;
    source: LearnedUiItem['source'];
    verifiedHit?: boolean;
    /** The stored entry was wrong: overwrite position and note instead of averaging. */
    replace?: boolean;
  }): boolean {
    const rawLabel = String(params.label || '').trim().slice(0, 96);
    if (!isUsefulUiLabel(rawLabel)) return false;

    const normKey = normalizeLabelKey(rawLabel);
    if (!normKey || normKey.length < 2) return false;

    const profile = this.getOrCreateProfile(params.foreground);
    const hasCoords =
      typeof params.x === 'number' &&
      typeof params.y === 'number' &&
      params.x >= 0 &&
      params.y >= 0 &&
      params.x <= 1000 &&
      params.y <= 1000;

    const cleanX = hasCoords ? clamp1000(params.x!) : undefined;
    const cleanY = hasCoords ? clamp1000(params.y!) : undefined;
    const { relX, relY } = computeRelCoords(cleanX, cleanY, params.foreground?.rect);
    const now = new Date().toISOString();

    const idx = profile.items.findIndex((it) => normalizeLabelKey(it.label) === normKey);
    if (idx >= 0 && params.replace) {
      const prev = profile.items[idx];
      const hits = params.verifiedHit ? 1 : 0;
      const fixed: LearnedUiItem = {
        ...prev,
        label: rawLabel,
        kind: params.kind || prev.kind,
        x: cleanX,
        y: cleanY,
        relX,
        relY,
        note: params.note !== undefined ? String(params.note).slice(0, 180) : prev.note,
        hits,
        misses: 0,
        source: params.source,
        confidence: calcConfidence(hits, 0, params.source),
        updatedAt: now,
      };
      if (cleanX === undefined) {
        delete fixed.x;
        delete fixed.y;
        delete fixed.relX;
        delete fixed.relY;
      }
      profile.items[idx] = fixed;
    } else if (idx >= 0) {
      const prev = profile.items[idx];
      const moved =
        cleanX !== undefined &&
        cleanY !== undefined &&
        prev.x !== undefined &&
        prev.y !== undefined &&
        (Math.abs(prev.x - cleanX) >= 85 || Math.abs(prev.y - cleanY) >= 85);
      // An unverified guess must not drag away a position that real clicks already confirmed.
      if (moved && !params.verifiedHit && prev.hits >= 2) {
        if (params.note) prev.note = String(params.note).slice(0, 180);
        prev.updatedAt = now;
        profile.updatedAt = now;
        this.dirtyAppKeys.add(profile.appKey);
        this.emit();
        return true;
      }
      // A button that really moved starts a fresh record: old hits proved the OLD spot.
      const baseHits = moved ? 0 : prev.hits;
      const baseMisses = moved ? 0 : prev.misses;
      const nextHits = baseHits + (params.verifiedHit ? 1 : 0);
      const nextMisses = params.verifiedHit ? Math.max(0, baseMisses - 1) : baseMisses;
      // Exponential moving average smoothing on verified clicks so coordinates sharpen over time!
      const nextX =
        cleanX !== undefined
          ? prev.x !== undefined && Math.abs(prev.x - cleanX) < 85
            ? Math.round(prev.x * 0.65 + cleanX * 0.35)
            : cleanX
          : prev.x;
      const nextY =
        cleanY !== undefined
          ? prev.y !== undefined && Math.abs(prev.y - cleanY) < 85
            ? Math.round(prev.y * 0.65 + cleanY * 0.35)
            : cleanY
          : prev.y;
      const nextRelX =
        relX !== undefined
          ? prev.relX !== undefined && Math.abs(prev.relX - relX) < 85
            ? Math.round(prev.relX * 0.65 + relX * 0.35)
            : relX
          : prev.relX;
      const nextRelY =
        relY !== undefined
          ? prev.relY !== undefined && Math.abs(prev.relY - relY) < 85
            ? Math.round(prev.relY * 0.65 + relY * 0.35)
            : relY
          : prev.relY;

      profile.items[idx] = {
        ...prev,
        label: rawLabel.length >= prev.label.length ? rawLabel : prev.label,
        kind: params.kind || prev.kind,
        x: nextX,
        y: nextY,
        relX: nextRelX,
        relY: nextRelY,
        note: params.note ? String(params.note).slice(0, 180) : prev.note,
        hits: nextHits,
        misses: nextMisses,
        confidence: calcConfidence(nextHits, nextMisses, params.source),
        updatedAt: now,
      };
    } else {
      const hits = params.verifiedHit ? 1 : 0;
      const newItem: LearnedUiItem = {
        id: sanitizeMemoryDocId(`${normKey}_${Date.now().toString(36).slice(-4)}`),
        label: rawLabel,
        kind: params.kind,
        ...(cleanX !== undefined ? { x: cleanX } : {}),
        ...(cleanY !== undefined ? { y: cleanY } : {}),
        ...(relX !== undefined ? { relX } : {}),
        ...(relY !== undefined ? { relY } : {}),
        note: String(params.note || '').slice(0, 180),
        hits,
        misses: 0,
        confidence: calcConfidence(hits, 0, params.source),
        source: params.source,
        updatedAt: now,
      };
      profile.items.unshift(newItem);
    }

    profile.items = trimProfileItems(profile.items);
    profile.updatedAt = now;
    this.dirtyAppKeys.add(profile.appKey);
    this.emit();
    return true;
  }

  public recordMissAt(
    foreground: Parameters<typeof deriveAppContext>[0] & { rect?: ForegroundWindowRect } | undefined,
    label: string,
    x?: number,
    y?: number
  ) {
    const ctx = deriveAppContext(foreground);
    const profile = this.profiles.get(ctx.appKey);
    if (!profile) return;
    const normKey = normalizeLabelKey(label);
    let changed = false;

    profile.items = profile.items.filter((it) => {
      const sameLabel = Boolean(normKey) && normalizeLabelKey(it.label) === normKey;
      const knowsBothPoints =
        typeof x === 'number' &&
        typeof y === 'number' &&
        typeof it.x === 'number' &&
        typeof it.y === 'number';
      const samePoint =
        knowsBothPoints &&
        Math.abs((it.x as number) - (x as number)) <= 18 &&
        Math.abs((it.y as number) - (y as number)) <= 18;
      // Punish only the entry that this miss can actually be blamed on: same label, and — when
      // both points are known — the same spot. A wrong guess elsewhere on screen must not
      // decay the correct remembered position, and a near miss must not hit unrelated labels.
      const blamable = sameLabel && (!knowsBothPoints || samePoint);
      if (!blamable) return true;
      it.misses += 1;
      it.confidence = calcConfidence(it.hits, it.misses, it.source);
      it.updatedAt = new Date().toISOString();
      changed = true;
      // Auto-evict stale/broken buttons after repeated misses
      const keep = !(it.misses >= 2 && it.misses > it.hits);
      if (!keep) {
        this.pushAutoEvent({
          appKey: profile.appKey,
          appName: profile.displayName,
          action: 'auto_pruned',
          label: it.label,
          reason: 'Auto-rimossa dopo errori ripetuti sullo schermo',
        });
      }
      return keep;
    });

    if (changed) {
      profile.updatedAt = new Date().toISOString();
      this.dirtyAppKeys.add(profile.appKey);
      this.emit();
    }
  }

  /**
   * Automatically harvests key interactive Win32/UIA landmarks (Salva, Cerca, Fatture, Scarica, Registra, etc.)
   * seen on the active window so the AI builds a live UI atlas just by observing screens!
   */
  public harvestForegroundControls(
    foreground: (Parameters<typeof deriveAppContext>[0] & { rect?: ForegroundWindowRect }) | undefined,
    controls: ForegroundControlBox[]
  ): number {
    if (!foreground || !Array.isArray(controls) || controls.length === 0) return 0;
    const KEY_BUTTON_PATTERN =
      /(salva|registra|conferma|cerca|filtro|scarica|download|xml|fattur|consultazione|accedi|login|nuovo|modifica|elimina|stampa|chiudi|indietro|avanti|castelletto|iva|prima nota|fornitor|client|ditta|esporta|importa|invia|ok|applica)/i;
    let learned = 0;
    for (const c of controls) {
      if (!c.enabled || !c.text) continue;
      const txt = c.text.trim();
      if (txt.length < 2 || txt.length > 52) continue;
      if (!KEY_BUTTON_PATTERN.test(txt)) continue;
      const kind: LearnedItemKind = /edit|text|combo|input/i.test(c.className)
        ? 'field'
        : /tab/i.test(c.className)
        ? 'tab'
        : /menu/i.test(c.className)
        ? 'menu'
        : 'button';
      const ok = this.learnElement({
        foreground,
        label: txt,
        kind,
        x: c.x,
        y: c.y,
        note: `Controllo ${c.className} rilevato automaticamente`,
        source: 'uia_scan',
        verifiedHit: false,
      });
      if (ok) learned++;
      if (learned >= 6) break;
    }
    return learned;
  }

  public learnFromAiInsights(
    foreground: (Parameters<typeof deriveAppContext>[0] & { rect?: ForegroundWindowRect }) | undefined,
    insights: AiLearnedInsightInput[]
  ): number {
    if (!Array.isArray(insights) || insights.length === 0) return 0;
    const ctx = deriveAppContext(foreground);
    let count = 0;
    for (const ins of insights.slice(0, 6)) {
      if (!ins || !ins.label) continue;
      if (ins.op === 'forget') {
        if (this.forgetLabel(foreground, ins.label)) {
          this.pushAutoEvent({
            appKey: ctx.appKey,
            appName: ctx.displayName,
            action: 'deleted',
            label: ins.label,
            reason: ins.note || 'Rimossa dall’AI perché errata o obsoleta',
          });
          this.emit();
          count++;
        }
        continue;
      }
      const existingProfile = this.profiles.get(ctx.appKey);
      const normKey = normalizeLabelKey(ins.label);
      const existedBefore = Boolean(
        existingProfile && existingProfile.items.some((it) => normalizeLabelKey(it.label) === normKey)
      );
      const ok = this.learnElement({
        foreground,
        label: ins.label,
        kind: ins.kind || (typeof ins.x === 'number' ? 'button' : 'workflow'),
        x: ins.x,
        y: ins.y,
        note: ins.note || '',
        source: 'ai_vision',
        verifiedHit: false,
        replace: ins.op === 'fix',
      });
      if (ok) {
        if (ins.op === 'fix') {
          this.pushAutoEvent({
            appKey: ctx.appKey,
            appName: ctx.displayName,
            action: 'updated',
            label: ins.label,
            reason: ins.note || 'Corretta dall’AI dopo verifica sullo schermo',
          });
          this.emit();
        } else if (!existedBefore) {
          this.pushAutoEvent({
            appKey: ctx.appKey,
            appName: ctx.displayName,
            action: 'added',
            label: ins.label,
            reason: ins.note || 'Nuova regola o elemento salvato automaticamente',
          });
          this.emit();
        }
        count++;
      }
    }
    return count;
  }

  /** Deletes a remembered entry by label for the app in front (the AI said it was wrong). */
  public forgetLabel(
    foreground: (Parameters<typeof deriveAppContext>[0] & { rect?: ForegroundWindowRect }) | undefined,
    label: string
  ): boolean {
    const ctx = deriveAppContext(foreground);
    const profile = this.profiles.get(ctx.appKey);
    const normKey = normalizeLabelKey(label);
    if (!profile || !normKey) return false;
    const before = profile.items.length;
    profile.items = profile.items.filter((it) => normalizeLabelKey(it.label) !== normKey);
    if (profile.items.length === before) return false;
    profile.updatedAt = new Date().toISOString();
    this.dirtyAppKeys.add(profile.appKey);
    this.emit();
    return true;
  }

  /**
   * Builds the merged, window-projected knowledge hints to inject into /api/agent-step
   * for the currently active app/website!
   */
  public getHintsForForeground(
    foreground: (Parameters<typeof deriveAppContext>[0] & { rect?: ForegroundWindowRect }) | undefined,
    bridgeHints: Array<{ label?: string; x?: number; y?: number; note?: string; hits?: number; relX?: number; relY?: number }> = []
  ): {
    appKey: string;
    displayName: string;
    hints: LearnedPromptHint[];
  } {
    const ctx = deriveAppContext(foreground);
    const profile = this.profiles.get(ctx.appKey);
    const combined: LearnedPromptHint[] = [];
    const seen = new Set<string>();

    if (profile) {
      for (const it of profile.items) {
        const key = normalizeLabelKey(it.label);
        if (seen.has(key)) continue;
        seen.add(key);
        const proj = projectItemToCurrentWindow(it, foreground?.rect);
        combined.push({
          label: it.label,
          kind: it.kind,
          ...(proj.x !== undefined ? { x: proj.x } : {}),
          ...(proj.y !== undefined ? { y: proj.y } : {}),
          projectedFromWindow: proj.projected,
          confidence: it.confidence,
          hits: it.hits,
          note:
            it.hits === 0 && it.source === 'ai_vision' && isPositionItem(it)
              ? `${it.note ? `${it.note} ` : ''}[da verificare: mai cliccato con successo]`
              : it.note,
        });
      }
    }

    // Merge any bridge disk hints not yet in TS memory
    for (const bh of bridgeHints) {
      const label = String(bh.label || '').trim();
      if (!label) continue;
      const key = normalizeLabelKey(label);
      if (seen.has(key)) continue;
      seen.add(key);
      let x = typeof bh.x === 'number' ? clamp1000(bh.x) : undefined;
      let y = typeof bh.y === 'number' ? clamp1000(bh.y) : undefined;
      let projected = false;
      if (
        typeof bh.relX === 'number' &&
        typeof bh.relY === 'number' &&
        foreground?.rect &&
        foreground.rect.width >= 80 &&
        foreground.rect.height >= 80
      ) {
        x = clamp1000(foreground.rect.left + (bh.relX / 1000) * foreground.rect.width);
        y = clamp1000(foreground.rect.top + (bh.relY / 1000) * foreground.rect.height);
        projected = true;
      }
      combined.push({
        label,
        kind: 'button',
        x,
        y,
        projectedFromWindow: projected,
        confidence: Math.min(95, 72 + Number(bh.hits || 0) * 5),
        hits: Number(bh.hits || 1),
        note: bh.note,
      });
    }

    combined.sort((a, b) => b.confidence * 10 + b.hits - (a.confidence * 10 + a.hits));
    const positions = combined.filter((h) => typeof h.x === 'number' && typeof h.y === 'number').slice(0, 16);
    const facts = combined.filter((h) => typeof h.x !== 'number' || typeof h.y !== 'number').slice(0, 10);
    return {
      appKey: ctx.appKey,
      displayName: ctx.displayName,
      hints: [...positions, ...facts],
    };
  }

  public updateItem(
    appKey: string,
    itemId: string,
    patch: { label?: string; kind?: LearnedItemKind; note?: string }
  ): boolean {
    const profile = this.profiles.get(appKey);
    if (!profile) return false;
    const idx = profile.items.findIndex((it) => it.id === itemId);
    if (idx < 0) return false;
    const prev = profile.items[idx];
    const nextLabel =
      patch.label !== undefined ? String(patch.label).trim().slice(0, 96) : prev.label;
    if (nextLabel.length < 2) return false;
    const now = new Date().toISOString();
    profile.items[idx] = {
      ...prev,
      label: nextLabel,
      kind: patch.kind || prev.kind,
      note: patch.note !== undefined ? String(patch.note).trim().slice(0, 220) : prev.note,
      source: 'user_edited',
      misses: 0,
      confidence: calcConfidence(prev.hits, 0, 'user_edited'),
      updatedAt: now,
    };
    profile.updatedAt = now;
    this.dirtyAppKeys.add(appKey);
    this.emit();
    return true;
  }

  public deleteItem(appKey: string, itemId: string) {
    const profile = this.profiles.get(appKey);
    if (!profile) return;
    profile.items = profile.items.filter((it) => it.id !== itemId);
    profile.updatedAt = new Date().toISOString();
    this.dirtyAppKeys.add(appKey);
    this.emit();
  }

  public deleteAppProfile(appKey: string) {
    if (!this.profiles.has(appKey)) return;
    this.profiles.delete(appKey);
    this.dirtyAppKeys.delete(appKey);
    this.emit();
  }
}

export const uiLearningMemory = new UiLearningMemoryManager();
