import type { AgentQueueItem } from './agentSkills.ts';
import { normalizeLabel, valuesMatch, type WindowField } from './fieldMap.ts';

/** Explicit batch orders only. A question, a single invoice or a negative instruction is not a batch. */
export function isInvoiceBatchOrder(text: string): boolean {
  const cmd = normalizeLabel(text);
  return !/\b(non|come|potresti spiegare|spiega|mostra|simula|test)\b/.test(cmd) &&
    /^(?:(?:ok|ora|per favore|puoi) )*(?:(?:inizia|comincia|continua) a )?(?:fare|fai|elabora(?:re)?|lavora(?:re)?|carica(?:re)?|correggi|correggere|registra(?:re)?) (?:tutte )?le fatture(?: (?:in|su|con) (?:e bridge|ebridge))?$/.test(cmd);
}

/** Use the entire checkpoint as the ledger. AI responses can contain just one page or one change. */
export function mergeInvoiceQueue(current: AgentQueueItem[], updates: AgentQueueItem[]): AgentQueueItem[] {
  const before = new Map(current.map(q => [q.id, q]));
  const ledger = new Map(before);
  for (const q of updates) {
    if (!q.id?.trim() || !q.name?.trim()) continue;
    const prev = ledger.get(q.id);
    if (prev?.status === 'done') continue;
    // A final result belongs to a document that was open at the beginning of this observation.
    if (q.status === 'done' && (before.get(q.id)?.status !== 'active' || !q.note?.trim())) {
      if (!prev) ledger.set(q.id, { ...q, status: 'pending', note: '' });
      continue;
    }
    ledger.set(q.id, { ...prev, ...q });
  }
  return [...ledger.values()];
}

export function invoiceQueuePage(queue: AgentQueueItem[]): AgentQueueItem[] {
  // Always show active work first even when there are hundreds of completed entries.
  return [...queue.filter(q => q.status === 'active'), ...queue.filter(q => q.status === 'pending'),
    ...queue.filter(q => q.status === 'failed'), ...queue.filter(q => q.status === 'done').slice(-8)].slice(0, 40);
}

export interface XmlInvoiceHeader {
  numero: string;
  data: string;
  cedentePartitaIVA: string;
  cessionarioPartitaIVA: string;
  tipoDocumento: string;
  importoTotaleDocumento: string;
  riepiloghiIVA: Array<{ aliquotaIVA: string; natura: string; imponibile: string; imposta: string }>;
}

/** Exact label matches only. Repeated/ambiguous rows require reading the detail screen. */
export function compareXmlInvoice(source: XmlInvoiceHeader, fields: WindowField[]): string {
  const lines: string[] = [];
  function compare(label: string, aliases: string[], expected: string, kind: 'text' | 'date' | 'amount' = 'text') {
    const matches = fields.filter(f => aliases.includes(normalizeLabel(f.label)));
    if (!expected || matches.length !== 1) {
      lines.push('DA VERIFICARE ' + label + ' (dato assente o campo ambiguo)');
      return false;
    }
    const field = matches[0];
    const actual = field.value.trim();
    const equal = kind === 'amount' ? amountMatches(expected, actual)
      : kind === 'date' ? valuesMatch(expected, actual) : expected.trim() === actual;
    lines.push(equal ? 'OK ' + label : 'DIFF ' + label + ': XML=' + JSON.stringify(expected) +
      ' | maschera=' + JSON.stringify(actual) + ' @' + field.x + ',' + field.y);
    return equal;
  }
  const numberOk = compare('Numero documento', ['numero fattura', 'numero documento', 'n documento', 'n fattura'], source.numero);
  const dateOk = compare('Data documento', ['data documento', 'data fattura'], source.data, 'date');
  const supplierOk = compare('P.IVA cedente', ['p iva cedente', 'partita iva cedente', 'p iva fornitore', 'partita iva fornitore'], source.cedentePartitaIVA);
  if (!numberOk || !dateOk || !supplierOk) {
    return 'IDENTITÀ DA VERIFICARE: confronta i riferimenti e la ditta prima di modificare la scheda.\n' + lines.join('\n');
  }
  compare('Tipo documento', ['tipo documento', 'tipo fattura'], source.tipoDocumento);
  compare('Totale documento', ['totale documento', 'totale fattura', 'importo totale documento'], source.importoTotaleDocumento, 'amount');
  if (source.riepiloghiIVA.length === 1) {
    const row = source.riepiloghiIVA[0];
    compare('Imponibile', ['imponibile', 'imponibile iva'], row.imponibile, 'amount');
    compare('Imposta', ['imposta', 'imposta iva'], row.imposta, 'amount');
    compare('Aliquota IVA', ['aliquota iva', 'aliquota'], row.aliquotaIVA, 'amount');
    if (row.natura) compare('Natura', ['natura', 'natura iva'], row.natura);
  } else {
    lines.push('DA VERIFICARE: confronta il castelletto riga per riga per aliquota e natura.');
  }
  return 'Confronto dei campi riconosciuti. Verifica anche ditta, righe e altri campi nella maschera.\n' + lines.join('\n');
}

// FatturaPA is decimal with a dot. The form can use Italian thousands and decimal comma.
function amountMatches(xml: string, displayed: string): boolean {
  const raw = displayed.replace(/[€%\s]/g, '');
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(xml) || !/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$|^[+-]?\d+\.\d{1,2}$/.test(raw)) return false;
  const number = raw.includes(',') || /^[+-]?\d{1,3}(?:\.\d{3})+$/.test(raw)
    ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const canonical = (value: string) => {
    const [digits, fraction = ''] = value.replace(/^[+-]/, '').split('.');
    const result = (digits.replace(/^0+(?=\d)/, '') + '.' + fraction.replace(/0+$/, '')).replace(/\.$/, '');
    return value.startsWith('-') && result !== '0' ? '-' + result : result;
  };
  return canonical(xml) === canonical(number);
}

export const INVOICE_CYCLE_INSTRUCTIONS = `CICLO FATTURE
- Individua la fonte della ditta attiva (XML, foglio AdE o portale). Usa una voce per documento anche se è uno solo. ID stabile: IdSdI + corpo, altrimenti P.IVA cedente + numero + data. Mantieni lo stesso ID fra pagine. Emetti solo aggiornamenti. Prima di lavorare marca una voce active.
- Verifica delega/ditta ed esercizio. Cerca il documento prima dell'import per evitare doppioni. Se manca, individua nella versione installata la funzione di acquisizione fatture elettroniche, scegli acquisti/vendite e il file giusto; verifica l'anteprima, l'esito e riapri la registrazione. Anche l'import che registra richiede la modalità di salvataggio scelta.
- Percorso documentato Buffetti (da riscontrare nella versione installata): Collegamenti > Acquisizione da file XML > Acquisizione Fatture Passive oppure Attive > Importa cartelle. In RDP usa una cartella visibile dalla macchina remota (anche unità reindirizzata se già configurata). Seleziona soltanto il documento attivo. Controlla Dati di riepilogo per aliquota IVA e natura e Documento XML. Acquisisci XML può generare registrazioni: trattalo come salvataggio, poi controlla l'esito in Gestione Prima Nota (filtro Tipo di Contabilizzazione > Acquisizione file XML se disponibile). Fonte https://ilcentrofb.it/wp-content/uploads/2018/12/MANUALECONTABILITAXML.pdf pp. 4–13.
- Porta la maschera e-Bridge davanti. Con XML o .p7m usa compare_invoice(filePath, numero): confronta, corregge i campi certi e rilegge da solo (compare_invoice_xml confronta soltanto). Con un foglio/portale leggi i dati originali e confronta numero, data, soggetti, righe IVA e totale. Correggi solo difformità documentate. Conti, detraibilità e preferenze del cliente non si deducono. Se il singolo documento è ambiguo segna failed con il motivo e continua sugli altri.
- done su una voce solo DOPO la rilettura della stessa registrazione: in note indica il riscontro osservato del salvataggio o del confronto senza modifiche. Un clic o il solo cambio dei pixel non prova il salvataggio. Se l'esito è incerto cerca la registrazione prima di riprovare.
- Su qualsiasi azione che registra, salva o importa indica writesInvoice:true e chiudi lo step.
- Dopo l'ultima voce verifica paginazione/filtri della fonte; a fine lotto restituisci sourceEndEvidence col riscontro visibile (anche per elenco vuoto), finalAuditPassed:true e nessuna azione.`;
