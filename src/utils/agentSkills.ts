import { mapPrompt } from './ebridgeMap.ts';

export interface ForegroundWindowRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ForegroundControlBox {
  id: string;
  className: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
  /** Current text of an input field (UI Automation ValuePattern), when known. */
  value?: string;
}

export interface AgentQueueItem {
  id: string;
  name: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  note?: string;
}

export interface AgentTaskStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done' | 'failed' | 'skipped';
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
    rect?: ForegroundWindowRect;
  };
  foregroundControlsCount?: number;
  queueState?: AgentQueueItem[];
  stuckCount?: number;
  episodicMemory?: string[];
  lastReadBack?: string;
  /** Cap on keyword-matched skills. 0 keeps only the always-on core — used to retry with a
   *  much smaller prompt after the planner timed out on the full one. Default 5. */
  maxDynamicSkills?: number;
}

export interface AgentSkillPlugin {
  id: string;
  name: string;
  priority: number;
  alwaysOn?: boolean;
  match: (haystack: string, ctx: SkillSelectionContext) => boolean;
  prompt: string;
}

const SKILL_FOREGROUND_FIRST_PROTOCOL: AgentSkillPlugin = {
  id: 'skill_foreground_first_protocol',
  name: 'Protocollo Universale: Primo Piano Prima Di Tutto',
  priority: 101,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: PROTOCOLLO UNIVERSALE — ORDINE FISSO PER QUALUNQUE COMPITO]
1. PRIMO PIANO: se l'app giusta non è già davanti e a fuoco nello screenshot, la PRIMA azione è manage_window(focus,target:"<app>") e quella CHIUDE lo step (la finestra deve ancora venire avanti: non cliccare/scrivere nello stesso step). Se è già davanti, salta e agisci subito.
2. AZIONE: usa la libreria [SKILL: ...] dell'app qui sotto per il "come".
3. VERIFICA: guarda lo screenshot dopo l'azione (o read_selection) prima di dire fatto.
Vale a OGNI cambio di app/finestra/scheda, non solo al primo step.`,
};

const SKILL_COGNITIVE_ARCHITECT: AgentSkillPlugin = {
  id: 'skill_cognitive_architect',
  name: 'Cognitive Core',
  priority: 100,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: COGNITIVE CORE]
- Controlli tutto lo schermo (mouse, tastiera, finestre, RDP, Chrome, e-Bridge): MAI status="blocked" dicendo che un'app non è accessibile.
- Ordine di velocità: 1) scorciatoie tastiera / key_sequence; 2) targetId dalla lista CONTROLLI o MEMORIA APPRESA; 3) x,y dallo screenshot (zoom_click se piccolo).
- REGOLA DEL SALTO: in uno step concatena solo azioni che NON cambiano la schermata (click campo + testo + Tab). L'ULTIMA azione è l'unica che può aprire/cambiare pagina, scheda, finestra o app (Invio su ricerca, link, focus). Poi STOP: lo step dopo parte da uno screenshot nuovo.
- PLAN->ACT->VERIFY: scratchpad [DIFF] Campo: "vecchio"->"nuovo"; [OK] solo dopo verifica.
- SELF-HEAL: se Δ0% o bersaglio mancato cambia SUBITO tecnica (zoom_click, focus, shortcut, useUnicode, wait_until_settled).`,
};

const SKILL_CONTINUOUS_LEARNING_MEMORY: AgentSkillPlugin = {
  id: 'skill_continuous_learning_memory',
  name: 'Apprendimento Visivo Continuo',
  priority: 98,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: MEMORIA CHE IMPARA]
- "MEMORIA VISIVA & OPERATIVA APPRESA" = ciò che hai già imparato su questa app: usala per prima, verificando a colpo d'occhio sullo screenshot. "[da verificare]" = solo un'ipotesi.
- Le posizioni confermate da click riusciti si salvano da sole. Tu in "learnedInsights" salva REGOLE e PERCORSI riutilizzabili (kind "workflow"/"shortcut", senza x,y), es. {"label":"Percorso Prima Nota e-Bridge","kind":"workflow","note":"Contabilità > Prima nota"}; posizioni solo per pulsanti fissi chiave. MAI dati di una singola fattura.
- CORREGGI: la label è la chiave. Voce sbagliata -> stessa label con op:"fix" e valori giusti; inutile -> op:"forget".`,
};

const SKILL_PRECISION_GROUNDING: AgentSkillPlugin = {
  id: 'skill_precision_grounding',
  name: 'Precision Grounding, Triple-Click & Key Sequence',
  priority: 96,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: PRECISIONE PIXEL]
- Griglia 0..1000 ai bordi; cerchio rosso + freccia = CURSORE REALE (cursorPos).
- Bersaglio nella lista CONTROLLI -> targetId (centro esatto, niente stima). Altrimenti tasti piccoli, icone, X, checkbox, schede, celle dense -> zoom_click / zoom_set_cell con label descrittiva.
- Sostituire testo in moduli web/e-Bridge/RDP: click_and_type (svuota da solo il campo cliccato). MAI Ctrl+A a mano, MAI triplo click su una pagina.
- key_sequence(steps:[{keys:["ctrl","l"]},{text:"..."},{keys:["enter"]}]) = catena tastiera in 1 step. hover(x,y,label) per menu o per puntare Salva senza cliccare.
- scroll: (x,y) DENTRO il pannello da scorrere (affiancati: sinistra x<450, destra x>550).
- useUnicode=true per accenti/simboli (àèéìòù€) e su Remote Desktop.`,
};

const SKILL_WAIT_AND_MULTIFILE_QUEUE: AgentSkillPlugin = {
  id: 'skill_wait_and_multifile_queue',
  name: 'Wait/Resume & Ciclo Continuo',
  priority: 94,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: ATTESA INTELLIGENTE & CICLO CONTINUO MULTI-FATTURA]
- Caricamenti / spinner / portali web / RDP: usa wait_until_settled(expectChange=true/false, maxWaitMs=12000) -> riparte appena lo schermo si ferma.
- Coda & Ciclo Continuo: con 2+ fatture o file (o ciclo AdE <-> e-Bridge), popola "queueState" al Step 1 (1 "active" + resto "pending"). Completata la #1, marcala "done", promuovi subito la #2 a "active" (o scorri l'elenco AdE per aggiungere le successive) e CONTINUA fino ad esaurimento o finché l'utente non ti ferma! MAI status="done" con elementi pending/active.`,
};

const SKILL_UNIVERSAL_APP_CONVENTIONS: AgentSkillPlugin = {
  id: 'skill_universal_app_conventions',
  name: 'Convenzioni Universali Windows',
  priority: 89,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: CONVENZIONI WINDOWS]
- Usa le scorciatoie standard (Ctrl+S/Z/C/V/F, Tab/Shift+Tab, Esc, Alt+Tab). MAI Win+L.
- Dialog Apri/Salva: Alt+D percorso, Alt+N nome file; leggi "Sostituire il file?" prima di confermare.
- Banner cookie: preferisci "Rifiuta"/"Solo necessari"; "Accetta" solo se è l'unico modo di proseguire.`,
};

const SKILL_AGENZIA_ENTRATE_PORTALE: AgentSkillPlugin = {
  id: 'skill_agenzia_entrate_portale',
  name: 'Agenzia delle Entrate Pro (Fatture, Cassetto, F24, Bollo)',
  priority: 95,
  match: (h) =>
    // \b on short tokens: bare "ade" matched scadenza/cade/accade, "cie" matched società/specie,
    // so an ordinary "apri Chrome e cerca la scadenza" used to load the whole tax portal library.
    /(agenzia|entrate|\bade\b|ivaservizi|corrispettiv|cassetto|f24|quietanz|lipe|esterometr|bollo|fisconline|entratel|\bspid\b|\bcns\b|\bcie\b|\bsdi\b|fattur|partita iva|p\.iva|xml|p7m|ciclo|delega|consultazione|telematico|dichiaraz|\b730\b|\b770\b|tasse|redditi|commercialista|intrastat|versament|\bcu\b|certificazione unica|\binps\b|\binail\b|\bdurc\b|visura)/i.test(
      h
    ),
  prompt: `[SKILL: AGENZIA DELLE ENTRATE — FATTURE E CORRISPETTIVI, CASSETTO, F24]
SALTI (chiudono lo step): invio login, invio ricerca/filtri, apertura dettaglio, cambio pagina tabella, passaggio AdE <-> e-Bridge. Più filtri sulla stessa schermata = uno step.
1. ACCESSO: key_sequence Ctrl+L -> https://ivaservizi.agenziaentrate.gov.it/portale/ -> Enter (Cassetto/F24: telematici.agenziaentrate.gov.it).
   - Tab "Entratel / Fisconline", poi in UN batch: type_secret("ade_user", targetId Nome utente) + type_secret("ade_password") (+ "ade_pin" se c'è il campo e la credenziale) + click "Accedi". MAI credenziali con type_text, MAI inventarle.
   - Login automatico: Chrome o Edge sul dominio HTTPS ufficiale; se il Ponte rifiuta il campo, lascia che l’utente completi il login.
   - OTP / CAPTCHA / SPID / CIE: status="needs_user_confirmation".
   - Sessione scaduta (avviso o ritorno al login): rifai il login.
   - Delega: "Me stesso" o "Incaricato/Intermediario" -> CF/P.IVA della ditta attiva -> "Scegli" -> wait_until_settled.
2. FATTURE E CORRISPETTIVI -> Consultazione -> "Fatture elettroniche e altri dati IVA": Ricevute (acquisti) | Emesse (vendite) | Messe a disposizione. Anche: Monitoraggio file trasmessi (esiti SdI), Bollo (Elenco A/B), Corrispettivi, Dati IVA/LIPE.
   - Filtri: periodo (max ~3 mesi), tipo data (emissione/ricezione), P.IVA/Numero/Id SdI -> "Cerca" -> wait_until_settled.
3. ELENCO & DETTAGLIO:
   - scroll(x,y) DENTRO la tabella (direction "right" se la colonna Azioni è fuori vista). queueState: una voce per fattura ("#1 FT 104/2026 Rossi Srl").
   - Dati esatti senza OCR: read_window_fields(target:"Chrome"). Il più preciso: "Download file fattura"/XML/.p7m -> list_local_files(folder:"downloads") + read_local_file.
   - Torna all'elenco col pulsante del portale (non Indietro del browser) per non perdere i filtri; poi pagina successiva.
4. CASSETTO FISCALE -> Consultazioni: anagrafica, Versamenti F24 + quietanze, dichiarazioni, ISA, atti, rimborsi.`,
};

const SKILL_BUFFETTI_EBRIDGE_CONTABILITA: AgentSkillPlugin = {
  id: 'skill_buffetti_ebridge_contabilita',
  name: 'Buffetti e-Bridge Pro (Contabilità, Prima Nota & RDP)',
  priority: 94,
  match: (h) =>
    // "e bridge" / "bufetti": voice dictation rarely writes the hyphen or doubles the f.
    // "scadenzari" and not "scadenz": a plain "cerca la scadenza" in a browser task used to
    // pull this whole 4k-char accounting library into the prompt for nothing. Bare "client" is
    // left out for the same reason ("rispondi al cliente" in a PEC task); "anagrafic" covers it.
    /(e[- ]?bridge|ebridge|buff?ett?i|dylog|remote desktop|desktop remoto|mstsc|\brdp\b|contabil|gestionale|prima nota|castelletto|partita iva|natura iva|imponibil|aliquota|ritenut|bollo|scadenzari|test reale|fattur|ciclo|contropartit|causale|mastrin|anagrafic|piano dei conti|libro giornale|bilancio|cespit|registro acquisti|registro vendite|riconciliazione|liquidazione|fornitor)/i.test(
      h
    ),
  prompt: `[SKILL: BUFFETTI e-BRIDGE (LOCALE O IN REMOTE DESKTOP) — CONTABILITÀ & FATTURE]
SALTI (chiudono lo step): apertura/cambio maschera, F2 che apre una tabella, Salva/Registra, fattura successiva. Più campi della STESSA maschera = uno step.
1. PRIMA DI MODIFICARE: controlla in alto Codice Ditta, Ragione Sociale e Esercizio. Moduli: Contabilità > Prima Nota (fatture acquisto/vendita, corrispettivi, generici), Studio Digitale (import XML in lotto), Anagrafiche Clienti/Fornitori, Piano dei Conti, Scadenzario, Registri/Liquidazione IVA, Cespiti.
2. TASTI: INVIO avanza nella griglia (Data > Causale > Conto > Importo > D/A); TAB/Shift+TAB tra testata, castelletto IVA e righe; F2 o lente = tabella collegata (Conto, Cli/For, Causale, Codice IVA); ESC chiude popup/annulla riga; Ctrl+F1 elenco scorciatoie.
3. LETTURA: in locale read_window_fields(target:"e-Bridge") dà i valori esatti; in Remote Desktop la stessa azione legge la finestra RDP ad alta risoluzione in UNA chiamata. Fattura contro AdE: compare_invoice (confronta, corregge, verifica). Altri campi: fill_fields, tutti insieme.
4. [DIFF] da controllare: Ragione sociale (accenti, "SocietÃ"->"Società"), P.IVA 11 cifre con zeri, CF, Tipo doc TD, Numero, Data doc e registrazione, Causale; castelletto: Codice IVA/aliquota, Natura su 0%, Imponibile, Imposta, indetraibilità, split (S), bollo 2,00, ritenuta, cassa; contropartita, Dare=Avere al centesimo, pagamento e scadenze.
5. POPUP: "Squadratura" -> imponibile+imposta vs contropartita e totale (bollo, arrotondamenti, sconti). "Fornitore non presente" -> cerca per P.IVA o chiedi. "Documento già registrato" -> non duplicare. "Codice IVA non coerente con Natura" -> F2 e scegli il codice giusto.
6. RDP: useUnicode=true, click_and_type svuota da solo il campo remoto, scroll con x>550 se affiancato a destra. Toolbar (Nuovo, Modifica, Salva, Fattura successiva, Esci): salva il percorso/posizione in learnedInsights.
7. SALVA: requireSaveConfirm=true -> NON cliccare, hover su Salva + needs_user_confirmation con le correzioni. requireSaveConfirm=false -> zoom_click Salva, wait_until_settled, nessun popup di errore, "done" in queueState, fattura successiva.`,
};

const SKILL_EBRIDGE_MAPPA_VENDITE: AgentSkillPlugin = {
  id: 'skill_ebridge_mappa_vendite',
  name: 'Mappa e-Bridge: fatture di vendita',
  priority: 95,
  match: (h) => /(e[- ]?bridge|buff?ett?i)/i.test(h) && /(fatture? (attiv|di vendita)|parcell|note? di credito|richieste massive|acquisi|var\.? ?multipla|filiale)/i.test(h),
  prompt: mapPrompt(),
};

const SKILL_ADE_CHROME_EBRIDGE_RDP_PAIR: AgentSkillPlugin = {
  id: 'skill_ade_chrome_ebridge_rdp_pair',
  name: 'Postazione tipo: AdE in Chrome + e-Bridge in Remote Desktop',
  priority: 97,
  match: (h) =>
    /(e[- ]?bridge|buff?ett?i|remote desktop|desktop remoto|mstsc|\brdp\b)/i.test(h) &&
    /(agenzia|entrate|\bade\b|ivaservizi|fattur|confront|compar|corregg)/i.test(h),
  prompt: `[SKILL: POSTAZIONE TIPO — AdE IN CHROME A SINISTRA, e-BRIDGE IN REMOTE DESKTOP A DESTRA]
Ciclo per OGNI fattura (un salto per step, come da PIANO):
1. Disposizione (una volta): Chrome snap_left, finestra Desktop remoto snap_right.
2. AdE (Chrome, locale): apri il dettaglio della fattura -> read_window_fields(target:"Chrome") per i dati ESATTI; MEGLIO: clicca "Download file fattura" e usa il file (zero errori).
3. e-Bridge: apri la maschera della STESSA fattura (numero, data, P.IVA e castelletto visibili).
4. compare_invoice(filePath:"ultimo", numero, target:"e-Bridge") nello stesso step del download, se la maschera è già aperta. Senza file: expected con i valori letti al punto 2. Confronta, corregge e verifica da solo: NON rifare i conti e non riscrivere campi a mano.
5. Leggi il verdetto: "TUTTO UGUALE" -> "done", prossima. "CORRETTA E RIVERIFICATA" -> Salva secondo la modalità, poi prossima. "ALTRA FATTURA" -> apri quella giusta e ripeti. "DA VERIFICARE" -> risolvi quei punti soli (fill_fields, F2 per tabelle e anagrafica); se resta un dubbio, needs_user_confirmation.
Chrome: Ctrl+L URL, Ctrl+T/Ctrl+W schede, Ctrl+Tab scheda dopo, Alt+Left indietro, F5 ricarica, Ctrl+F trova; negli input clicca dentro (mai Ctrl+A sulla pagina).
MEMORIA: salva in learnedInsights il percorso dei menu e la posizione dei pulsanti fissi (Salva, Fattura successiva, Torna all'elenco) relativa alla finestra; se una posizione salvata si rivela sbagliata correggila con op:"fix".`,
};

const SKILL_FISCALE_FATTURAPA_ITALIA: AgentSkillPlugin = {
  id: 'skill_fiscale_fatturapa_italia',
  name: 'Codici Fiscali FatturaPA (TD, Nature IVA, Bollo, Ritenute)',
  priority: 90,
  match: (h) =>
    // \biva\b is essential: bare "iva" matched attiva/archiviare/privato/scrivania, so this
    // 4k-char tax reference used to load on sentences that have nothing to do with tax —
    // and then crowded a genuinely needed skill out of the match cap.
    /(fattur|\biva\b|aliquot|natura|imponibil|ritenut|bollo|\bcassa\b|reverse charge|split payment|forfettar|nota di credito|td0|td1|td2|n2\.|n3\.|n6\.|\bsdi\b|castelletto)/i.test(
      h
    ),
  prompt: `[SKILL: PRONTUARIO FISCALE FATTURAPA ITALIA — VERIFICA ZERO ERRORI]
- TIPI DOCUMENTO PRINCIPALI:
  * TD01 Fattura | TD02 Acconto/Anticipo | TD04 Nota di Credito (verifica segno/causale NC!) | TD05 Nota di Debito | TD06 Parcella professionisti | TD24 Fattura differita | TD25 Differita triangolare | TD26 Cessione cespiti | TD27 Autoconsumo.
  * INTEGRAZIONI / AUTOFATTURE: TD16 Reverse charge interno | TD17 Acquisto servizi dall'estero | TD18 Acquisto beni intra-UE | TD19 Acquisto beni art.17 c.2 | TD20 Regolarizzazione | TD28 Acquisti San Marino con IVA.
- NATURE IVA OBBLIGATORIE SU ALIQUOTA 0%:
  * N1 Escluse art.15 (es. anticipazioni spese in nome e per conto) | N2.1 Non soggette art.7 (estero) | N2.2 Non soggette altri casi (es. Regime Forfettario!) | N3.1 Esportazioni | N3.2 Cessioni intra-UE | N3.3 San Marino | N3.4 Assimilate esportazioni | N3.5 Dichiarazione d'intento | N3.6 Altre non imponibili | N4 Esenti art.10 (es. spese mediche/bancarie) | N5 Regime del margine | N7 IVA altro Stato UE.
  * REVERSE CHARGE (N6.x): N6.1 rottami, N6.2 oro/argento, N6.3 subappalto edilizia, N6.4 cessione fabbricati, N6.5 cellulari, N6.6 prodotti elettronici, N6.7 pulizie/demolizioni/impianti su edifici, N6.8 settore energetico, N6.9 altri casi.
- CONTROLLI MATEMATICI & EXTRA:
  * Esigibilità IVA: I (Immediata), D (Differita), S (Split Payment — scissione pagamenti: il cliente paga solo l'imponibile, l'IVA va versata all'Erario!).
  * Bollo virtuale 2,00 €: obbligatorio su fatture esenti/non soggette/forfettari (N2.2, N3.5, N4) di importo > 77,47 € — verifica se addebitato al cliente o a carico cedente.
  * Quadratura: Totale Documento = Σ(Imponibili + Imposte) + eventuale Cassa/Bollo addebitato - Sconti; Ritenuta d'acconto riduce il Netto a Pagare ma NON il Totale Documento.
  * P.IVA italiana: SEMPRE 11 cifre esatte (conserva SEMPRE gli zeri iniziali es. 01234567890!). Modalità pagamento: MP01 Contanti, MP05 Bonifico, MP08 Carta, MP12 RIBA, MP19 SEPA.`,
};

const SKILL_BROWSER_AND_GOOGLE_SUITE: AgentSkillPlugin = {
  id: 'skill_browser_and_google_suite',
  name: 'Chrome/Edge, YouTube & Suite Google Completa',
  priority: 87,
  match: (h, ctx) =>
    Boolean(ctx.foregroundWindow?.isBrowser) ||
    /(chrome|edge|brave|firefox|browser|youtube|google|gmail|mail|posta|drive|docs|documenti|sheets|fogli|calendar|calendario|maps|meet|translate|traduci|keep|sito|\burl\b|indirizzo|nuova scheda|scheda|\btab\b|ricerca web|video|fullscreen|schermo intero|download|internet|\bweb\b|naviga|cerca su)/i.test(
      h
    ),
  prompt: `[SKILL: CHROME / EDGE / FIREFOX, YOUTUBE & SUITE GOOGLE COMPLETA]
- RICHIESTA COMPOSTA MULTI-TAPPA (es. "apri Chrome, cerca YouTube, premi il primo link, su YouTube cerca ricetta carbonara") — SEMPRE a step separati, uno per salto, MAI tutti insieme:
  1. Verifica se Chrome/Edge è già aperto (vedi openWindows/screenshot) — se sì non riaprirlo da zero.
  2. Portalo in primo piano con manage_window(focus) SE non è già la finestra attiva (specialmente con tante finestre/schede aperte: non dare per scontato il focus).
  3. UNA azione: Ctrl+T nuova scheda (o se già su una scheda giusta, salta questo).
  4. key_sequence Ctrl+L -> "youtube.com" -> Enter. Qui FERMA lo step: la pagina deve ancora caricare, non sai ancora cosa c'è dopo.
  5. Prossimo step (nuovo screenshot): clicca la barra di ricerca YouTube (o premi "/"), scrivi la query, Enter.
  6. Prossimo step (nuovo screenshot): clicca il video/risultato giusto.
  7. Se poi serve un'altra ricerca sullo stesso sito, è un nuovo salto: ancora uno step a parte, non accodarlo al click precedente.
- BROWSER (preferisci SEMPRE le scorciatoie e key_sequence!):
  * Vai a URL/cerca: key_sequence Ctrl+L -> testo -> Enter.
  * Schede: Ctrl+T nuova, Ctrl+W chiudi, Ctrl+Shift+T riapri chiusa, Ctrl+Tab / Ctrl+Shift+Tab prossima/precedente, Ctrl+1..8 scheda N, Ctrl+9 ultima.
  * Navigazione & strumenti: Alt+Left indietro, Alt+Right avanti, F5 ricarica, Ctrl+F trova nella pagina (Invio/Shift+Invio scorre, Esc chiude), Ctrl+J Download, Ctrl+H Cronologia, Ctrl+P stampa/salva PDF, F11 schermo intero browser, Ctrl++ / Ctrl+- / Ctrl+0 zoom.
  * Input web: clicca dentro l'input con click_and_type; MAI Ctrl+A sulla pagina intera!
- YOUTUBE (TASTI PLAYER ISTANTANEI — 100% PRECISI!):
  * Ricerca: browser_search(target:"youtube",text:query). Sul nuovo elenco apri il primo video organico richiesto, saltando inserzioni; verifica titolo e player nel nuovo screenshot. youtube_fullscreen usa il controllo del player, anche se il focus era nella ricerca. Verifica il risultato prima di done.
  * F = schermo intero (NO click cieco sull'iconcina! Assicurati solo che il focus non sia nella barra Cerca).
  * K o Space = play/pausa; M = muto; T = teatro; I = miniplayer; C = sottotitoli; < / > (Shift+, / Shift+.) = velocità riproduzione.
  * J = -10s, L = +10s, Left/Right = ±5s, Up/Down = volume, 0..9 = salta allo 0..90%, / = barra Cerca YouTube, Shift+N = prossimo video, Shift+P = precedente.
- SUITE GOOGLE:
  * Google Search: / focus ricerca; Ctrl+L nuova ricerca.
  * Gmail: / cerca, C scrivi, J/K conversazione succ/prec, Enter/O apri, E archivia, R rispondi, A rispondi a tutti, F inoltra, Ctrl+Enter invia.
  * Google Drive: / cerca, Enter apri, N rinomina, Shift+F nuova cartella, V anteprima (Delete sposta nel cestino: solo se l'utente lo chiede per quel file).
  * Google Docs: Ctrl+F trova, Ctrl+H sostituisci, Ctrl+B/I/U stile, Ctrl+K link, Ctrl+Alt+M commento.
  * Google Sheets: MAI Ctrl+G/Ctrl+A globale; usa zoom_set_cell / excel_set_cell e anteponi "'" per zeri iniziali P.IVA.
  * Google Calendar: T oggi, D/W/M vista giorno/settimana/mese, C nuovo evento, / cerca.
  * Google Maps: / barra cerca, +/- zoom mappa, frecce sposta vista. Google Meet: Ctrl+D muto microfono, Ctrl+E webcam.`,
};

const SKILL_WINDOWS_SYSTEM_AND_APPS: AgentSkillPlugin = {
  id: 'skill_windows_system_and_apps',
  name: 'Windows 10/11 Power User & App di Sistema',
  priority: 86,
  match: (h, ctx) =>
    (ctx.openWindows?.length || 0) >= 2 ||
    /(windows|finestr|esplora|cartell|desktop|barra|start|gestione|task|impostazion|blocco note|notepad|calcolatrice|paint|terminale|powershell|cmd|appunti|clipboard|cattura|snip|stampant|chiudi|apri|riduc|ingrand|affianc|snap|popup|dialog|rinomin|cerca file)/i.test(
      h
    ),
  prompt: `[SKILL: WINDOWS 10/11 POWER USER, ESPLORA FILE & APP DI SISTEMA]
- FINESTRE & MULTITASKING:
  * Usa manage_window(focus|maximize|minimize|close|snap_left|snap_right, target, closeAll) — agisce in <30ms anche su finestre minimizzate e protegge sempre Ponte e-Bridge!
  * Scorciatoie Windows: Win+D desktop, Win+E Esplora File, Win+I Impostazioni, Win+V cronologia appunti, Win+Shift+S strumento di cattura, Win+R esegui, Win+Left/Right/Up/Down affianca/massimizza/riduci, Win+Ctrl+Left/Right cambia desktop virtuale, Alt+Tab cambia finestra, Ctrl+Shift+Esc Gestione attività. MAI Win+L!
- ESPLORA FILE (explorer.exe — Windows 11 supporta le schede!):
  * Alt+D o Ctrl+L seleziona la barra percorso (incolla/digita percorso + Invio!); Ctrl+T nuova scheda cartella, Ctrl+W chiudi scheda cartella, Ctrl+Tab cambia scheda cartella!
  * Ctrl+F o Ctrl+E focus su Cerca (MAI Ctrl+A sulla lista file!); F2 rinomina, Ctrl+Shift+N nuova cartella, Ctrl+Shift+C copia percorso completo file selezionato, Alt+Up cartella superiore, Alt+Left/Right indietro/avanti, Alt+Enter proprietà, Ctrl+C/X/V copia/sposta, Enter apri.
  * CANCELLAZIONI: premi Delete (cestino) SOLO se l'utente l'ha chiesto esplicitamente per quel file. Mai eliminare file "per fare pulizia" di tua iniziativa, e mai Shift+Delete (salta il cestino, irreversibile).
  * File .zip: click destro -> "Estrai tutto..." oppure doppio click per esplorarlo.
  * Per leggere dati da file (.xml, .p7m, .xlsx, .csv, .txt), usa list_local_files + read_local_file (0% errori OCR!).
- GESTIONE ATTIVITÀ / IMPOSTAZIONI / BLOCCO NOTE / TERMINALE:
  * Gestione attività (taskmgr.exe): zoom_click sulla barra Cerca in alto; MAI Ctrl+A sulla lista processi!
  * Impostazioni (Win+I): usa subito la casella di ricerca in alto a sinistra.
  * Blocco Note (Windows 11 a schede): Ctrl+N/T nuova scheda, Ctrl+W chiudi scheda, Ctrl+S salva, Ctrl+Shift+S salva con nome, Ctrl+F trova, Ctrl+H sostituisci.
  * Terminale/PowerShell: Ctrl+C interrompi comando, Ctrl+Shift+C/V copia/incolla, cls pulisci.`,
};

const SKILL_EMAIL_PEC_AND_COMMS: AgentSkillPlugin = {
  id: 'skill_email_PEC_and_comms',
  name: 'Email, PEC (Aruba/Legalmail), Outlook & Chat',
  priority: 85,
  match: (h) =>
    /(outlook|thunderbird|pec|aruba|legalmail|infocert|postecert|namirial|email|e-mail|posta|allegat|whatsapp|telegram|teams|zoom|messagg|chat|inoltr|rispond|invia mail)/i.test(
      h
    ),
  prompt: `[SKILL: OUTLOOK, PEC ITALIANA (ARUBA / LEGALMAIL / POSTECERT) & CHAT (WHATSAPP / TEAMS / TELEGRAM)]
- OUTLOOK / THUNDERBIRD:
  * Outlook: Ctrl+N nuova email, Ctrl+R rispondi, Ctrl+Shift+R rispondi a tutti, Ctrl+F inoltra, Ctrl+E (o F3) cerca email, Ctrl+1 Mail / Ctrl+2 Calendario / Ctrl+3 Contatti, Delete elimina, Ctrl+Enter invia (ATTENZIONE: chiedi conferma prima di inviare email/PEC esterne se non esplicitamente autorizzato!).
  * Thunderbird: Ctrl+N scrivi, Ctrl+R rispondi, Ctrl+K cerca globale, Ctrl+Shift+F cerca messaggi, Ctrl+Enter invia.
- WEBMAIL PEC (Aruba PEC, Legalmail InfoCert, Postecert, Namirial):
  * Le PEC ricevute contengono spesso allegati "daticert.xml" (dati certificazione) + "postacert.eml" (il vero messaggio) oppure direttamente fatture ".xml" / ".xml.p7m" / ".pdf".
  * Apri il messaggio, scorri la barra allegati in alto/basso, usa zoom_click su "Scarica" / "Scarica tutti" -> poi leggi i file scaricati nativamente da Downloads con list_local_files(folder:"downloads") + read_local_file!
  * Se il portale PEC richiede OTP / SMS / login scaduto, pausa con status="needs_user_confirmation".
- WHATSAPP / TELEGRAM / MICROSOFT TEAMS / ZOOM:
  * WhatsApp Desktop/Web: Ctrl+F (o Ctrl+Alt+/) cerca chat, Ctrl+N nuova chat, Esc chiudi chat, Enter invia, Shift+Enter vai a capo senza inviare.
  * Telegram: Ctrl+K / Ctrl+F cerca, Esc chiudi chat, Up modifica ultimo messaggio, Enter invia, Shift+Enter a capo.
  * Microsoft Teams: Ctrl+E barra cerca comandi, Ctrl+N nuova chat, Ctrl+Shift+M muto microfono, Ctrl+Shift+O webcam, Shift+Enter a capo.`,
};

const SKILL_OFFICE_WORD_PDF_SIGNATURE: AgentSkillPlugin = {
  id: 'skill_office_word_pdf_signature',
  name: 'Word, PowerPoint, PDF & Firma Digitale (.p7m)',
  priority: 84,
  match: (h) =>
    /(word|winword|docx|powerpoint|pptx|libreoffice|writer|pdf|acrobat|dike|gosign|aruba sign|firmacerta|firma digitale|smartcard|token|p7m|desktop telematico|entratel|stampa|documento)/i.test(
      h
    ),
  prompt: `[SKILL: MICROSOFT WORD, POWERPOINT, PDF & FIRMA DIGITALE (.p7m / DESKTOP TELEMATICO)]
- MICROSOFT WORD / LIBREOFFICE WRITER:
  * Ctrl+S salva, F12 Salva con nome (o esporta PDF), Ctrl+P stampa, Ctrl+F trova (riquadro navigazione), Ctrl+H trova e sostituisci, Ctrl+B/I/U stile, Ctrl+K link, Ctrl+Home/Ctrl+End inizio/fine documento, Ctrl+A seleziona tutto il testo.
- POWERPOINT:
  * Ctrl+M nuova diapositiva, F5 avvia presentazione dall'inizio, Shift+F5 dalla slide corrente, Esc esci presentazione, Ctrl+D duplica elemento/slide.
- PDF (Adobe Acrobat Reader / Edge PDF / Chrome PDF):
  * Ctrl+F cerca testo, Ctrl++ / Ctrl+- / Ctrl+0 zoom, PageDown / PageUp scorri pagine, Ctrl+S salva copia, Ctrl+P stampa.
  * Per moduli PDF compilabili: clicca il campo con zoom_click e usa TAB per scorrere tutti i campi del modulo!
- FIRMA DIGITALE & FILE .p7m (Dike GoSign, Aruba Sign, Namirial FirmaCerta, Desktop Telematico):
  * IMPORTANTE: per leggere una fattura elettronica firmata ".xml.p7m" NON serve aprire Dike/Aruba Sign! Usa direttamente read_local_file(filePath) che decodifica nativamente il contenuto XML dal .p7m al 100%!
  * Se l'utente chiede invece di APPORRE una firma digitale o usare Desktop Telematico/Entratel e viene richiesto il PIN della smartcard/token o OTP remoto -> fermati SEMPRE con status="needs_user_confirmation" per far inserire il PIN in sicurezza.`,
};

const SKILL_MEDIA_ARCHIVES_UTILITIES: AgentSkillPlugin = {
  id: 'skill_media_archives_utilities',
  name: 'Media (VLC/Spotify/Streaming), Archivi & Utility',
  priority: 80,
  match: (h) =>
    /(vlc|spotify|netflix|prime video|disney|twitch|musica|canzon|film|serie|audio|volume|7-zip|7zip|winrar|zip|rar|archivi|estrai|calcolatrice|paint|foto|canva|figma|chatgpt|claude|notion)/i.test(
      h
    ),
  prompt: `[SKILL: APP MEDIA, STREAMING, ARCHIVI & UTILITY WINDOWS]
- VLC MEDIA PLAYER: Space play/pausa, F schermo intero, M muto, Ctrl+Up/Down volume, Shift+Left/Right ±3s, Alt+Left/Right ±10s, Ctrl+Left/Right ±1min, V sottotitoli, S stop.
- SPOTIFY: Space play/pausa, Ctrl+Right traccia successiva, Ctrl+Left precedente, Ctrl+Up/Down volume, Ctrl+L barra Cerca, Ctrl+S shuffle.
- NETFLIX / PRIME VIDEO / STREAMING: F schermo intero, Space play/pausa, M muto, Left/Right ±10s, S salta intro (Netflix).
- 7-ZIP / WINRAR: seleziona file + Alt+E (o pulsante Estrai) per estrarre; F2 rinomina; Invio entra nell'archivio.
- CALCOLATRICE / PAINT / CANVA / FIGMA / NOTION:
  * Calcolatrice: digita numeri/operatori direttamente (+ - * / Enter), Esc azzera (C), Ctrl+C copia il risultato!
  * Notion/Canva/Figma: Ctrl+K ricerca rapida (Notion/Figma), Ctrl+Z annulla, Ctrl+D duplica, Ctrl+0 reset zoom.`,
};

const SKILL_FILE_OPS_AND_COMPARE: AgentSkillPlugin = {
  id: 'skill_file_ops_and_compare',
  name: 'File Ops & Document Compare',
  priority: 85,
  match: (h) =>
    /(file|cartell|spost|muov|trascin|drag|copia|incoll|rinomin|confront|compar|diff|identic|document|pdf|xml|p7m|esplora|desktop|download|archivi|cerca)/i.test(
      h
    ),
  prompt: `[SKILL: FILE REALI & CONFRONTO ZERO-OCR]
- Lettura 100% ESATTA da disco (zero errori OCR!): usa list_local_files(folder:"desktop"|"downloads"|"documents") e read_local_file(filePath) per leggere nativamente .xlsx, .xml, .p7m FatturaPA, .csv, .txt!
- Sposta file su schermo: drag(fromX,fromY,toX,toY) oppure Ctrl+X nella sorgente -> Ctrl+V nella destinazione. Documenti lunghi a schermo: Ctrl+F o scroll(x,y) mirato.`,
};

const SKILL_SPREADSHEET_MASTER: AgentSkillPlugin = {
  id: 'skill_spreadsheet_master',
  name: 'Spreadsheet Master (Excel/Sheets)',
  priority: 97,
  match: (h, ctx) =>
    Boolean(ctx.foregroundWindow?.isExcel || ctx.foregroundWindow?.isDesktopExcel) ||
    /(excel|foglio|cella|celle|tabella|\bcalc\b|sheets|\bbook\b|colonna|riga|csv|xlsx|somma|totale)/i.test(h),
  prompt: `[SKILL: EXCEL DESKTOP COM & EXCEL ONLINE / SHEETS]
- Se Excel Desktop è aperto (excel.exe): usa SUBITO excel_com_read (legge TUTTE le celle in 1 step!) e excel_com_write(updates:[{cell:"B4",value:"..."}]) -> 100% precisione zero errori pixel, preserva zeri P.IVA!
- Se Excel Online / Google Sheets nel browser: usa zoom_set_cell / excel_set_cell (MAI cellRef/Ctrl+G/Ctrl+A nel browser). Zeri P.IVA: anteponi "'04829100963".`,
};

export const ENTERPRISE_SKILL_REGISTRY: AgentSkillPlugin[] = [
  SKILL_FOREGROUND_FIRST_PROTOCOL,
  SKILL_COGNITIVE_ARCHITECT,
  SKILL_CONTINUOUS_LEARNING_MEMORY,
  SKILL_PRECISION_GROUNDING,
  SKILL_WAIT_AND_MULTIFILE_QUEUE,
  SKILL_ADE_CHROME_EBRIDGE_RDP_PAIR,
  SKILL_AGENZIA_ENTRATE_PORTALE,
  SKILL_BUFFETTI_EBRIDGE_CONTABILITA,
  SKILL_EBRIDGE_MAPPA_VENDITE,
  SKILL_FISCALE_FATTURAPA_ITALIA,
  SKILL_UNIVERSAL_APP_CONVENTIONS,
  SKILL_BROWSER_AND_GOOGLE_SUITE,
  SKILL_WINDOWS_SYSTEM_AND_APPS,
  SKILL_EMAIL_PEC_AND_COMMS,
  SKILL_FILE_OPS_AND_COMPARE,
  SKILL_OFFICE_WORD_PDF_SIGNATURE,
  SKILL_SPREADSHEET_MASTER,
  SKILL_MEDIA_ARCHIVES_UTILITIES,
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
      ? `🚨 REFLEXION ATTIVA (${stuckCount} step senza avanzamento): VIETATO ripetere le stesse coordinate/azione! Diagnostica la causa in "thought" e cambia tecnica: zoom_click / zoom_set_cell, hover, key_sequence, read_selection, manage_window(focus), useUnicode=true, wait_until_settled o shortcut tastiera.`
      : stuckCount === 1
      ? `⚠️ Step precedente Δ0%: valuta zoom_click, manage_window(focus), key_sequence, useUnicode=true o wait_until_settled.`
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

  const alwaysOnSkills = ENTERPRISE_SKILL_REGISTRY.filter((s) => s.alwaysOn).sort(
    (a, b) => b.priority - a.priority
  );
  // Cap dynamic context skills so the prompt stays compact & ultra-fast. 5, not 4: the word
  // "fattur" alone fires AdE + e-Bridge + FatturaPA, which at 4 left a single slot and silently
  // dropped the browser or PEC library on exactly the mixed portal tasks that need it.
  const dynamicCap =
    typeof ctx.maxDynamicSkills === 'number' && ctx.maxDynamicSkills >= 0 ? ctx.maxDynamicSkills : 5;
  let matched = ENTERPRISE_SKILL_REGISTRY.filter((s) => !s.alwaysOn && s.match(haystack, ctx));
  // Main workstation (AdE in Chrome + e-Bridge over RDP): the pair skill carries the cross-window
  // cycle, so each step only needs the library of the window it acts on. Halves the prompt.
  if (matched.some((s) => s.id === 'skill_ade_chrome_ebridge_rdp_pair')) {
    const fgProc = String(ctx.foregroundWindow?.processName || '').toLowerCase();
    const fgTitle = String(ctx.foregroundWindow?.title || '').toLowerCase();
    const onRdp = fgProc === 'mstsc.exe' || /desktop remoto|remote desktop|e-?bridge/.test(fgTitle);
    const onBrowser = /^(chrome|msedge|firefox|brave|opera)\.exe$/.test(fgProc);
    const keep = onRdp
      ? ['skill_ade_chrome_ebridge_rdp_pair', 'skill_buffetti_ebridge_contabilita', 'skill_ebridge_mappa_vendite', 'skill_fiscale_fatturapa_italia']
      : onBrowser
      ? ['skill_ade_chrome_ebridge_rdp_pair', 'skill_agenzia_entrate_portale', 'skill_fiscale_fatturapa_italia']
      : null;
    if (keep) matched = matched.filter((s) => keep.includes(s.id));
  }
  const matchedDynamicSkills = matched.sort((a, b) => b.priority - a.priority).slice(0, dynamicCap);

  const selected = [...alwaysOnSkills, ...matchedDynamicSkills].sort(
    (a, b) => b.priority - a.priority
  );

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
