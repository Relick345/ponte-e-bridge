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
  prompt: `[SKILL: COGNITIVE CORE, VELOCITÀ & ADATTAMENTO FINESTRE]
- AUTONOMIA TOTALE: controlli mouse fluido, hover, triple-click, tastiera, sequenze rapide (key_sequence), drag, scroll 4-direzioni, finestre Win32, Micro-Zoom 4x e Read-Back su TUTTO lo schermo (Windows, AdE, Buffetti e-Bridge, RDP, Chrome, YouTube, Google, Outlook/PEC, Office, PDF, WhatsApp, Teams, Media). MAI status="blocked" dicendo che un'app non è accessibile.
- ANATOMIA RELATIVA & VELOCITÀ MASSIMA:
  1) Usa PRIMA scorciatoie da tastiera native e key_sequence (istantanee, funzionano a qualunque dimensione finestra!).
  2) Usa MEMORIA VISIVA APPRESA (già riadattata alla finestra attiva!) e CONTROLLI WIN32/UIA quando disponibili.
  3) REGOLA DEL SALTO (una sola regola, vale sempre): concatena in 1 step solo azioni che NON cambiano ciò che è sullo schermo (es. click campo + testo + Tab). L'ULTIMA azione di uno step è l'unica che può aprire o cambiare pagina/scheda/finestra/app (Invio su una ricerca, click su un link o un risultato, nuova scheda, manage_window focus). Dopo di essa STOP: il prossimo step riparte da uno screenshot nuovo. Così una richiesta lunga ("apri Chrome, cerca YouTube, apri il primo video, cerca un'altra cosa") diventa una catena di step corti e sicuri, non un blocco unico alla cieca.
- PLAN->ACT->VERIFY: annota nello scratchpad [DIFF] Campo: "vecchio"->"nuovo". Segna [OK] solo dopo verifica visiva o read_selection.
- SELF-HEAL: se Δ0% o bersaglio mancato, cambia SUBITO tecnica (zoom_click, tripleClick, manage_window focus, shortcut tastiera, useUnicode=true o wait_until_settled).`,
};

const SKILL_CONTINUOUS_LEARNING_MEMORY: AgentSkillPlugin = {
  id: 'skill_continuous_learning_memory',
  name: 'Apprendimento Visivo Continuo',
  priority: 98,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: APPRENDIMENTO CONTINUO — PIÙ LO USI PIÙ IMPARA]
- HAI UNA MEMORIA PERSISTENTE EVOLUTIVA per ogni app e sito: ricorda automaticamente posizioni dei tasti/campi (anche se la finestra cambia dimensione!) e regole operative scoperte.
- USA CIÒ CHE HAI IMPARATO: quando vedi "MEMORIA VISIVA & OPERATIVA APPRESA" nel prompt, dai priorità alle voci ad alta confidenza verificandole a colpo d'occhio sullo screenshot.
- IMPARA DA CIÒ CHE VEDI ("learnedInsights"): ogni volta che individui un pulsante chiave stabile (es. "Salva Prima Nota", "Scarica XML", "Consultazione", "Castelletto IVA", "Cerca ditta"), una scheda o una scorciatoia utile, aggiungilo in "learnedInsights":
  {"label":"Pulsante Salva e-Bridge","kind":"button","x":842,"y":124,"note":"Icona floppy nella toolbar alta di Prima Nota"}
  {"label":"Ricerca Conto/Fornitore e-Bridge","kind":"shortcut","note":"F2 sul campo codice apre Piano dei Conti o Anagrafica"}
- Salva solo elementi riutilizzabili (MAI dati transitori di una singola fattura).
- CORREGGI LA MEMORIA: la "label" è la chiave. Se una voce della MEMORIA si rivela sbagliata (click a vuoto, menu diverso, nota falsa) rimandala con la STESSA label e op:"fix" + valori giusti; se non serve più usa op:"forget". Le posizioni "[da verificare]" sono solo tue ipotesi: controllale sullo screenshot prima di fidarti.
- Le posizioni confermate da click riusciti vengono salvate da sole: tu salva soprattutto REGOLE e PERCORSI (kind "workflow"/"shortcut", senza x,y), es. {"label":"Percorso Prima Nota e-Bridge","kind":"workflow","note":"Contabilità > Prima nota > Registrazione fatture acquisto"}.`,
};

const SKILL_PRECISION_GROUNDING: AgentSkillPlugin = {
  id: 'skill_precision_grounding',
  name: 'Precision Grounding, Triple-Click & Key Sequence',
  priority: 96,
  alwaysOn: true,
  match: () => true,
  prompt: `[SKILL: PRECISIONE PIXEL 0..1000, MOUSE FLUIDO, MICRO-ZOOM, TRIPLE-CLICK & KEY SEQUENCE]
- Griglia 0..1000 ai 4 bordi. Il cerchio rosso + freccia bianca indica il CURSORE REALE (e cursorPos).
- MICRO-ZOOM 4x: su tasti piccoli, icone, X di chiusura, checkbox, link stretti, schede browser o celle dense usa SEMPRE zoom_click / zoom_set_cell con una label visiva descrittiva.
- TRIPLE-CLICK SICURO (tripleClick:true): nei moduli web/e-Bridge/RDP dove Ctrl+A rischia di selezionare tutta la pagina, usa click_and_type(..., tripleClick:true) per selezionare esattamente SOLO il testo dentro quel campo prima di sostituirlo!
- KEY_SEQUENCE: usa key_sequence(steps:[{keys:["ctrl","l"]},{text:"https://..."},{keys:["enter"]}]) per fare catene tastiera fulminee in 1 singolo step senza attese!
- HOVER SENZA CLICK: usa hover(x,y,label) per menu a tendina o per puntare il mouse su Salva senza cliccare in modalità "Chiedi conferma".
- SCROLL MIRATO 4-DIREZIONI: passa SEMPRE (x,y) dentro il pannello esatto da scorrere (sinistra x<450 / destra x>550 quando affiancati!). Usa direction="down"|"up"|"left"|"right".
- TASTIERA ITALIANA & RDP: usa useUnicode=true su accenti/simboli (àèéìòù€) e su Remote Desktop; verifica i campi critici con read_selection.`,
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
  prompt: `[SKILL: CONVENZIONI UNIVERSALI WINDOWS]
- Scorciatoie universali: Ctrl+S salva, Ctrl+Z annulla, Ctrl+Y ripeti, Ctrl+C/X/V copia/taglia/incolla, Ctrl+F trova, Ctrl+P stampa/PDF, Ctrl+N nuovo, Ctrl+O apri, Esc chiude popup/menu/fullscreen, Invio conferma, Tab / Shift+Tab campo successivo/precedente, Home/End inizio/fine riga, Alt+Tab cambia finestra, Win+D desktop. MAI Win+L!
- Dialog Apri / Salva con nome: Alt+D barra percorso cartella, Alt+N campo "Nome file", Invio conferma; se appare "Sostituire il file esistente?" leggi bene il testo prima di confermare.
- Banner cookie GDPR nei siti web: liberano la schermata, ma preferisci "Rifiuta" / "Solo necessari"; usa "Accetta" solo se è l'unico modo per proseguire (sono i portali di lavoro del commercialista, non accettare tracciamento se puoi evitarlo).`,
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
  prompt: `[SKILL: AGENZIA DELLE ENTRATE PRO — FATTURE E CORRISPETTIVI 2026, CASSETTO FISCALE, F24 & BOLLO]
0. SALTI DI QUESTO PORTALE (ognuno chiude lo step): invio credenziali, invio ricerca/filtri, apertura dettaglio fattura, cambio pagina tabella, passaggio AdE <-> e-Bridge. Compilare più filtri vicini sulla stessa schermata resta un unico step.
1. ACCESSO AREA RISERVATA (Fisconline / Entratel / SPID / CIE / CNS):
   - Vai su https://ivaservizi.agenziaentrate.gov.it/portale/ (oppure https://telematici.agenziaentrate.gov.it per Cassetto Fiscale / F24 / Ricevute) con key_sequence Ctrl+L -> URL -> Enter.
   - Login con credenziali salvate nell'app: seleziona tab "Entratel / Fisconline", poi in UN batch type_secret(secret:"ade_user", targetId del campo Nome utente) + type_secret("ade_password") (+ "ade_pin" se c'è il campo PIN e la credenziale è disponibile) + click "Accedi". Usa i targetId della lista CONTROLLI (Chrome li espone). MAI scrivere credenziali con type_text e MAI inventarle.
   - PAUSA OBBLIGATORIA SU PIN / OTP / CAPTCHA / SPID / CIE: fermati subito con status="needs_user_confirmation" ("Inserisci PIN/OTP e conferma l'accesso su Agenzia delle Entrate, poi dimmi continua").
   - SESSIONE SCADUTA AdE: il portale scade spesso per inattività mostrando avvisi rossi/gialli o redirect al login -> riconoscilo subito, ripeti login o chiedi conferma OTP senza restare bloccato!
   - UTENZA DI LAVORO / DELEGA CLIENTE: dopo l'accesso scegli "Me stesso" oppure "Incaricato / Intermediario" -> inserisci CF/P.IVA del cliente delegante (dalla Ditta attiva), conferma "Scegli"/"OK" e attendi con wait_until_settled.
2. PORTALE FATTURE E CORRISPETTIVI (RINNOVATO 2026) — TUTTE LE SEZIONI:
   - Box "Consultazione" -> "Fatture elettroniche e altri dati IVA":
     * "Le tue fatture ricevute" (passive/acquisti) | "Le tue fatture emesse" (attive/vendite) | "Fatture messe a disposizione" (mancato recapito: attenzione alla presa visione!).
     * "Monitoraggio dei file trasmessi" (controlla stato SdI: Consegnata, Scartata, Impossibilità di recapito, Decorrenza termini).
     * "Bollo sulle fatture elettroniche": Elenco A (non modificabile) ed Elenco B (integrabile) per verifica imposta di bollo trimestrale 2,00€.
     * "Corrispettivi" (registratori telematici giornalieri) e "Dati IVA / LIPE".
   - Ricerca & Filtri: imposta intervallo date (tipicamente max 3 mesi per query!), tipo data (emissione o ricezione SdI), eventuale P.IVA controparte / Numero / Id SdI -> clicca "Cerca" -> wait_until_settled.
   - Nota conservazione: i file XML integrali in Consultazione sono scaricabili fino al 31 dicembre del 2° anno successivo alla ricezione.
3. LETTURA ELENCO, DOWNLOAD XML/P7M (0% ERRORI OCR) & PAGINAZIONE:
   - Scorri la tabella con scroll(x,y) DENTRO la tabella (usa direction="right" se la colonna Azioni/Dettaglio è a destra!).
   - Popola queueState con le fatture da controllare (es. "#1 FT 104/2026 Rossi Srl").
   - LETTURA DATI ESATTA DEL DETTAGLIO: read_window_fields(target:"Chrome" o "Agenzia") restituisce il testo della pagina come lo vede Windows (niente OCR): numero, data, P.IVA, imponibile, imposta, totale.
   - Apri dettaglio (icona occhio / lente / freccia):
     * PREFERITO (100% preciso): clicca "Download file fattura" / "Scarica XML" (o ".xml.p7m") -> leggi da disco con list_local_files(folder:"downloads") + read_local_file(filePath) (decodifica anche .p7m senza errori OCR!).
     * ALTERNATIVA A SCHERMO: apri visualizzazione foglio di stile leggibile (AssoSoftware/AdE) e scorri tutto fino al riepilogo IVA e pagamenti.
   - Torna all'elenco usando il pulsante "Torna indietro" / "Elenco" del portale (memorizzane subito la posizione in learnedInsights!) senza perdere i filtri; cambia pagina tabella (Avanti / Pagina 2) quando finisci la pagina corrente.
4. CASSETTO FISCALE, F24 & QUIETANZE:
   - Nell'Area Riservata -> "Cassetto Fiscale" -> Consultazioni: Dati Anagrafici, Versamenti (F24 con codici tributo e quietanze PDF), Dichiarazioni fiscali, Studi di settore/ISA, Atti del registro, Rimborsi.`,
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
  prompt: `[SKILL: BUFFETTI e-BRIDGE PRO (DYLOG / LOCALE & RDP) — CONTABILITÀ & FATTURE]
0. SALTI DI e-BRIDGE (ognuno chiude lo step): apertura/cambio maschera, F2 che apre una tabella collegata, Salva/Registra, passaggio alla fattura successiva del lotto. Compilare più campi vicini nella STESSA griglia (Data->Causale->Conto con INVIO) resta un unico step: lì il layout non cambia.
1. AVVIO, DITTA, ESERCIZIO & AFFIANCAMENTO:
   - Porta in primo piano Buffetti e-Bridge / Desktop Remoto (mstsc.exe) o affiancalo a destra con manage_window(windowAction:"snap_right", target:"<e-Bridge/RDP>") con AdE a sinistra (snap_left).
   - Controlla SEMPRE nella barra alta di e-Bridge: Codice Ditta, Ragione Sociale e Anno/Esercizio contabile prima di modificare qualsiasi movimento!
   - Moduli principali e-Bridge: Contabilità -> Prima Nota (Registrazione Fatture Acquisto/Vendita/Corrispettivi/Movimenti Generici), Azienda/Studio Digitale (Importazione e Contabilizzazione Fatture Elettroniche XML in lotto), Anagrafica Clienti/Fornitori, Piano dei Conti, Partite/Scadenzario, Liquidazione e Registri IVA, Cespiti.
2. TASTI FUNZIONE NATIVI BUFFETTI / DYLOG e-BRIDGE (10× PIÙ VELOCI DEL MOUSE!):
   - INVIO nella griglia Prima Nota: avanza velocemente da colonna a colonna (Data -> Causale -> Conto -> Importo -> Segno D/A).
   - TAB / Shift+TAB: sposta il focus in avanti/indietro tra campi testata, castelletto IVA e righe contabili.
   - F2 (o lente accanto al campo): apre la tabella di ricerca collegata (su Conto -> Piano dei Conti; su Cliente/Fornitore -> Anagrafica; su Causale -> Causali contabili; su Codice IVA -> Tabella IVA)!
   - F1 guida in linea | Ctrl+F1 elenco scorciatoie della maschera | ESC chiude popup o annulla modifica riga.
   - Memorizza SEMPRE in learnedInsights le icone toolbar viste in e-Bridge (Nuovo, Modifica/Variazione, Salva/Registra, Anteprima XML, Fattura Successiva nel lotto, Elimina, Cerca, Esci)!
3. CONFRONTO CAMPO PER CAMPO & GESTIONE ERRORI BLOCCANTI e-BRIDGE:
   - VIA VELOCE se e-Bridge è LOCALE (non RDP): read_window_fields(target:"e-Bridge") e read_window_fields(target:"<browser AdE>") danno valori ESATTI in 0,3 s; poi correggi con click_and_type(targetId) — il valore scritto viene riletto da Windows. In RDP resta lo screenshot.
   - Prima di correggere annota nello scratchpad [DIFF] per:
     * Testata: Ragione Sociale (correggi accenti UTF-8 es. "SocietÃ"->"Società"), P.IVA (11 cifre inclusi zeri iniziali!), CF, Tipo Doc (TD01/TD04/TD24...), Numero doc, Data doc (GG/MM/AAAA), Data ricezione SdI/registrazione, Causale.
     * Castelletto IVA: Codice IVA e Aliquota (22/10/5/4/0%), Natura IVA su 0% (N1..N7, Reverse Charge N6.x), Imponibile, Imposta, Indetraibilità, Split Payment (Esigibilità S), Bollo 2,00€, Ritenuta d'acconto, Cassa previdenziale.
     * Contropartite & Scadenze: Conto costo/ricavo, Dare = Avere al centesimo, Registro IVA, Modalità e Scadenza pagamento.
   - Errori/Popup tipici e-Bridge:
     * "Squadratura IVA/Contabilità" -> verifica imponibile + imposta vs riga contropartita e totale documento (attenzione a bollo/arrotondamenti/sconti!).
     * "Fornitore non presente" -> controlla se serve crearlo/associarlo per P.IVA (o segnala all'utente se serve scelta piano conti).
     * "Documento già registrato / Numero duplicato" -> verifica se la fattura è già presente prima di duplicarla!
     * "Codice IVA non coerente con Natura" -> scegli con F2 il codice IVA e-Bridge corrispondente alla Natura esatta (es. N2.2 forfettari, N6.7 reverse charge pulizie, N4 esente art.10).
4. ESECUZIONE CHIRURGICA SU RDP & SALVATAGGIO DUAL-MODE:
   - In RDP (mstsc.exe) usa MEMORIA VISIVA APPRESA + zoom_click + tripleClick + tab_fill + useUnicode=true; scorri solo la metà destra passando x>550!
   - SE requireSaveConfirm=true (CHIEDI CONFERMA): NON cliccare Salva! Fai hover(x,y,label:"Pulsante Salva e-Bridge") per fermare il mouse sopra Salva senza cliccare + status="needs_user_confirmation" spiegando le correzioni.
   - SE requireSaveConfirm=false (PIENO CONTROLLO): clicca Salva/Registra con zoom_click, wait_until_settled(expectChange=true), verifica assenza popup di errore, marca "done" in queueState e passa SUBITO alla fattura successiva del lotto/elenco!`,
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
2. AdE (Chrome, locale): apri il dettaglio della fattura -> read_window_fields(target:"Chrome") per i dati ESATTI; meglio ancora scarica l'XML e read_local_file (zero errori). Scrivi nello scratchpad [ADE] numero, data, P.IVA, imponibile/imposta per aliquota, totale.
3. e-Bridge (RDP): porta avanti la finestra RDP -> read_window_fields(target:"e-Bridge"): UNA lettura ad alta risoluzione della maschera con x,y di ogni campo. Scrivi [EB] gli stessi dati.
4. [DIFF]: confronta campo per campo (importi al centesimo, date, P.IVA con zeri). Nessuna differenza -> fattura "done", passa alla prossima.
5. Correzioni in e-Bridge in UN batch: click_and_type(x,y del campo, text, pressTabAfter:true) per ogni campo diverso; in RDP preferisci TAB/INVIO per muoverti tra i campi della stessa maschera.
6. Verifica: read_window_fields(target:"e-Bridge") una sola volta; se tutto combacia -> Salva secondo la modalità (conferma o pieno controllo) -> fattura successiva.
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
  * Input web: clicca dentro l'input (zoom_click o tripleClick:true per sostituire in sicurezza); MAI Ctrl+A sulla pagina intera!
- YOUTUBE (TASTI PLAYER ISTANTANEI — 100% PRECISI!):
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
      ? `🚨 REFLEXION ATTIVA (${stuckCount} step senza avanzamento): VIETATO ripetere le stesse coordinate/azione! Diagnostica la causa in "thought" e cambia tecnica: zoom_click / zoom_set_cell, tripleClick, hover, key_sequence, read_selection, manage_window(focus), useUnicode=true, wait_until_settled o shortcut tastiera.`
      : stuckCount === 1
      ? `⚠️ Step precedente Δ0%: valuta zoom_click, tripleClick, manage_window(focus), key_sequence, useUnicode=true o wait_until_settled.`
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
  const matchedDynamicSkills = ENTERPRISE_SKILL_REGISTRY.filter(
    (s) => !s.alwaysOn && s.match(haystack, ctx)
  )
    .sort((a, b) => b.priority - a.priority)
    .slice(0, dynamicCap);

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
