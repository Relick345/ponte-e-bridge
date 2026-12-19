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
  prompt: `[SKILL: PRECISIONE 0..1000, CURSORE & MICRO-ZOOM]
- Griglia 0..1000 ai 4 bordi (X sx->dx, Y alto->basso). Il cerchio rosso+freccia bianca mostra il CURSORE REALE del mouse (e cursorPos).
- Bersaglio piccolo/mancato: zoom_click o zoom_set_cell (4x sub-pixel). Se presenti CONTROLLI WIN32, usa le loro coordinate. Verifica esatta: read_selection.`,
};

const SKILL_WAIT_AND_MULTIFILE_QUEUE: AgentSkillPlugin = {
  id: 'skill_wait_and_multifile_queue',
  name: 'Wait/Resume & Multi-File Queue',
  priority: 92,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: ATTESA & CODA MULTI-FILE]
- Spinner/caricamento/RDP: wait_until_settled(expectChange=true/false, maxWaitMs=12000) -> riparte da solo appena stabile.
- Più file/fatture: popola "queueState" al Step 1 (1 active + pending). Finito #1, segnalo "done", promuovi #2 "active" e aprilo subito. MAI "done" con elementi pending/active!`,
};

const SKILL_FILE_OPS_AND_COMPARE: AgentSkillPlugin = {
  id: 'skill_file_ops_and_compare',
  name: 'File Ops & Document Compare',
  priority: 85,
  match: (h) =>
    /(file|cartell|spost|muov|trascin|drag|copia|incoll|rinomin|confront|compar|diff|identic|document|pdf|xml|esplora|desktop|download|archivi|cerca)/i.test(
      h
    ),
  prompt: `[SKILL: FILE REALI & CONFRONTO]
- Lettura 100% ESATTA da disco (zero errori OCR!): usa list_local_files(folder:"desktop"|"downloads"|"documents") e read_local_file(filePath) per leggere nativamente .xlsx, .xml FatturaPA, .csv, .txt!
- Sposta file su schermo: drag(fromX,fromY,toX,toY) o Ctrl+X/Ctrl+V. File lunghi a schermo: Ctrl+F.`,
};

const SKILL_SPREADSHEET_MASTER: AgentSkillPlugin = {
  id: 'skill_spreadsheet_master',
  name: 'Spreadsheet Master (Excel/Sheets)',
  priority: 82,
  match: (h, ctx) =>
    Boolean(ctx.foregroundWindow?.isExcel || ctx.foregroundWindow?.isDesktopExcel) ||
    /(excel|foglio|cella|celle|tabella|calc|sheets|book |colonna|riga|csv|xlsx)/i.test(h),
  prompt: `[SKILL: EXCEL DESKTOP COM & EXCEL ONLINE]
- Se Excel Desktop è aperto (excel.exe): usa SUBITO excel_com_read (legge TUTTE le celle) e excel_com_write(updates:[{cell:"B4",value:"..."}]) -> 100% precisione zero errori pixel, preserva zeri P.IVA!
- Se Excel Online/Sheets nel browser: usa excel_set_cell / zoom_set_cell (MAI cellRef/Ctrl+G/Ctrl+A nel browser). Zeri P.IVA: anteponi "'04829100963".`,
};

const SKILL_ERP_EBRIDGE_RDP: AgentSkillPlugin = {
  id: 'skill_erp_ebridge_rdp',
  name: 'e-Bridge, RDP & Agenzia Entrate',
  priority: 88,
  match: (h) =>
    /(remote desktop|desktop remoto|mstsc|e-bridge|ebridge|buffetti|contabil|gestionale|test reale|rdp|fattur|agenzia|entrate|ade|corrispettiv|partita iva|p\.iva|natura iva|imponibil|aliquota)/i.test(
      h
    ),
  prompt: `[SKILL: e-BRIDGE, RDP & LOGICA TAB]
- In Buffetti e-Bridge / moduli RDP: clicca il PRIMO campo e poi muoviti di LOGICA con TAB usando tab_fill(x,y,fields:[{text,tabsBefore,confirmKey:"tab"}])! Meno click = zero errori pixel.
- FatturaPA: leggi XML reale con read_local_file se su disco; correggi accenti UTF-8 ("SocietÃ"->"Società"), date GG/MM/AAAA, P.IVA 11 cifre, Natura IVA su 0%.
- Se requireSaveConfirm=true fermati prima di "Salva" in e-Bridge (needs_user_confirmation).
- PROCEDURA TIPICA Agenzia delle Entrate (portale Fatture e Corrispettivi): apri il browser -> login con le credenziali fornite dall'utente (SPID/CNS/Fisconline, MAI inventarle) -> attendi caricamento (wait_until_settled) -> entra nell'area "Consultazione" -> cerca la fattura per intervallo di date (spesso max 3 mesi) o per identificativo SdI -> apri il dettaglio (in genere visualizza/scarica file) -> leggi i dati mostrati prima di agire. ATTENZIONE: il portale ha cambiato veste grafica a marzo 2026 — non fidarti di una grafica "ricordata" da uno step precedente molto vecchio, guarda SEMPRE lo screenshot reale e i controlli Win32/UIA correnti, mai assumere un layout a memoria.
- STRUTTURA NOTA area Consultazione (da documenti ufficiali Agenzia Entrate, ma PRECEDENTI al restyling di marzo 2026 — concetti probabili, grafica da riverificare sempre dal vivo): si apre con un riepilogo del periodo più recente (conteggio fatture emesse/ricevute), aggiornabile per altri intervalli di date; esiste una funzione "Dati rilevanti ai fini IVA" che totalizza fatture per trimestre/intervallo con filtro per P.IVA; dal 27/01/2026 esiste anche "Integrazione CUP" dentro la voce "Consultazione e acquisizione delle fatture elettroniche e dei loro duplicati informatici", con link nel box "Comunicazioni".
- CONCETTI NOTI e-Bridge (da materiale commerciale Buffetti/Dylog — NON è una guida UI, nessun manuale o screenshot pubblico di e-Bridge esiste da nessuna parte, verificato con più ricerche mirate): il modulo contabilità ha UNA schermata di prima nota che gestisce ogni regime contabile, da cui si naviga agli altri moduli (ricerca conto, simulazione ammortamento cespiti, anteprima IVA); esiste anche una schermata separata di bilanci comparati per periodo/anno. Questi sono solo concetti generali, MAI posizioni o nomi esatti di pulsanti: l'unica libreria vera su QUESTA installazione è quella che costruisci passo passo con remember_location durante il lavoro reale, o materiale che l'utente carica direttamente (manuale PDF, screenshot, XML).
- CONFRONTO AdE <-> e-Bridge: apri entrambe le finestre, poi manage_window(windowAction:"snap_left",target:"<finestra AdE>") e manage_window(windowAction:"snap_right",target:"<finestra e-Bridge>") per affiancarle a META schermo. Scorri (scroll) ciascuna fino alla sezione da confrontare, leggi campo per campo (read_selection quando serve) ed annota nello scratchpad [DIFF] ogni discrepanza PRIMA di correggere in e-Bridge.
- LIBRERIA POSIZIONI: dopo aver trovato con successo un campo/pulsante ricorrente (es. "cerca fattura", "salva", "nuova registrazione"), chiama remember_location(label,x,y) per salvarlo in modo permanente (la chiave app viene rilevata da sola dalla finestra in primo piano, non va indicata). Al passo successivo controlla prima "LIBRERIA POSIZIONI CONOSCIUTE" nel prompt: se il label coincide, vacci DIRETTAMENTE invece di rifare vision/zoom da zero. Non hai ancora una libreria completa su QUESTA installazione di e-Bridge: costruiscila passo passo durante il lavoro reale, non inventare posizioni mai viste.`,
};

const SKILL_WINDOWS_ORCHESTRATOR: AgentSkillPlugin = {
  id: 'skill_windows_orchestrator',
  name: 'Windows Orchestrator',
  priority: 70,
  match: (h, ctx) =>
    (ctx.openWindows?.length || 0) >= 3 ||
    /(finestr|scheda|tab|chiudi|apri|riduc|ingrand|browser|chrome|edge|esplora|gestione|task|impostazion|popup|dialog)/i.test(h),
  prompt: `[SKILL: WINDOWS]
- Finestre (anche minimizzate): manage_window(focus|maximize|minimize|close, target, closeAll). App: open_app + wait_until_settled. In Gestione attività clicca la barra ricerca in alto (mai Ctrl+A sulla lista!).`,
};

const SKILL_BROWSER_MASTER: AgentSkillPlugin = {
  id: 'skill_browser_master',
  name: 'Browser & Siti Web (Chrome/Edge, YouTube, Google)',
  priority: 80,
  match: (h, ctx) =>
    Boolean(ctx.foregroundWindow?.isBrowser) ||
    /(chrome|edge|browser|youtube|google|sito|url|indirizzo|nuova scheda|ricerca web)/i.test(h),
  prompt: `[SKILL: BROWSER E SITI WEB]
- Barra indirizzi: Ctrl+L (o F6) la seleziona SEMPRE pronta per scrivere, anche senza sapere dov'è sullo schermo: più affidabile di un click a occhio.
- Nuova scheda Ctrl+T, chiudi scheda Ctrl+W, cambia scheda Ctrl+Tab o Ctrl+1..8, trova nella pagina Ctrl+F, ricarica F5.
- Per scrivere in un campo di un sito (es. box "Cerca" di YouTube): clicca ESATTAMENTE sul campo e verifica (screenshot o focusLikelyMissed) prima di digitare. Se il click manca il campo il focus resta sulla pagina: Ctrl+A selezionerebbe tutto il contenuto della pagina, non il campo.
- YouTube: Spazio o K = play/pausa, F = schermo intero, M = muto, J/L = indietro/avanti 10s, frecce sinistra/destra = salta 5s, frecce su/giù = volume, / = metti a fuoco la ricerca del sito.
- Siti non standard (gestionali web proprietari, portali PA): non esiste un layout da "ricordare" a memoria, guarda SEMPRE lo screenshot reale prima di cliccare.`,
};

const SKILL_UNIVERSAL_APP_CONVENTIONS: AgentSkillPlugin = {
  id: 'skill_universal_app_conventions',
  name: 'Convenzioni universali app Windows',
  priority: 90,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: CONVENZIONI UNIVERSALI APP WINDOWS]
- Quasi ogni app Windows rispetta: Ctrl+S salva, Ctrl+Z annulla, Ctrl+C/Ctrl+V copia/incolla, Esc chiude un popup/dialog senza salvare, Invio conferma il dialog attivo, Alt+Tab cambia finestra, Win+D mostra il desktop.
- Dialog standard (Salva con nome, Apri file, conferma): quasi sempre OK/Salva è a destra o in basso a destra, Annulla/Cancel accanto. Non inventare pulsanti che non vedi: guarda lo screenshot reale.
- App mai vista prima: open_app o click per aprirla -> wait_until_settled -> guarda i CONTROLLI WIN32/UIA reali (get_foreground_controls), MAI un layout immaginato dal training: ogni programma può essere diverso da quello che ti aspetti.`,
};

export const ENTERPRISE_SKILL_REGISTRY: AgentSkillPlugin[] = [
  SKILL_COGNITIVE_ARCHITECT,
  SKILL_PRECISION_GROUNDING,
  SKILL_WAIT_AND_MULTIFILE_QUEUE,
  SKILL_UNIVERSAL_APP_CONVENTIONS,
  SKILL_ERP_EBRIDGE_RDP,
  SKILL_FILE_OPS_AND_COMPARE,
  SKILL_SPREADSHEET_MASTER,
  SKILL_WINDOWS_ORCHESTRATOR,
  SKILL_BROWSER_MASTER,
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
