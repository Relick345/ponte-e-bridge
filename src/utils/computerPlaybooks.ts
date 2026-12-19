export interface PlaybookContext {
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
}

const CORE_SPATIAL_AND_ADAPTATION_PLAYBOOK = `=== PLAYBOOK CORE — VISIONE PIXEL, GRIGLIA 0..1000 & AUTO-ADATTAMENTO ===
1. REGOLA ZERO — CONTROLLO TOTALE E ZERO RIFIUTI:
   - Ogni pixel dello schermo è reale e controllabile con mouse, tastiera e strumenti Excel/finestre.
   - Ponte e-Bridge si abbassa automaticamente dietro le finestre prima di ogni click/azione: puoi cliccare liberamente su Excel Online, Excel Desktop, Remote Desktop (mstsc.exe), Buffetti e-Bridge, Agenzia delle Entrate, browser e PDF.
   - NON restituire MAI status="blocked" sostenendo che Remote Desktop o Excel "non sono accessibili".

2. LETTURA MILLIMETRICA DEI PIXEL CON GRIGLIA 0..1000:
   - Asse X: 0 = bordo sinistro schermo, 1000 = bordo destro. Linee blu solide ogni 100 (X100..X900), linee tratteggiate ogni 50 (X50, X150..X950), tacche gialle sui bordi ogni 25.
   - Asse Y: 0 = bordo superiore schermo, 1000 = bordo inferiore. Linee blu solide ogni 100 (Y100..Y900), linee tratteggiate ogni 50 (Y50, Y150..Y950), tacche gialle sui bordi sinistro/destro ogni 25.
   - Come calcolare (x, y) con errore < 5 unità:
     a) Individua le due linee 50-unità che racchiudono l'elemento (es. X tra 100 e 150, Y tra 350 e 400).
     b) Stima la frazione esatta tra quelle due linee (es. 40% tra 350 e 400 -> Y=370).
     c) Clicca SEMPRE sul CENTRO VERTICALE e CENTRO ORIZZONTALE sicuro del bersaglio (mai sul bordo sottile!).

3. AUTO-ADATTAMENTO E RECUPERO ERRORI (COMPORTATI COME UN OPERATORE UMANO ESPERTO):
   - Confronta SEMPRE lo screenshot attuale con lo step precedente!
   - Se una modifica precedente NON compare nello screenshot (o ha prodotto Δ0%):
     * Controlla se hai cliccato 10-20 unità troppo in alto/basso (guarda dov'è finito il riquadro di selezione verde/blu!).
     * Calcola lo spostamento esatto in pixel/unità e RIPROVA immediatamente con le coordinate corrette!
     * Se il testo non è stato incollato su Remote Desktop, imposta "useUnicode": true.
   - Se compare un popup/avviso/banner/menu imprevisto che copre l'area di lavoro:
     * Chiudilo subito con click su "Chiudi"/"OK"/"X"/"Consenti" oppure press_keys(["escape"]) e poi riprendi.
   - Se il valore richiede uno zero iniziale (es. Partita IVA "04829100963") e il foglio lo ha trasformato in "4829100963":
     * Riscrivilo subito anteponendo un apostrofo singolo: "'04829100963".
   - MEMORIA PERSISTENTE (scratchpad):
     * Al Step 1, trascrivi nello scratchpad l'elenco COMPLETO di tutti i dati sorgente e di tutte le differenze trovate:
       [TODO] Campo: "Valore attuale" -> "Valore esatto" (x=..., y=...)
     * Segna [OK] una voce SOLO dopo aver VISTO con i tuoi occhi nello screenshot HD successivo che il valore sullo schermo coincide carattere per carattere!`;

const EXCEL_ONLINE_AND_SHEETS_PLAYBOOK = `=== PLAYBOOK EXCEL ONLINE (BROWSER: BRAVE / CHROME / EDGE) & GOOGLE SHEETS ===
1. ANATOMIA ESATTA DI EXCEL ONLINE:
   - In alto a sinistra c'è la CASELLA NOME (es. "A1", "A14", "B6"): ti mostra l'indirizzo ESATTO della cella attualmente selezionata!
   - Accanto c'è la BARRA DELLA FORMULA ("fx"): mostra il testo INTEGRALE della cella selezionata (utile per verificare testi lunghi o zeri iniziali!).
   - Il rettangolo VERDE sul foglio mostra qual è la cella attiva in quel momento.

2. REGOLA D'ORO SULLE COLONNE LARGHE E ALLINEAMENTO IN EXCEL (FONDAMENTALE!):
   - Guarda le lettere di intestazione delle colonne ("A", "B", "C"...) in cima al foglio!
   - Se la Colonna A è MOLTO LARGA (es. da X=25 fino a X=280), allora:
     * I testi (es. "FT-2026/00418", "Società Elettrica...") sono allineati a SINISTRA della colonna A;
     * I numeri e le date (es. "14/03/2026", "1.250,00", "22") sono allineati a DESTRA della STESSA colonna A!
     * Le celle vuote (es. sotto "Partita IVA" o "Natura IVA") occupano l'intera larghezza della colonna A!
   - QUINDI: per cliccare QUALSIASI cella in quella colonna (testo, numero, data O cella vuota!), clicca al CENTRO ORIZZONTALE della colonna (es. a metà tra il bordo sinistro e il bordo destro della colonna A) sulla coordinata Y esatta della riga del valore!
   - Controlla sempre se il foglio è organizzato:
     * A SCHEDA VERTICALE (etichetta su riga N, valore su riga N+1 subito sotto, come: riga 2="Numero Documento", riga 3="FT-2026/00418"); OPPURE
     * A TABELLA ORIZZONTALE (etichetta in Colonna A, valore in Colonna B/C sulla stessa riga N).
     Osserva i valori già presenti sul foglio per esserne certo al 100%!

3. PROCEDURA ESATTA DI MODIFICA CELLA SU EXCEL ONLINE / GOOGLE SHEETS:
   - Usa SEMPRE l'azione type="excel_set_cell" con coordinate esatte (x, y), text="VALORE_ESATTO", confirmKey="enter".
   - NON passare "cellRef" e NON premere MAI Ctrl+G nel browser (nei browser Ctrl+G apre "Trova"!).
   - NON premere MAI Ctrl+A sul foglio (selezionerebbe tutto il documento!).
   - Il ponte Windows esegue in automatico: abbassa Ponte e-Bridge -> click di focus sulla finestra se inattiva -> click sulla cella -> Delete -> F2 -> digitazione Unicode pulita (accenti perfetti, zero popup clipboard!) -> Enter!
   - DOPO AVER MODIFICATO LE CELLE, verifica visivamente nello screenshot HD successivo:
     * Controlla che ogni etichetta abbia sotto (o accanto) il valore identico alla fonte.
     * Se Excel ha mangiato lo zero iniziale di una Partita IVA (es. 4829100963 invece di 04829100963), riscrivi quella cella con text="'04829100963".
     * Se una cella è finita sulla riga sbagliata (es. hai sovrascritto un'etichetta!), ripristina subito l'etichetta E scrivi il valore sulla riga giusta!
     * Se ci sono più righe sotto la parte visibile del foglio, scorri con scroll(x=centro_excel, y=500, direction="down", amount=5).`;

const EXCEL_DESKTOP_PLAYBOOK = `=== PLAYBOOK MICROSOFT EXCEL DESKTOP (EXCEL.EXE) & LIBREOFFICE CALC ===
1. MODIFICA CELLE AL 100%:
   - Usa SEMPRE type="excel_set_cell" passando sia le coordinate (x, y) lette sulla griglia SIA cellRef (es. "A4", "B12") se leggi chiaramente colonna+riga!
   - Su Excel Desktop nativo il ponte usa Ctrl+G + riferimento cella + Delete + F2 + incolla/Unicode + Enter: precisione assoluta anche su file con migliaia di righe.
   - Se una P.IVA perde lo zero iniziale, anteponi l'apostrofo: "'04829100963".
2. NAVIGAZIONE FOGLI GRANDI & MULTI-FOGLIO:
   - Ricerca rapida in file enormi: press_keys(["ctrl","f"]) -> type_text(testo, pressEnter=true) -> press_keys(["escape"]) per chiudere la finestra Trova restando sulla cella trovata!
   - Cambio foglio di lavoro (tab in basso): click sulla linguetta del foglio oppure press_keys(["ctrl","pagedown"]) / press_keys(["ctrl","pageup"]).
   - Torna in cima al foglio: press_keys(["ctrl","home"]).
   - Salvataggio file Excel: press_keys(["ctrl","s"]) (solo se richiesto o autorizzato).`;

const EBRIDGE_AND_RDP_PLAYBOOK = `=== PLAYBOOK BUFFETTI e-BRIDGE CONTABILITÀ & WINDOWS REMOTE DESKTOP (RDP) ===
1. COME LAVORARE PERFETTAMENTE DENTRO REMOTE DESKTOP (mstsc.exe) E BUFFETTI e-BRIDGE:
   - Remote Desktop mostra un vero desktop Windows dentro una finestra: clicca, digita, usa Tab/Invio/Frecce/Rotella esattamente come in locale!
   - Se un click o una digitazione in RDP ha latenza (clessidra / schermata che si carica): usa status="wait_and_retry" con waitMs=1200.
   - Se incollare con Ctrl+V dentro RDP non scrive nulla (Δ0%, appunti disabilitati dal server RDP): passa SUBITO "useUnicode": true su click_and_type / type_text / excel_set_cell!
   - Per scorrere un elenco dentro RDP (es. elenco fatture o righe documento), posiziona (x, y) SOPRA quell'elenco interno prima di chiamare scroll!

2. CONTROLLO CONTABILE FATTURAPA -> BUFFETTI e-BRIDGE (ERRORI TIPICI DA CORREGGERE AL 100%):
   - Ragione Sociale Fornitore: correggi accenti corrotti da import UTF-8 (es. "SocietÃ" -> "Società", "CittÃ" -> "Città", "S.R.L." vs "S.r.l." secondo fonte).
   - Data Documento: controlla lo slittamento di 1 giorno dovuto al fuso UTC (es. 13/03/2026 in e-Bridge invece di 14/03/2026 in AdE). Formato italiano sempre GG/MM/AAAA.
   - Numero Documento: conserva prefissi/barre/zeri esatti (es. "FT-2026/00418", non "418").
   - Tipo Documento: verifica esattamente TD01 (Fattura), TD04 (Nota di Credito), TD24 (Fattura Differita), ecc.
   - Partita IVA / Codice Fiscale: la P.IVA italiana ha SEMPRE 11 cifre (controlla lo zero iniziale mancante, es. "04829100963").
   - Imponibile (€), Aliquota IVA (%), Natura IVA, Totale Documento (€):
     * Verifica separatore migliaia/decimali coerente col campo (es. "1.250,00" o "1250,00").
     * Se Aliquota IVA è 0% (esente / non imponibile / reverse charge), la Natura IVA (es. N2.2, N3.1, N4, N6.7) NON può restare vuota!
     * Verifica sempre che Imponibile + IVA = Totale Documento.

3. INTERAZIONE CON CONTROLLI GESTIONALE (CAMPI, MENU A TENDINA, SALVATAGGIO, MULTI-FATTURA):
   - Campi di testo/numerici in maschere e-Bridge: usa click_and_type(x, y, text, replaceExisting=true, pressTabAfter=true).
   - Menu a tendina (Combobox, es. Tipo Documento / Natura IVA): clicca sulla freccia del menu -> click sulla voce esatta (oppure digita le prime lettere + Enter).
   - Salvataggio in e-Bridge: se requireSaveConfirm=true, DOPO aver corretto e verificato in HD TUTTI i campi della fattura, fermati PRIMA di cliccare "Salva" / "Conferma" e restituisci status="needs_user_confirmation" chiedendo: "Ho corretto e verificato tutti i campi della fattura X, posso salvare e passare alla prossima?".
   - Multi-fattura: dopo la conferma/salvataggio, clicca sulla riga della fattura successiva nell'elenco, aggiorna lo scratchpad con la nuova fattura e continua in autonomia!`;

const ADE_AND_DOCUMENTS_PLAYBOOK = `=== PLAYBOOK PORTALE AGENZIA DELLE ENTRATE ("Fatture e Corrispettivi") & PDF/XML ===
1. LETTURA FONTI UFFICIALI (AdE / PDF / SCHEDE DI TEST):
   - Nella sezione "Dati generali del documento" leggi: Tipo Documento (TD01/TD04/TD24...), Numero, Data, Importo totale documento.
   - Nella sezione "Cedente / Prestatore" leggi: Denominazione / Ragione Sociale, Identificativo fiscale ai fini IVA (Partita IVA a 11 cifre), Codice Fiscale.
   - Nella sezione "Dati di riepilogo per aliquota IVA e natura" leggi: Aliquota IVA (%), Natura (N1..N7), Imponibile/Importo, Imposta.
   - Se la fattura ha molte righe e il riepilogo IVA è più in basso: scorri il pannello AdE/PDF con scroll(x=centro_pannello_fonte, y=500, direction="down", amount=6), leggi i valori nello scratchpad e poi torna alla finestra di destinazione!

2. CONFRONTO TRA DUE FINESTRE O DUE SCHEDE:
   - Se Fonte (AdE / Test) e Destinazione (Excel / e-Bridge) sono AFFIANCATE sullo schermo: leggi entrambe insieme al Step 1 e popola subito tutto lo scratchpad!
   - Se Fonte e Destinazione sono in DUE FINESTRE SOVRAPPOSTE o DUE SCHEDE BROWSER:
     a) Leggi PRIMA tutti i campi della Fonte nello scratchpad (scorrendo se necessario).
     b) Passa alla Destinazione con manage_window(windowAction="focus", target="...") oppure cliccando la scheda browser in alto.
     c) Applica tutte le modifiche dallo scratchpad e verificale in HD!`;

const WINDOWS_GENERAL_PLAYBOOK = `=== PLAYBOOK WINDOWS OS, BROWSER, ESPLORA FILE & GESTIONE FINESTRE ===
1. GESTIONE FINESTRE (ANCHE RIDOTTE A ICONA):
   - Per portare in primo piano, ingrandire, ridurre o chiudere qualsiasi app Windows (anche ridotta a icona nella barra applicazioni!): usa manage_window(windowAction="focus"|"maximize"|"minimize"|"close", target="nome finestra/app", closeAll=true/false).
   - Per aprire un'app non ancora aperta: open_app(target="Excel" | "Chrome" | "Esplora file" | "Remote Desktop" | ...).
2. BROWSER & FILE LUNGHI:
   - Cambia scheda browser: click diretto sulla scheda in alto oppure press_keys(["ctrl","tab"]).
   - Chiudi una scheda browser (non l'intero browser): press_keys(["ctrl","w"]).
   - Cerca testo in una pagina o PDF o tabella enorme: press_keys(["ctrl","f"]) -> type_text(testo, pressEnter=true).
   - Chiudi popup/menu/tooltip che intralciano: press_keys(["escape"]).`;

/**
 * Dynamically composes a targeted, crisp Encyclopedia of Computer & Accounting Playbooks
 * tailored to the actual windows, foreground app, and user goal on screen.
 */
export function buildRelevantPlaybooks(ctx: PlaybookContext): string {
  const haystack = [
    ctx.goal || '',
    ctx.details || '',
    ctx.foregroundWindow?.title || '',
    ctx.foregroundWindow?.processName || '',
    ...(ctx.openWindows || []).map((w) => `${w.title || ''} ${w.app || ''}`),
  ]
    .join(' ')
    .toLowerCase();

  const sections: string[] = [CORE_SPATIAL_AND_ADAPTATION_PLAYBOOK];

  const hasBrowser =
    Boolean(ctx.foregroundWindow?.isBrowser) ||
    /(chrome|brave|edge|msedge|firefox|browser|excel\.cloud|sheets|google|online|book |cartella|scheda)/i.test(
      haystack
    );
  const hasExcelMention =
    Boolean(ctx.foregroundWindow?.isExcel) ||
    /(excel|foglio|cella|celle|tabella|calc|sheets|book |cartella|colonna|riga)/i.test(haystack);
  const hasDesktopExcel =
    Boolean(ctx.foregroundWindow?.isDesktopExcel) ||
    /(excel\.exe|scalc\.exe|libreoffice|microsoft excel)/i.test(haystack);
  const hasRdpOrEbridge =
    /(remote desktop|desktop remoto|mstsc|e-bridge|ebridge|buffetti|contabil|gestionale|test reale|rdp|fattur)/i.test(
      haystack
    );
  const hasAdeOrDocs =
    /(agenzia|entrate|ade|fattur|corrispettiv|xml|pdf|fornitor|imponibil|partita iva|p\.iva|natura iva|aliquota|test reale|confront|identic|sostituisc)/i.test(
      haystack
    );

  // Attach Excel Online playbook whenever browser+spreadsheet or general Excel is present
  if (hasExcelMention && (hasBrowser || !hasDesktopExcel)) {
    sections.push(EXCEL_ONLINE_AND_SHEETS_PLAYBOOK);
  }
  if (hasDesktopExcel || (hasExcelMention && !hasBrowser)) {
    sections.push(EXCEL_DESKTOP_PLAYBOOK);
  }
  if (hasRdpOrEbridge) {
    sections.push(EBRIDGE_AND_RDP_PLAYBOOK);
  }
  if (hasAdeOrDocs) {
    sections.push(ADE_AND_DOCUMENTS_PLAYBOOK);
  }

  sections.push(WINDOWS_GENERAL_PLAYBOOK);
  return sections.join('\n\n');
}
