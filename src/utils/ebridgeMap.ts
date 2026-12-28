// THE map of e-Bridge: one source for the automation (which screen is this, what to answer), for the AI prompt
// and for the linked notes in /mappa (npm run mappa, open the folder with Obsidian).
// No client data here: companies and their exceptions live in the user's own sheet.

export type NoteKind = 'passo' | 'schermata' | 'messaggio' | 'regola';

export interface MapNote {
  id: string;
  titolo: string;
  tipo: NoteKind;
  /** Texts that must ALL be on screen to recognise it. Order in the array = priority (what is in front first). */
  vedi?: string[];
  /** Messages only: what the automation answers by itself. */
  rispondi?: 'si' | 'chiudi' | 'aspetta' | 'ferma';
  testo: string[];
  link: string[];
}

/** Base rules of step 1. The Excel overrides them company by company. */
export const REGOLE_BASE = {
  intermediario: '1',
  causaleParcella: '2',
  conto: { numero: '44/15/1', nome: 'Prestazioni di servizi Italia' },
  contoCassa: { numero: '23/125/8', nome: 'Debiti verso cassa previdenza' },
  contoBollo: { numero: '47/5/9', nome: 'Rimborso spese bolli' },
};

export const EXCEL_AZIENDE = 'Ponte_Aziende.xlsx';

export const MAPPA: MapNote[] = [
  {
    id: 'tabellone', titolo: 'Prospetto IVA e ultimo controllo', tipo: 'regola',
    testo: [
      'Nel video, a 28:50, TABELLONE mostra trimestri, ultima fattura, data del documento, ultimo controllo, note e annotazioni.',
      'Scarica Ponte_Aziende.xlsx da Foglio aziende. Per ogni ditta compila Nominativi e Codice. Conserva numeri composti come 582/360A in testo.',
      'Con il comando "leggi il tabellone di" seguito da codice o nominativo leggi la riga del foglio collegato. Le note sono dati dello studio.',
      'Con “prepara il tabellone di” seguito dal codice, il ponte Windows legge prima nota e aggiorna il foglio Google collegato. Con il modello locale salva una copia nella cartella Download. Verifica gli eventuali salti in AdE.',
      'Nel modello, Automatizza = Sì include la ditta nelle richieste e nelle acquisizioni. Le altre righe restano consultabili. Colori e annotazioni non attribuiscono permessi.',
    ],
    link: ['aziende', 'buchi', 'copertura-video'],
  },
  {
    id: 'copertura-video', titolo: 'Prima parte della registrazione', tipo: 'regola',
    testo: [
      '03:20 selezione aziende nelle richieste massive. 10:00 attesa di elaborazione. Il motore seleziona le ditte riconosciute e attende il cambio di schermata.',
      '13:20 elenco XML delle fatture attive. 16:40 parcelle e note di credito. 20:00 immissione in prima nota. Conti, filiali e causali seguono le regole e le eccezioni aziendali della mappa.',
      '26:40 filtri della prima nota. Il comando “controlla i buchi di” confronta numero documento e protocollo. Un salto richiede riscontro in AdE.',
      '28:50 prospetto IVA. Il comando “leggi il tabellone di” consulta la riga aziendale. La data dell’ultimo controllo resta distinta dalla data della fattura.',
      'Da insegnare: gestione degli scarti AdE, verifica di una delega mancante e risoluzione delle numerazioni miste. Servono un esempio concluso e il risultato atteso per ciascun caso.',
      'Da verificare con lo studio: spiegazioni solo vocali, significato degli altri colori e colonne nascoste. La parte successiva del lavoro resta aperta.',
    ],
    link: ['passo-1-richieste', 'passo-2-acquisizione', 'passo-3-controllo', 'tabellone'],
  },
  {
    id: 'scaletta-verificata', titolo: 'Avvio e revisione della scaletta', tipo: 'regola',
    testo: [
      'Scaletta di oggi avvia richieste attive e acquisizione. Con conferma salvataggio disattivata il ponte prosegue sui casi verificati. Le righe Automatizza = Sì nel tabellone collegato definiscono le ditte da elaborare.',
      'Il ponte confronta finestra, posizione e bersaglio prima di inviare click, testo e scorciatoie. Prima di spuntare rilegge l’identità della riga. Una selezione incompleta del tabellone blocca l’invio.',
      'La conferma della prima nota richiede una nuova lettura di documento, protocollo, date, differenza e stato del pulsante.',
      'Prima di registrare, il ponte richiede numero documento e protocollo leggibili. Se la differenza, la data o il conto trasporto spiegano il blocco, indica il campo da controllare.',
      'Per un’anomalia senza una verifica già definita, l’IA riceve il ritaglio della finestra, il motivo del blocco e gli appunti pertinenti. Il suggerimento resta nel resoconto.',
      'La scaletta salva le segnalazioni su Google mentre continua i controlli in e-Bridge. A fine giro indica quante segnalazioni sono rimaste nel resoconto perché il salvataggio non è riuscito.',
    ],
    link: ['tabellone', 'passo-1-richieste', 'passo-2-acquisizione', 'copertura-video'],
  },
  {
    id: 'memoria-google', titolo: 'Tabellone e memoria in Google Sheets', tipo: 'regola',
    testo: [
      'Per attivare la scrittura, in Foglio aziende copia lo script con memoria. Nel Google Sheet apri Estensioni → Apps Script, aggiorna il codice ed esegui configuraPonte una volta. Aggiorna il deployment esistente con una nuova versione per conservare il collegamento.',
      'Aziende contiene la selezione Automatizza, le note dello studio, i conti, la filiale e il controllo dell’ultima fattura. La scaletta rilegge il foglio quando parte.',
      'Memoria Ponte conserva per codice gli appunti salvati dall’operatore, i controlli dal registro e i casi verificabili che il ponte ha lasciato in sospeso. Gli appunti più recenti compaiono nella consultazione della ditta.',
      'Le colonne Conto, Conto cassa, Conto trasporto, Filiale note di credito e Fermati governano le decisioni automatiche. La revisione IA usa le osservazioni come contesto e lascia all’operatore la correzione delle regole.',
      'Con il deployment con memoria, “prepara il tabellone di” aggiorna data e numero nel foglio online e registra i salti da verificare in AdE.',
    ],
    link: ['tabellone', 'scaletta-verificata', 'buchi'],
  },
  // ---- messages: always in front of everything else
  {
    id: 'attendere', titolo: 'Attendere prego', tipo: 'messaggio', vedi: ['ATTENDERE PREGO'], rispondi: 'aspetta',
    testo: ['e-Bridge sta lavorando. Non toccare niente finché il riquadro sparisce (l’invio delle richieste dura circa 70 secondi).'],
    link: ['pianificazione', 'acquisizione'],
  },
  {
    id: 'gia-contabilizzati', titolo: 'File già contabilizzati', tipo: 'messaggio', vedi: ['Messaggi di controllo', 'contabilizzati'], rispondi: 'chiudi',
    testo: ['Tutte le fatture di questa azienda sono già registrate: chiudi e passa alla prossima.'],
    link: ['acquisizione'],
  },
  {
    id: 'ripristino', titolo: 'Conferma ripristino dati', tipo: 'messaggio', vedi: ['verranno ripristinate', 'Si vuole proseguire'], rispondi: 'si',
    testo: ['Esce dopo "Ripristina dati". Rispondi Sì (il pulsante già pronto è No).'],
    link: ['note-di-credito'],
  },
  {
    id: 'progressione', titolo: 'Progressione non sequenziale', tipo: 'messaggio', vedi: ['progressione dei documenti', 'Si vuole proseguire'], rispondi: 'si',
    testo: ['Esce dopo "Acquisisci XML" se i numeri non sono in fila. Rispondi Sì; i numeri che mancano vanno poi cercati.'],
    link: ['acquisizione', 'buchi'],
  },
  {
    id: 'cassa-non-concorre', titolo: 'Codice IVA e cassa previdenza', tipo: 'messaggio', vedi: ['non concorre al calcolo della cassa', 'Si vuole proseguire'], rispondi: 'si',
    testo: ['Esce quando metti il codice 22 sulla riga della cassa previdenza. Rispondi Sì.'],
    link: ['codici-iva-conti'],
  },
  {
    id: 'finestra-da-chiudere', titolo: 'Uscire prima dalla manutenzione', tipo: 'messaggio', vedi: ['Uscire prima dalla'], rispondi: 'ferma',
    testo: ['Un’altra finestra di e-Bridge è rimasta aperta (di solito "Gestione richieste ADE"): chiudila e ripeti.'],
    link: ['gestione-richieste'],
  },
  {
    id: 'uscita-senza-salvare', titolo: 'Uscire senza salvare', tipo: 'messaggio', vedi: ['dati risultano variati'], rispondi: 'ferma',
    testo: ['Esce chiudendo una fattura modificata con la X. Sì = butta le modifiche. Decide sempre una persona.'],
    link: ['prima-nota'],
  },
  {
    id: 'domanda-nuova', titolo: 'Domanda mai vista', tipo: 'messaggio', vedi: ['Si vuole proseguire'], rispondi: 'ferma',
    testo: ['Una domanda che non è in questa mappa: non rispondere a caso, fermati e chiedi. Poi va aggiunta qui.'],
    link: ['indice'],
  },
  // ---- windows, the one in front first
  {
    id: 'lista-iva', titolo: 'Lista codici IVA', tipo: 'schermata', vedi: ['Lista analitica codici IVA'],
    testo: ['Scrivi il codice in "Ricerca per", scegli la riga con quel codice, Conferma.'],
    link: ['codici-iva-conti'],
  },
  {
    id: 'lista-conti', titolo: 'Lista conti', tipo: 'schermata', vedi: ['Lista analitica conti'],
    testo: ['I conti preferiti (stella) sono in alto. Scegli la riga del conto, Conferma. I conti della cassa sono nel gruppo Passivo.'],
    link: ['codici-iva-conti', 'conto-del-cliente'],
  },
  {
    id: 'codici-iva-conti', titolo: 'Codici IVA e conti in blocco', tipo: 'schermata', vedi: ['Associazione massiva codici IVA'],
    testo: [
      'Il codice IVA è uguale all’aliquota: 22 → codice 22. Vale anche per la cassa previdenza (da 308 a 22), "sia che c’era, sia che non c’era".',
      `Conto vuoto (triangolo giallo) su parcelle: ${REGOLE_BASE.conto.numero} ${REGOLE_BASE.conto.nome}. Cassa: ${REGOLE_BASE.contoCassa.numero} ${REGOLE_BASE.contoCassa.nome}.`,
      'Conto diverso per una società: colonna "Conto" del foglio aziende.',
      'Le righe fuori campo IVA già compilate non si toccano.',
    ],
    link: ['lista-iva', 'lista-conti', 'cassa-non-concorre', 'aziende'],
  },
  {
    id: 'dati-registrazione', titolo: 'Impostazione dati registrazioni', tipo: 'schermata', vedi: ['Impostazione dati registrazioni'],
    testo: [
      `Causale: spunta "Modifica causale", codice ${REGOLE_BASE.causaleParcella}, Tab, Conferma.`,
      'Data: spunta "Modifica data registrazione", scegli "Uguale alla data del documento", Conferma.',
      'Dopo Conferma le spunte spariscono: prima del passo dopo premi di nuovo Seleziona.',
    ],
    link: ['causale', 'data-registrazione'],
  },
  {
    id: 'prima-nota', titolo: 'Immissione prima nota', tipo: 'schermata', vedi: ['Immissione prima nota', 'Data registrazione', 'Totale documento'],
    testo: [
      'Si apre una volta per ogni fattura. Conferma apre da sola la successiva.',
      'Conferma solo se: Differenza 0,00; data registrazione = data documento; nessun messaggio bloccante; pulsante non rosso.',
      'Leggi la descrizione nel "Documento XML": vedi [[spese-nella-descrizione]] e [[conto-del-cliente]].',
      'Uscire senza salvare: X, poi Sì a "Si desidera uscire senza salvare?".',
    ],
    link: ['spese-nella-descrizione', 'conto-del-cliente', 'acquisizione'],
  },
  {
    id: 'selezione-aziende', titolo: 'Selezione aziende', tipo: 'schermata', vedi: ['Selezione aziende', 'Deseleziona tutte'],
    testo: [
      'Si spuntano solo le aziende del foglio aziende. Frecce per muoversi, Spazio per spuntare: niente mouse.',
      'Alla fine "Numero aziende selezionate" deve essere uguale al numero di quelle spuntate, poi Conferma.',
    ],
    link: ['aziende', 'pianificazione'],
  },
  {
    id: 'pianificazione', titolo: 'Pianificazione richieste', tipo: 'schermata', vedi: ['Pianificazione richieste', 'Dati Intermediario'],
    testo: [
      `Modalità Manuale, Intermediario ${REGOLE_BASE.intermediario}, spunta Fatture attive.`,
      'Dal = primo giorno del trimestre, Al = oggi, Data Documento. Le date si scrivono di fila (01102026) e poi Tab.',
      'Aggiungi aziende, poi Conferma e aspetta.',
    ],
    link: ['selezione-aziende', 'attendere'],
  },
  {
    id: 'acquisizione', titolo: 'Acquisizione fatture attive', tipo: 'schermata', vedi: ['Acquisizione fatture attive da file', 'Elenco aziende'],
    testo: [
      'A sinistra le aziende con fatture arrivate. Si lavorano solo quelle del foglio aziende; "N. File 0" = niente da fare.',
      'Ordine dei lavori: causale → note di credito → data → codici IVA e conti → controllo → Acquisisci XML.',
      'Pulsante "Acquisisci XML": rosso = c’è un errore, giallo = solo avvisi, verde = a posto. Il motivo è in "Anomalie documento".',
    ],
    link: ['causale', 'note-di-credito', 'data-registrazione', 'codici-iva-conti', 'prima-nota', 'progressione', 'gia-contabilizzati'],
  },
  {
    id: 'lista-aziende', titolo: 'Lista aziende contabilità', tipo: 'schermata', vedi: ['Lista Aziende Contabilità', 'Ricerca'],
    testo: ['Scrivi il codice in "Ricerca", poi doppio clic sulla riga con quel codice.'],
    link: ['filtri-prima-nota', 'aziende'],
  },
  {
    id: 'filtri-prima-nota', titolo: 'Filtri della prima nota', tipo: 'schermata', vedi: ['Selezione filtri', 'Filtra per'],
    testo: ['Solo tastiera: R, Tab, anno, Tab, mese in numero, Tab, 2 (Registro IVA Vendite), Tab. Poi Applica.', 'La filiale resta 1: le note di credito stanno in un’altra.'],
    link: ['lista-prima-nota'],
  },
  {
    id: 'lista-prima-nota', titolo: 'Variazione prima nota', tipo: 'schermata', vedi: ['Variazione Prima Nota', 'Aggiorna visualizzazione'],
    testo: ['Elenco delle fatture registrate. Percorso: Prima Nota → Gestione Prima Nota → [[lista-aziende]] → [[filtri-prima-nota]] → Applica.', 'I mesi si cambiano con i pulsanti Gen … Dic in alto.'],
    link: ['buchi'],
  },
  {
    id: 'gestione-richieste', titolo: 'Gestione richieste ADE', tipo: 'schermata', vedi: ['Gestione richieste massive', 'Inserimento richieste'],
    testo: ['Premi "Inserimento richieste".'],
    link: ['pianificazione'],
  },
  {
    id: 'contabilita', titolo: 'Contabilità', tipo: 'schermata', vedi: ['Attività periodiche', 'Gestione Contabile'],
    testo: ['Tutto parte dal menu Collegamenti → Acquisizione da file XML → "Richieste massive FE/COR" oppure "Acquisizione Fatture Attive".'],
    link: ['gestione-richieste', 'acquisizione', 'lista-prima-nota'],
  },
  {
    id: 'home', titolo: 'e-Bridge, finestra iniziale', tipo: 'schermata', vedi: ['Linea Dichiarativi', 'Parcellazione'],
    testo: ['Doppio clic sulla prima icona "Contabilità".'],
    link: ['contabilita'],
  },
  // ---- daily order of work
  {
    id: 'passo-1-richieste', titolo: 'Passo 1 · Chiedere le fatture ad AdE', tipo: 'passo',
    testo: ['Contabilità → Richieste massive → Manuale, fatture attive, date → spunta le aziende → Conferma.', 'Ordine a voce: "fai le richieste".'],
    link: ['contabilita', 'gestione-richieste', 'pianificazione', 'selezione-aziende', 'passo-2-acquisizione'],
  },
  {
    id: 'passo-2-acquisizione', titolo: 'Passo 2 · Sistemare e registrare le fatture', tipo: 'passo',
    testo: ['Per ogni azienda: apri, sistema in blocco, acquisisci, conferma una fattura alla volta, cambia azienda. Finito l’elenco, finito il lavoro.', 'Ordine a voce: "registra le fatture di vendita".'],
    link: ['acquisizione', 'prima-nota', 'passo-3-controllo'],
  },
  {
    id: 'passo-3-controllo', titolo: 'Passo 3 · Cercare i buchi', tipo: 'passo',
    testo: ['L’app apre da sola la prima nota dell’azienda e cerca i numeri di fattura che mancano.', 'Ordine a voce: "controlla i buchi di" e il codice o il nome.', 'Un’azienda alla volta: per cambiarla chiudi la finestra Contabilità.'],
    link: ['lista-aziende', 'lista-prima-nota', 'buchi'],
  },
  // ---- rules
  {
    id: 'aziende', titolo: 'Aziende e loro eccezioni', tipo: 'regola',
    testo: [
      `L’elenco sta nel foglio Google collegato (pulsante "Foglio aziende"), riletto a ogni avvio. Senza collegamento: file ${EXCEL_AZIENDE} sul Desktop. Una riga per azienda: Codice, Ragione sociale, Partita IVA.`,
      'Eccezioni di una sola azienda: colonne Conto, Nome conto, Conto cassa, Nome conto cassa, Conto trasporto, Filiale note di credito. Vuoto = regola normale.',
      'Fermati = si: l’app prepara tutto ma non registra, tocca a te.',
      'Azienda non in elenco: l’app non la tocca.',
    ],
    link: ['selezione-aziende', 'codici-iva-conti'],
  },
  {
    id: 'causale', titolo: 'Causale delle parcelle', tipo: 'regola',
    testo: [
      `Se la causale è "0001 - EMESSA PARCELLA" → sempre ${REGOLE_BASE.causaleParcella} (vendita incassata).`,
      'Se è "FATTURA DI VENDITA" → non cambiare niente.',
      'Parcelle e fatture di vendita mischiate nella stessa azienda → fermati e chiedi.',
    ],
    link: ['dati-registrazione', 'note-di-credito'],
  },
  {
    id: 'note-di-credito', titolo: 'Note di credito (TD04)', tipo: 'regola',
    testo: [
      'Cambiando la causale in blocco diventano rosse: spunta solo quelle (ordina per Causale, vengono in alto) → Ripristina dati → Sì.',
      'Hanno una numerazione loro: vanno in un’altra filiale (Dati registr. → Modifica attività e filiale).',
      'Filiale mancante: Dati Azienda → Variazione parametri azienda → attività → Aggiungi filiale "Note di credito" (il numero lo dà e-Bridge).',
      'L’app prova le filiali da 2 a 5 e prende quella con "credito" nel nome. Se il nome è un altro: numero nella colonna "Filiale note di credito" del foglio.',
      'Se la filiale non c’è l’app si ferma: crearla tocca a una persona.',
    ],
    link: ['ripristino', 'numerazioni', 'dati-registrazione'],
  },
  {
    id: 'numerazioni', titolo: 'Numerazioni diverse', tipo: 'regola',
    testo: ['1, 2, 3 e 1A, 2A, 3A nella stessa azienda sono due numerazioni: vanno in filiali separate. L’app si ferma e lo dice.'],
    link: ['note-di-credito'],
  },
  {
    id: 'data-registrazione', titolo: 'Data di registrazione', tipo: 'regola',
    testo: ['Sempre, a prescindere: data registrazione uguale alla data del documento. Una fattura arrivata tardi prenderebbe la data dell’ultima registrata.'],
    link: ['dati-registrazione'],
  },
  {
    id: 'spese-nella-descrizione', titolo: 'Bollo, trasporto e altre spese', tipo: 'regola',
    testo: [
      'Bollo in descrizione (2,00 €): aggiungi una riga da 2,00 sul conto 47/5/9 Rimborso spese bolli e togli 2,00 dalla prima riga. Il totale non cambia, Differenza resta 0,00.',
      'Spese di trasporto: stessa cosa, sul conto scritto nella colonna "Conto trasporto" del foglio aziende. Colonna vuota = si ferma.',
      'Spese anticipate: conto 44/15/5001.',
      'Bollo e trasporto li fa l’app, se l’importo è sulla stessa riga del testo. Poi rilegge tutto: se non torna si ferma, e niente è salvato.',
      'Spese anticipate, rimborsi, importi non chiari: l’app si ferma e lo dice.',
    ],
    link: ['prima-nota'],
  },
  {
    id: 'conto-del-cliente', titolo: 'Conto a parte per un cliente', tipo: 'regola',
    testo: ['Sotto le righe della fattura e-Bridge propone i conti già usati per quel cliente. Se ce n’è uno dedicato (es. sottoconto 5002) di solito è quello giusto: confronta con la descrizione.'],
    link: ['prima-nota', 'lista-conti'],
  },
  {
    id: 'buchi', titolo: 'Buchi nei numeri', tipo: 'regola',
    testo: [
      'Numero fattura e protocollo salgono insieme. Se la distanza tra i due aumenta, lì manca una fattura.',
      'Di ogni mese si guardano la prima e l’ultima pagina: distanza uguale = nessun buco, si passa al mese prima.',
      'Trovato il buco: guarda in Agenzia delle Entrate se è stata inviata e scrivilo nelle note.',
    ],
    link: ['lista-prima-nota', 'progressione'],
  },
];

export const noteById = (id: string) => MAPPA.find((n) => n.id === id);

export type EbridgeOrder = 'scaletta' | 'richieste' | 'acquisizione' | 'buchi' | 'tabellone' | 'prepara-tabellone';

/** Clear orders only: a question or "non fare..." starts nothing. */
export function parseEbridgeOrder(text: string): EbridgeOrder | null {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  if (/\b(non|come|cosa|perche|quando|spiega|mostra|simula|test)\b/.test(t)) return null;
  const said = (re: string) => new RegExp(`^(?:(?:ok|ora|adesso|per favore|puoi) )*${re}(?: (?:in|su|con|di) (?:e bridge|ebridge|oggi))*$`).test(t);
  if (said('(?:fai|fare|inizia|avvia|parti con|continua) (?:la scaletta|il lavoro di oggi|il passo (?:1|uno))')) return 'scaletta';
  if (said('(?:fai|fare|manda|invia|inserisci|avvia) (?:tutte )?(?:le )?richieste(?: massive)?(?: (?:ad ade|all agenzia delle entrate|delle fatture))?')) return 'richieste';
  if (said('(?:acquisisci|registra|sistema|carica|fai) (?:tutte )?(?:le )?fatture (?:attive|di vendita)') || said('acquisisci (?:tutte )?(?:le )?fatture')) return 'acquisizione';
  if (draftCompany(text)) return 'prepara-tabellone';
  if (tabelloneCompany(text)) return 'tabellone';
  return said(HOLES) || holesCompany(text) ? 'buchi' : null;
}

export function draftCompany(text: string): string {
  return text.toLowerCase().trim().match(/^(?:per favore )?prepara (?:il )?tabellone (?:di|per) (\d+)[.!]?$/)?.[1] || '';
}

export function tabelloneCompany(text: string): string {
  return text.toLowerCase().trim().match(/^(?:per favore )?(?:leggi|consulta|apri) (?:il )?tabellone (?:di|per) (.+?)[.!?]?$/i)?.[1]?.trim() || '';
}

const HOLES = '(?:controlla|cerca|trova) (?:i buchi|(?:le )?fatture mancanti|(?:i )?numeri mancanti)';
/** "controlla i buchi di Rossi" -> "rossi"; '' when no company is named. */
export function holesCompany(text: string): string {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const name = t.match(new RegExp(`^(?:(?:ok|ora|adesso|per favore|puoi) )*${HOLES} (?:di|del|dell|della|per) (?:(?:azienda|ditta|societa) )?(.+)$`))?.[1] || '';
  return /^(?:oggi|e ?bridge|favore)$/.test(name) ? '' : name;
}

/** Short version for the AI: it reviews and handles what the automation hands over. */
export function mapPrompt(): string {
  const rules = MAPPA.filter((n) => n.tipo === 'regola').map((n) => `- ${n.titolo}: ${n.testo.join(' ')}`);
  return `[SKILL: MAPPA e-BRIDGE, FATTURE DI VENDITA]\nOrdine: ${noteById('acquisizione')!.testo[1]}\n${rules.join('\n')}`;
}

const KIND_TITLE: Record<NoteKind, string> = { passo: 'Scaletta del giorno', schermata: 'Schermate', messaggio: 'Messaggi', regola: 'Regole ed eccezioni' };

/** file name -> Markdown. Links use the Obsidian [[note]] form. */
export function mapFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const kinds: NoteKind[] = ['passo', 'schermata', 'messaggio', 'regola'];
  files['indice.md'] = [
    '# Mappa di e-Bridge', '',
    'Generata da `src/utils/ebridgeMap.ts` con `npm run mappa`: non modificare a mano. Qui mai nomi o dati di clienti.', '',
    ...kinds.flatMap((k) => [`## ${KIND_TITLE[k]}`, ...MAPPA.filter((n) => n.tipo === k).map((n) => `- [[${n.id}]] ${n.titolo}`), '']),
  ].join('\n');
  const answers = { si: 'risponde Sì', chiudi: 'preme Chiudi', aspetta: 'aspetta', ferma: 'si ferma e chiede' };
  for (const n of MAPPA) {
    files[`${n.id}.md`] = [
      `# ${n.titolo}`, '', `Tipo: ${n.tipo} · [[indice]]`, '',
      ...(n.vedi ? [`**Se vede:** ${n.vedi.map((v) => `"${v}"`).join(' + ')}`, ''] : []),
      ...(n.rispondi ? [`**L’app:** ${answers[n.rispondi]}`, ''] : []),
      ...n.testo.map((t) => `- ${t}`), '',
      `Collegata a: ${n.link.map((l) => `[[${l}]]`).join(' · ')}`, '',
    ].join('\n');
  }
  return files;
}
