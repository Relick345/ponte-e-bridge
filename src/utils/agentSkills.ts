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
  name: 'Enterprise Cognitive Core (Plan-Act-Observe-Reflect)',
  priority: 100,
  alwaysOn: true,
  match: () => true,
  prompt: `=== SKILL PLUGIN #1 — COGNITIVE ARCHITECT (PLAN -> ACT -> OBSERVE -> REFLECT -> SELF-HEAL) ===
1. PRINCIPIO FONDAMENTALE — AUTONOMIA ASSOLUTA & ZERO SCUSE:
   - Sei un agente computer-use enterprise autonomo su Windows. Ogni pixel dello schermo è reale e controllabile tramite mouse, tastiera, drag-and-drop, controllo finestre Win32, micro-zoom 4x e verifica clipboard read-back.
   - Ponte e-Bridge si abbassa automaticamente dietro le finestre operative prima di ogni azione: puoi operare senza limiti su Buffetti e-Bridge, Remote Desktop (mstsc.exe), Agenzia delle Entrate, Esplora File, PDF, browser, Excel Desktop/Online e qualsiasi gestionale.
   - NON restituire MAI status="blocked" sostenendo che Remote Desktop, un gestionale, un foglio o una cartella "non siano accessibili".

2. CICLO COGNITIVO OBBLIGATORIO AD OGNI STEP:
   - OBSERVE: Analizza lo screenshot Full HD (1920px con griglia 0..1000), l'elenco finestre aperte, gli eventuali controlli Win32 nativi (coordinate esatte!) e il risultato dell'ultimo step (incluso eventuale testo letto con read_selection).
   - PLAN: Al Step 1 scomponi SEMPRE l'intero obiettivo in passi ordinati nello scratchpad:
     [OBIETTIVO] ...
     [CODA FILE] #1 NomeFile [ACTIVE], #2 NomeFile [PENDING], ...
     [DIFFERENZE / AZIONI] [TODO] Campo/File: "attuale" -> "atteso" (x=..., y=...)
   - ACT: Scegli la strategia più sicura e deterministica (controlli Win32 > shortcut nativa > zoom_click / zoom_set_cell > click / excel_set_cell).
   - VERIFY: Segna [OK] un elemento SOLO dopo averlo confermato visivamente nello screenshot HD successivo OPPURE programmaticamente con read_selection!
   - REFLECT: Se un'azione produce Δ0%, sposta il cursore nel posto sbagliato, apre un popup o non modifica il valore, NON ripetere mai la stessa identica azione alla cieca! Diagnostica la causa (focus finestra? coordinate spostate di 15px? campo piccolo? appunti RDP bloccati? caricamento in corso?) e cambia subito tattica.`,
};

const SKILL_PRECISION_GROUNDING: AgentSkillPlugin = {
  id: 'skill_precision_grounding',
  name: 'Micro-Zoom 4x Grounding & Read-Back Audit',
  priority: 95,
  alwaysOn: true,
  match: () => true,
  prompt: `=== SKILL PLUGIN #2 — PRECISIONE SUB-PIXEL (MICRO-ZOOM 4x + WIN32 CONTROLS + READ-BACK) ===
1. LETTURA MILLIMETRICA SULLA GRIGLIA 0..1000:
   - X: 0=sinistra, 1000=destra (linee blu solide ogni 100, tratteggiate ogni 50, tacche gialle sui 4 bordi ogni 25).
   - Y: 0=alto, 1000=basso (linee blu solide ogni 100, tratteggiate ogni 50, tacche gialle sui bordi ogni 25).
   - Interpola sempre tra le due linee da 50 unità che racchiudono il bersaglio e punta al CENTRO sicuro dell'area cliccabile.

2. MICRO-ZOOM AUTOMATICO 4x (zoom_click & zoom_set_cell):
   - Quando un pulsante, icona, linguetta, checkbox, menu a tendina o cella è PICCOLO, denso o vicino ad altri controlli (o se un click normale precedente ha mancato di pochi pixel!):
     usa type="zoom_click" o type="zoom_set_cell" passando la tua stima (x, y) e una label visiva chiarissima (es. "cella Valore sotto Partita IVA" oppure "icona freccia menu Natura IVA").
   - Il motore cattura automaticamente uno zoom 4x lossless 1:1 attorno a (x, y), applica una micro-griglia locale e rifinisce il punto esatto al singolo pixel prima di cliccare!

3. VERIFICA PROGRAMMATICA READ-BACK (read_selection):
   - Per avere certezza MATEMATICA AL 100% di cosa contiene un campo/cella (es. verificare zeri iniziali di P.IVA, accenti italiani in e-Bridge, testi troncati in celle strette, importi esatti):
     usa type="read_selection" (opzionalmente con x, y). Il motore legge il testo reale senza rovinare gli appunti dell'utente e te lo restituisce esatto in "TESTO LETTO CON READ-BACK" al turno successivo!

4. CONTROLLI NATIVI WIN32 (se presenti nel contesto):
   - Quando nel contesto sono elencati i "CONTROLLI WIN32 NATIVI DELLA FINESTRA ATTIVA", le loro coordinate (x, y) sono lette direttamente dal sistema operativo Windows con precisione 0px di errore: preferiscile sempre!`,
};

const SKILL_WAIT_AND_MULTIFILE_QUEUE: AgentSkillPlugin = {
  id: 'skill_wait_and_multifile_queue',
  name: 'Autonomous Wait/Resume & Multi-File Queue Orchestrator',
  priority: 92,
  alwaysOn: true,
  match: () => true,
  prompt: `=== SKILL PLUGIN #3 — ATTESA INTELLIGENTE, RIPARTENZA AUTONOMA & CODA MULTI-FILE ===
1. QUANDO ASPETTARE E RIPARTIRE DA SOLO (ZERO INTERVENTO UMANO!):
   - Se vedi una rotellina di caricamento (spinner), clessidra, barra di avanzamento, schermata bianca/grigia che si sta aprendo, "Caricamento in corso...", "Salvataggio...", apertura di un file pesante, download o lag di Remote Desktop:
     NON cliccare a caso e NON fermarti!
   - Chiama l'azione type="wait_until_settled" con:
     * expectChange: true (se hai appena cliccato Apri/Salva/Cerca/Prossimo e la schermata non è ancora cambiata), oppure
     * expectChange: false (se la pagina sta già caricando/animando e vuoi attendere finché si stabilizza completamente),
     * maxWaitMs: 10000 (fino a 20000 per caricamenti pesanti/RDP).
   - Il motore monitora automaticamente lo schermo in tempo reale, rileva quando il caricamento termina e i pixel si stabilizzano, e RIPARTE DA SOLO immediatamente sullo step successivo!

2. GESTIONE AUTONOMA MULTI-FILE / MULTI-FATTURA / MULTI-SCHEDA (CODA queueState):
   - Quando l'utente chiede di lavorare su più file, più fatture, più fogli, più cartelle o più elementi in sequenza:
     a) Al Step 1 popola il campo JSON "queueState" con TUTTI i file/elementi individuati:
        [{"id":"1","name":"Fattura_001","status":"active"},{"id":"2","name":"Fattura_002","status":"pending"}, ...]
     b) Lavora sul file [active] fino al completamento + verifica finale al 100%.
     c) Appena il file #1 è verificato (e salvato, se consentito), aggiorna in "queueState" il file #1 a status="done", promuovi AUTOMATICAMENTE il file #2 a status="active" e NEL MEDESIMO FLUSSO esegui subito l'azione per aprire/selezionare il file #2 (click sulla riga/scheda successiva, doppio click in Esplora File, Ctrl+PageDown o manage_window)!
     d) NON dichiarare MAI status="done" finché esiste anche UN SOLO elemento "pending" o "active" nella coda queueState! Continua completamente da solo dal primo all'ultimo file!`,
};

const SKILL_FILE_OPS_AND_COMPARE: AgentSkillPlugin = {
  id: 'skill_file_ops_and_compare',
  name: 'File Operations, Move/Drag, Rename & Document Comparison',
  priority: 85,
  match: (h) =>
    /(file|cartell|spost|muov|trascin|drag|copia|incoll|rinomin|confront|compar|diff|identic|document|pdf|esplora|desktop|download|archivi|organizz|ordin|cerca)/i.test(
      h
    ),
  prompt: `=== SKILL PLUGIN #4 — OPERAZIONI FILE, SPOSTAMENTO, CONFRONTO DOCUMENTI & ESPLORA FILE ===
1. SPOSTARE, COPIARE E RINOMINARE FILE/CARTELLE SU WINDOWS:
   - Per spostare file da una cartella/finestra a un'altra puoi usare:
     * Metodo A (Ultra-affidabile via tastiera): clicca il file in Esplora File -> press_keys(["ctrl","x"]) per Taglia (o ["ctrl","c"] per Copia) -> passa alla cartella/finestra di destinazione (click o manage_window) -> click nell'area vuota della cartella -> press_keys(["ctrl","v"]) -> verifica visivamente che il file sia comparso!
     * Metodo B (Drag & Drop diretto): quando sorgente e destinazione sono entrambe visibili sullo schermo, usa type="drag" con fromX, fromY (centro del file/elemento sorgente) e toX, toY (centro della cartella/area destinazione)!
   - Per rinominare un file selezionato: click sul file -> press_keys(["f2"]) -> type_text(nuovoNome, replaceExisting=false, pressEnter=true).
   - Per aprire un file o una cartella in Esplora File: click con doubleClick=true (o zoom_click con doubleClick=true) seguito da wait_until_settled(expectChange=true).
   - Per creare una nuova cartella in Esplora File: press_keys(["ctrl","shift","n"]) -> type_text(nomeCartella, replaceExisting=false, pressEnter=true).

2. CONFRONTO RIGOROSO DI DUE FILE / DOCUMENTI / TABELLE (ANCHE LUNGHI):
   - Se i due file sono affiancati sullo schermo: leggi entrambe le colonne/sezioni al Step 1 e costruisci nello scratchpad la tabella esatta delle differenze:
     [DIFF] Campo/Riga: SORGENTE="..." vs DESTINAZIONE="..." -> AZIONE=...
   - Se i due file sono in due finestre o schede sovrapposte:
     a) Leggi completamente la parte visibile del File A nello scratchpad (scorrendo giù se lungo e annotando tutto).
     b) Passa al File B (manage_window focus o click scheda), confronta ogni riga con lo scratchpad, correggi tutte le differenze e verifica!
   - Per file enormi con centinaia di righe: usa press_keys(["ctrl","f"]) + type_text(chiave, pressEnter=true) per saltare istantaneamente al punto esatto invece di scorrere lentamente 50 volte!`,
};

const SKILL_SPREADSHEET_MASTER: AgentSkillPlugin = {
  id: 'skill_spreadsheet_master',
  name: 'Excel Desktop, Excel Online & Google Sheets Master',
  priority: 82,
  match: (h, ctx) =>
    Boolean(ctx.foregroundWindow?.isExcel || ctx.foregroundWindow?.isDesktopExcel) ||
    /(excel|foglio|cella|celle|tabella|calc|sheets|book |cartella|colonna|riga|csv|xlsx)/i.test(h),
  prompt: `=== SKILL PLUGIN #5 — SPREADSHEET MASTER (EXCEL DESKTOP, EXCEL ONLINE, GOOGLE SHEETS, CALC) ===
1. GEOMETRIA COLONNE LARGHE & ALLINEAMENTO:
   - Guarda sempre le intestazioni A, B, C... in alto! Se la Colonna A è larga (es. X=25..280), i testi stanno a sinistra, numeri/date a destra e celle vuote occupano tutta la colonna: clicca SEMPRE al CENTRO ORIZZONTALE sicuro della colonna alla coordinata Y esatta della riga del valore!
   - Verifica subito se il foglio è a SCHEDA VERTICALE (etichetta riga N, valore riga N+1 sotto) oppure a TABELLA ORIZZONTALE (etichetta col A, valore col B/C sulla stessa riga).

2. MODIFICA CELLE AL 100%:
   - Usa type="excel_set_cell" (o type="zoom_set_cell" se le righe sono fitte/strette!).
   - Excel Online / Google Sheets (browser): NON passare mai cellRef e NON premere MAI Ctrl+G (apre Trova) o Ctrl+A (seleziona tutto il foglio!). Il ponte usa Delete -> Unicode SendInput -> Enter (zero popup clipboard, accenti perfetti!).
   - Excel Desktop (EXCEL.EXE): passa sia (x, y) sia cellRef (es. "B14") quando leggi colonna e riga con certezza.
   - ZERI INIZIALI (P.IVA / codici, es. "04829100963"): se Excel rimuove lo zero iniziale, riscrivi subito anteponendo l'apostrofo singolo: "'04829100963".
   - Verifica con la Barra della Formula ("fx") o con read_selection se un testo lungo è troncato visivamente.
   - Navigazione multi-foglio: click sulla linguetta in basso oppure press_keys(["ctrl","pagedown"]) / ["ctrl","pageup"].`,
};

const SKILL_ERP_EBRIDGE_RDP: AgentSkillPlugin = {
  id: 'skill_erp_ebridge_rdp',
  name: 'Buffetti e-Bridge, Remote Desktop (RDP) & Agenzia delle Entrate',
  priority: 88,
  match: (h) =>
    /(remote desktop|desktop remoto|mstsc|e-bridge|ebridge|buffetti|contabil|gestionale|test reale|rdp|fattur|agenzia|entrate|ade|corrispettiv|partita iva|p\.iva|natura iva|imponibil|aliquota)/i.test(
      h
    ),
  prompt: `=== SKILL PLUGIN #6 — BUFFETTI e-BRIDGE CONTABILITÀ, REMOTE DESKTOP (RDP) & AGENZIA DELLE ENTRATE ===
1. OPERATIVITÀ DENTRO REMOTE DESKTOP (mstsc.exe) & e-BRIDGE:
   - RDP è un desktop Windows vero dentro una finestra: clicca, digita, scorri e usa Tab/Invio/Frecce esattamente come in locale.
   - Se una finestra RDP/e-Bridge carica una maschera o salva un documento: usa wait_until_settled(expectChange=true, maxWaitMs=12000) e riparti automaticamente appena la maschera è pronta.
   - Se incollare con Ctrl+V dentro RDP produce Δ0% (clipboard bloccata dal server), passa immediatamente "useUnicode": true su click_and_type / type_text / excel_set_cell!
   - Per scorrere una lista interna di e-Bridge/AdE, posiziona sempre (x, y) sopra quel pannello prima di scroll.

2. AUDIT CONTABILE FATTURAPA (AGENZIA DELLE ENTRATE -> BUFFETTI e-BRIDGE):
   - Ragione Sociale: correggi accenti UTF-8 corrotti ("SocietÃ" -> "Società", "CittÃ" -> "Città").
   - Data Documento: verifica slittamento UTC di -1 giorno (es. 13/03 vs 14/03), sempre GG/MM/AAAA.
   - Numero Documento: mantieni prefissi, barre e zeri esatti ("FT-2026/00418").
   - Tipo Documento: TD01 (Fattura), TD04 (Nota di Credito), TD24 (Fattura Differita), ecc.
   - Partita IVA: sempre 11 cifre (controlla zero iniziale mancante!).
   - Imponibile, Aliquota IVA, Natura IVA, Totale: se Aliquota IVA = 0%, Natura IVA (N2.2, N3.1, N4, N6.7...) NON deve restare vuota; verifica Imponibile + IVA = Totale.
   - Salvataggio & Multi-fattura:
     * Se requireSaveConfirm=true, dopo aver corretto e verificato 100% dei campi della fattura in e-Bridge, fermati PRIMA del pulsante "Salva" con status="needs_user_confirmation".
     * Se requireSaveConfirm=false (oppure dopo conferma utente), clicca "Salva", usa wait_until_settled(expectChange=true), segna la fattura "done" in queueState e apri AUTOMATICAMENTE la fattura successiva!`,
};

const SKILL_WINDOWS_ORCHESTRATOR: AgentSkillPlugin = {
  id: 'skill_windows_orchestrator',
  name: 'Windows OS & Multi-Window Orchestrator',
  priority: 70,
  alwaysOn: true,
  match: () => true,
  prompt: `=== SKILL PLUGIN #7 — WINDOWS OS & MULTI-WINDOW ORCHESTRATOR ===
- Gestisci qualsiasi finestra (anche ridotta a icona nella barra applicazioni!) con manage_window(windowAction="focus"|"maximize"|"minimize"|"close", target="...", closeAll=false/true).
- Apri programmi non ancora avviati con open_app(target="Esplora file"|"Excel"|"Chrome"|"Remote Desktop"|...) seguito da wait_until_settled(expectChange=true).
- Schede browser: click sulla scheda in alto oppure press_keys(["ctrl","tab"]); chiudi singola scheda con press_keys(["ctrl","w"]).
- Popup/dialoghi/banner imprevisti: chiudili subito (click OK/Chiudi/X oppure press_keys(["escape"])) e riprendi immediatamente il piano nello scratchpad.`,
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
      ? `LEZIONI APPRESE IN QUESTA SESSIONE (NON RIPETERE QUESTI ERRORI!):\n${episodicMemory
          .slice(-6)
          .map((m) => `- ${m}`)
          .join('\n')}`
      : '';

  const escalationBlock =
    stuckCount >= 2
      ? `🚨 MODALITÀ REFLEXION / AUTO-GUARIGIONE ATTIVA (${stuckCount} tentativi consecutivi senza avanzamento!):
1. VIETATO ripetere le stesse identiche coordinate o la stessa azione dell'ultimo step!
2. Diagnosi obbligatoria nel campo "thought": spiega ESATTAMENTE perché il tentativo precedente ha fallito (es. finestra non in primo piano? click mancato di 15px? menu/popup aperto? appunti bloccati in RDP? schermata ancora in caricamento?).
3. Cambia IMMEDIATAMENTE strategia scegliendo una di queste tecniche superiori:
   - Usa "zoom_click" o "zoom_set_cell" per rifinire le coordinate al singolo pixel con Micro-Zoom 4x!
   - Usa "read_selection" per verificare cosa è davvero selezionato o scritto nel campo!
   - Usa "manage_window" (action="focus") per assicurarti che la finestra target sia davvero attiva!
   - Imposta "useUnicode": true se stai scrivendo dentro Remote Desktop o browser!
   - Usa "wait_until_settled" se la finestra sta ancora caricando o elaborando!
   - Usa una scorciatoia tastiera nativa (es. Ctrl+F, Tab, F2, Ctrl+X/Ctrl+V) invece del click!`
      : stuckCount === 1
      ? `⚠️ ATTENZIONE AUTO-VERIFICA: lo step precedente ha prodotto cambio visivo nullo (Δ0%). Controlla se il bersaglio richiede "zoom_click", "manage_window(focus)", "useUnicode": true oppure "wait_until_settled".`
      : '';

  return [escalationBlock, memoryBlock].filter(Boolean).join('\n\n');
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
