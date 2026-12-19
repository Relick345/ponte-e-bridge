export interface ForegroundControlBox {
  id: string;
  className: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
}

export interface AgentQueueItem {
  id: string;
  name: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  note?: string;
}

export interface SkillSelectionContext {
  goal: string;
  details?: string;
  openWindows?: Array<{ title?: string; app?: string; state?: string }>;
  foregroundWindow?: {
    title?: string;
    processName?: string;
    isExcel?: boolean;
    isDesktopExcel?: boolean;
    isBrowser?: boolean;
  };
  foregroundControlsCount?: number;
  queueState?: AgentQueueItem[];
  stuckCount?: number;
  episodicMemory?: string[];
  lastReadBack?: string;
}

export interface AgentSkillPlugin {
  id: string;
  name: string;
  priority: number;
  alwaysOn?: boolean;
  match: (haystack: string, ctx: SkillSelectionContext) => boolean;
  prompt: string;
}

const SKILL_COGNITIVE_ARCHITECT: AgentSkillPlugin = {
  id: 'skill_cognitive_architect',
  name: 'Cognitive Core',
  priority: 100,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: COGNITIVE CORE]
- AUTONOMIA TOTALE: controlli mouse, tastiera, drag, finestre Win32, Micro-Zoom 4x e Read-Back su TUTTO lo schermo (Excel, RDP, e-Bridge, AdE, browser, PDF, cartelle). MAI status="blocked" dicendo che RDP/Excel/file non sono accessibili.
- PLAN->ACT->VERIFY: al Step 1 annota nello scratchpad [DIFF] Campo: "vecchio"->"nuovo" (x,y). Segna [OK] solo dopo verifica visiva o read_selection.
- SELF-HEAL: se Δ0% o bersaglio mancato, cambia tecnica (zoom_click, manage_window focus, useUnicode=true, shortcut o wait_until_settled).`,
};

const SKILL_PRECISION_GROUNDING: AgentSkillPlugin = {
  id: 'skill_precision_grounding',
  name: 'Precision Grounding & Read-Back',
  priority: 95,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: PRECISIONE 0..1000 + MICRO-ZOOM 4x + READ-BACK]
- Griglia 0..1000 (X sx->dx, Y alto->basso; linee 100, tratteggiate 50, tacche 25): punta al CENTRO cliccabile.
- Bersaglio piccolo/mancato: usa zoom_click o zoom_set_cell con label precisa (zoom 4x sub-pixel).
- Verifica esatta (zeri P.IVA, accenti, celle strette): read_selection. Se presenti CONTROLLI WIN32 NATIVI, usa le loro coordinate (0px errore).`,
};

const SKILL_WAIT_AND_MULTIFILE_QUEUE: AgentSkillPlugin = {
  id: 'skill_wait_and_multifile_queue',
  name: 'Wait/Resume & Multi-File Queue',
  priority: 92,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: ATTESA & CODA MULTI-FILE]
- Spinner/caricamento/RDP: chiama wait_until_settled(expectChange=true/false, maxWaitMs=12000) -> riparte da solo appena stabile.
- Più file/fatture: popola "queueState" al Step 1 (1 active + pending). Finito #1, segnalo "done", promuovi #2 "active" e aprilo subito. MAI "done" con elementi pending/active!`,
};

const SKILL_FILE_OPS_AND_COMPARE: AgentSkillPlugin = {
  id: 'skill_file_ops_and_compare',
  name: 'File Ops & Document Compare',
  priority: 85,
  match: (h) =>
    /(file|cartell|spost|muov|trascin|drag|copia|incoll|rinomin|confront|compar|diff|identic|document|pdf|esplora|desktop|download|archivi|cerca)/i.test(
      h
    ),
  prompt: `[SKILL: FILE, SPOSTAMENTO & CONFRONTO]
- Sposta file: drag(fromX,fromY,toX,toY) oppure click -> Ctrl+X -> focus destinazione -> Ctrl+V. Rinomina: F2 -> type_text+Enter. Apri: doubleClick + wait_until_settled.
- Confronto: affiancati -> mappa differenze al Step 1; finestre diverse -> leggi A nello scratchpad, passa a B e correggi. File enormi: Ctrl+F per saltare subito al dato.`,
};

const SKILL_SPREADSHEET_MASTER: AgentSkillPlugin = {
  id: 'skill_spreadsheet_master',
  name: 'Spreadsheet Master (Excel/Sheets)',
  priority: 82,
  match: (h, ctx) =>
    Boolean(ctx.foregroundWindow?.isExcel || ctx.foregroundWindow?.isDesktopExcel) ||
    /(excel|foglio|cella|celle|tabella|calc|sheets|book |colonna|riga|csv|xlsx)/i.test(h),
  prompt: `[SKILL: EXCEL / SHEETS]
- Controlla intestazioni A,B,C e layout (scheda verticale vs tabella orizzontale). In colonne larghe clicca al CENTRO orizzontale della colonna alla Y della riga valore.
- Usa excel_set_cell (o zoom_set_cell se righe strette). Nel browser MAI cellRef, Ctrl+G o Ctrl+A. Su Excel Desktop puoi usare cellRef ("B14").
- Zeri iniziali (P.IVA): anteponi "'04829100963". Fogli: click linguetta o Ctrl+PageDown.`,
};

const SKILL_ERP_EBRIDGE_RDP: AgentSkillPlugin = {
  id: 'skill_erp_ebridge_rdp',
  name: 'e-Bridge, RDP & Agenzia Entrate',
  priority: 88,
  match: (h) =>
    /(remote desktop|desktop remoto|mstsc|e-bridge|ebridge|buffetti|contabil|gestionale|test reale|rdp|fattur|agenzia|entrate|ade|corrispettiv|partita iva|p\.iva|natura iva|imponibil|aliquota)/i.test(
      h
    ),
  prompt: `[SKILL: e-BRIDGE, RDP & AGENZIA ENTRATE]
- RDP cliccabile come Windows locale: se Ctrl+V dà Δ0% usa useUnicode=true; su caricamenti usa wait_until_settled.
- FatturaPA: accenti UTF-8 ("SocietÃ"->"Società"), date UTC -1g (GG/MM/AAAA), prefissi numero, TD01/04/24, P.IVA 11 cifre con zero iniziale, Natura IVA se Aliquota=0%, Imponibile+IVA=Totale.
- Se requireSaveConfirm=true fermati prima di "Salva" in e-Bridge (needs_user_confirmation); altrimenti salva e apri la prossima.`,
};

const SKILL_WINDOWS_ORCHESTRATOR: AgentSkillPlugin = {
  id: 'skill_windows_orchestrator',
  name: 'Windows Orchestrator',
  priority: 70,
  match: (h, ctx) =>
    (ctx.openWindows?.length || 0) >= 3 ||
    /(finestr|scheda|tab|chiudi|apri|riduc|ingrand|browser|chrome|edge|esplora|popup|dialog)/i.test(h),
  prompt: `[SKILL: WINDOWS]
- Finestre (anche minimizzate): manage_window(focus|maximize|minimize|close, target, closeAll). App: open_app + wait_until_settled. Tab: Ctrl+Tab/Ctrl+W. Popup: Escape.`,
};

export const ENTERPRISE_SKILL_REGISTRY: AgentSkillPlugin[] = [
  SKILL_COGNITIVE_ARCHITECT,
  SKILL_PRECISION_GROUNDING,
  SKILL_WAIT_AND_MULTIFILE_QUEUE,
  SKILL_ERP_EBRIDGE_RDP,
  SKILL_FILE_OPS_AND_COMPARE,
  SKILL_SPREADSHEET_MASTER,
  SKILL_WINDOWS_ORCHESTRATOR,
];

export function buildReflexionDirective(
  stuckCount: number,
  episodicMemory: string[] = []
): string {
  if (stuckCount <= 0 && episodicMemory.length === 0) return '';

  const memoryBlock =
    episodicMemory.length > 0
      ? `LEZIONI SESSIONE (NON RIPETERE):\n${episodicMemory
          .slice(-4)
          .map((m) => `- ${m}`)
          .join('\n')}`
      : '';

  const escalationBlock =
    stuckCount >= 2
      ? `🚨 REFLEXION ATTIVA (${stuckCount} step senza avanzamento): VIETATO ripetere le stesse coordinate/azione! Diagnostica la causa in "thought" e cambia tecnica: zoom_click / zoom_set_cell, read_selection, manage_window(focus), useUnicode=true, wait_until_settled o shortcut tastiera.`
      : stuckCount === 1
      ? `⚠️ Step precedente Δ0%: valuta zoom_click, manage_window(focus), useUnicode=true o wait_until_settled.`
      : '';

  return [escalationBlock, memoryBlock].filter(Boolean).join('\n');
}

export function selectActiveSkillPlugins(ctx: SkillSelectionContext): {
  activeSkillIds: string[];
  activeSkillNames: string[];
  promptBlock: string;
} {
  const haystack = [
    ctx.goal || '',
    ctx.details || '',
    ctx.foregroundWindow?.title || '',
    ctx.foregroundWindow?.processName || '',
    ...(ctx.openWindows || []).map((w) => `${w.title || ''} ${w.app || ''}`),
    ...(ctx.queueState || []).map((q) => q.name),
  ]
    .join(' ')
    .toLowerCase();

  const selected = ENTERPRISE_SKILL_REGISTRY.filter(
    (skill) => skill.alwaysOn || skill.match(haystack, ctx)
  ).sort((a, b) => b.priority - a.priority);

  const reflexion = buildReflexionDirective(
    Number(ctx.stuckCount || 0),
    Array.isArray(ctx.episodicMemory) ? ctx.episodicMemory : []
  );

  const sections = selected.map((s) => s.prompt);
  if (reflexion) {
    sections.unshift(reflexion);
  }

  return {
    activeSkillIds: selected.map((s) => s.id),
    activeSkillNames: selected.map((s) => s.name),
    promptBlock: sections.join('\n\n'),
  };
}
