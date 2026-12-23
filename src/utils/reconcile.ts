// Invoice reconciliation in plain code: AdE invoice (XML/P7M or values read from the page) against the
// e-Bridge form that was just read. The model never compares digits: it gets a verdict and the exact
// corrections. Anything doubtful is reported, never corrected.
import { normalizeLabel, parseLooseDate, parseLooseNumber, sameFieldIn, valuesMatch, type WindowField } from './fieldMap';

export interface InvoiceVatRow {
  aliquota: number | null;
  natura: string;
  imponibile: number | null;
  imposta: number | null;
}

export interface InvoiceParty {
  nome: string;
  piva: string;
  cf: string;
}

export interface InvoiceExpected {
  tipo: string;
  numero: string;
  /** ISO yyyy-mm-dd */
  data: string;
  totale: number | null;
  cedente: InvoiceParty;
  cessionario: InvoiceParty;
  righe: InvoiceVatRow[];
}

export interface FieldFix {
  key: string;
  field: WindowField;
  before: string;
  /** Text to type, already in the format the form is using. */
  value: string;
}

export interface InvoiceReconciliation {
  /** 'no'/'incerto' means the form may show ANOTHER invoice: nothing may be corrected. */
  sameInvoice: 'si' | 'no' | 'incerto';
  matched: string[];
  fixes: FieldFix[];
  /** Different or doubtful, but not safe to type over automatically. */
  review: Array<{ key: string; expected: string; found: string; why: string }>;
  /** In the invoice, but no such field in the form that was read. */
  missing: Array<{ key: string; expected: string }>;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const euro = (n: number) => n.toFixed(2).replace('.', ',');
const str = (v: unknown) => String(v ?? '').trim();

/** Builds the expected invoice from the bridge's /files/read "fattura" object, or from values the model read on the AdE page. */
export function expectedFromFattura(raw: Record<string, unknown>): InvoiceExpected {
  const num = (v: unknown) => (str(v) ? parseLooseNumber(str(v)) : null);
  const righe = (Array.isArray(raw.riepiloghiIVA) ? (raw.riepiloghiIVA as Array<Record<string, unknown>>) : [])
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({
      aliquota: num(r.aliquotaIVA),
      natura: str(r.natura).toUpperCase(),
      imponibile: num(r.imponibile),
      imposta: num(r.imposta),
    }));
  const sum = righe.length && righe.every((r) => r.imponibile !== null)
    ? cents(righe.reduce((s, r) => s + (r.imponibile || 0) + (r.imposta || 0), 0))
    : null;
  return {
    tipo: str(raw.tipoDocumento).toUpperCase(),
    numero: str(raw.numero),
    data: parseLooseDate(str(raw.dataISO)) || parseLooseDate(str(raw.data)) || '',
    // ImportoTotaleDocumento is optional in FatturaPA: fall back to the VAT summary.
    totale: num(raw.importoTotaleDocumento) ?? sum,
    cedente: { nome: str(raw.cedenteDenominazione), piva: str(raw.cedentePartitaIVA), cf: str(raw.cedenteCodiceFiscale) },
    cessionario: {
      nome: str(raw.cessionarioDenominazione),
      piva: str(raw.cessionarioPartitaIVA),
      cf: str(raw.cessionarioCodiceFiscale),
    },
    righe,
  };
}

/** "FT 00104/2026" -> ["ft","104","2026"]. Separators are kept as splits: 1/10 must never equal 110. */
function numberTokens(s: string): string[] {
  return normalizeLabel(s).split(' ').filter(Boolean).map((t) => t.replace(/^0+(?=\d)/, ''));
}

export function invoiceNumbersCompare(expected: string, found: string): 'uguale' | 'parziale' | 'diverso' {
  const a = numberTokens(expected);
  const b = numberTokens(found);
  if (a.join('/') === b.join('/')) return 'uguale';
  if (!b.length) return 'diverso';
  // The program often stores only "104" of "104/2026": a doubt for a human, not a mistake to fix.
  const [small, big] = a.length <= b.length ? [a, b] : [b, a];
  return small.length < big.length && small.some((t) => /\d/.test(t)) && small.every((t) => big.includes(t)) ? 'parziale' : 'diverso';
}

const COMPANY_WORDS = /\b(s r l s?|srls?|s p a|spa|s n c|snc|s a s|sas|societa|soc|coop|cooperativa|unipersonale|ditta|di)\b/g;
function namesMatch(a: string, b: string): boolean {
  // "S.r.l." / "S. r. l." -> "Srl" first, or the dots split it into single letters.
  const clean = (s: string) => normalizeLabel(s.replace(/\b([a-z])\.\s?(?=[a-z]\b)/gi, '$1')).replace(COMPANY_WORDS, ' ').replace(/\s+/g, ' ').trim();
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return false;
  if (x === y || x.split(' ').sort().join(' ') === y.split(' ').sort().join(' ')) return true;
  // Truncated name in a short field.
  return Math.min(x.length, y.length) >= 10 && (x.startsWith(y) || y.startsWith(x));
}

// Strong labels say exactly what the field is. Weak ones ("Data", "Numero", "Totale") are often the
// registration date, the protocol number or the debit total: they can confirm, never be corrected.
const DOC = '(?: (?:del |della )?(?:documento|doc|fattura|fatt|ft))';
const LABELS: Record<string, { strong: RegExp; weak?: RegExp }> = {
  numero: { strong: new RegExp(`^(?:n|nr|num|numero)${DOC}$|^(?:documento|doc|fattura) (?:n|nr|num|numero)$`), weak: /^(?:n|nr|num|numero|documento)$/ },
  data: { strong: new RegExp(`^(?:data|dt)${DOC}$|^data (?:di )?emissione$`), weak: /^data$/ },
  tipo: { strong: /^tipo (?:documento|doc)$/ },
  piva: { strong: /^(?:partita iva|part iva|p iva|piva)(?: (?:fornitore|cliente|controparte|cedente|prestatore|cessionario|committente|cli for|cliente fornitore))?$/ },
  cf: { strong: /^(?:codice fiscale|cod fiscale|cod fisc|c f)(?: (?:fornitore|cliente|controparte|cedente|cessionario))?$/ },
  nome: { strong: /^(?:ragione sociale|rag sociale|rag soc|denominazione|fornitore|cliente|cliente fornitore|cli for|intestatario|controparte)(?: (?:fornitore|cliente))?$/ },
  totale: { strong: new RegExp(`^(?:totale|tot|importo totale|importo)${DOC}$`), weak: /^(?:totale|importo|importo totale)$/ },
  imponibile: { strong: /^(?:totale |tot )?imponibile$/ },
  imposta: { strong: /^(?:totale |tot )?(?:imposta|iva)$/ },
};

const ROW_LABEL = /^(aliquota|aliq|perc iva|iva|codice iva|cod iva|natura|imponibile|imposta|importo iva)(?: iva)? riga (\d+)$/;

function amountText(value: number, current: string): string {
  const it = euro(value);
  // Keep the decimal mark the field already shows ("1250.00"): some grids refuse the comma.
  return /^\s*-?\d+\.\d{1,2}\s*$/.test(current) ? it.replace(',', '.') : it;
}

function dateText(iso: string, current: string): string {
  const [y, m, d] = iso.split('-');
  if (/^\d{4}-\d{2}-\d{2}/.test(current.trim())) return iso;
  const shape = current.trim().match(/^\d{1,2}([/.-])\d{1,2}[/.-](\d{2}|\d{4})$/);
  const sep = shape?.[1] || '/';
  return [d, m, shape?.[2].length === 2 ? y.slice(2) : y].join(sep);
}

/** Credit notes are often stored with the opposite sign: same amount, not an error. */
function amountsEqual(expected: number, found: string, creditNote: boolean): boolean {
  const n = parseLooseNumber(found);
  if (n === null) return false;
  return Math.abs(n - expected) < 0.005 || (creditNote && Math.abs(Math.abs(n) - Math.abs(expected)) < 0.005);
}

export function reconcileInvoice(
  inv: InvoiceExpected,
  fields: WindowField[],
  direction?: 'passiva' | 'attiva'
): InvoiceReconciliation {
  const out: InvoiceReconciliation = { sameInvoice: 'incerto', matched: [], fixes: [], review: [], missing: [] };
  const credit = /^TD0?[48]$/.test(inv.tipo);
  const pick = (key: string): { field?: WindowField; strong: boolean; many?: boolean } => {
    const rule = LABELS[key];
    const strong = fields.filter((f) => rule.strong.test(normalizeLabel(f.label)));
    if (strong.length === 1) return { field: strong[0], strong: true };
    if (strong.length > 1) return { field: strong[0], strong: false, many: true };
    const weak = rule.weak ? fields.filter((f) => rule.weak!.test(normalizeLabel(f.label))) : [];
    return weak.length === 1 ? { field: weak[0], strong: false } : { strong: false, many: weak.length > 1 };
  };

  // Which party does the form show? VAT number first, then the label, then the caller.
  const pivaPick = pick('piva').field;
  const digits = (s: string) => s.replace(/^IT/i, '').replace(/\s/g, '');
  const formPiva = digits(pivaPick?.value || '');
  let party: InvoiceParty | null = null;
  if (direction) party = direction === 'passiva' ? inv.cedente : inv.cessionario;
  else if (formPiva && formPiva === digits(inv.cedente.piva)) party = inv.cedente;
  else if (formPiva && formPiva === digits(inv.cessionario.piva)) party = inv.cessionario;
  else {
    const labels = fields.map((f) => normalizeLabel(f.label));
    const supplier = labels.some((l) => /\bfornitore\b/.test(l) && !/\bcliente\b/.test(l));
    const customer = labels.some((l) => /\bcliente\b/.test(l) && !/\bfornitore\b/.test(l));
    if (supplier !== customer) party = supplier ? inv.cedente : inv.cessionario;
  }

  // null = cannot tell. Only these four identify the document.
  const identity: Record<string, boolean | null> = { numero: null, data: null, piva: null, totale: null };

  const judge = (
    key: string,
    expected: string,
    equal: (found: string) => boolean,
    toType: (current: string) => string,
    /** other: the field holds a different kind of data (a code, a description), so it says nothing. */
    opts: { fixable?: boolean; doubt?: (found: string) => string; other?: (found: string) => boolean } = {}
  ) => {
    if (!expected) return;
    const p = pick(key);
    if (!p.field) {
      if (p.many) out.review.push({ key, expected, found: '(più campi simili)', why: 'etichetta ambigua' });
      else out.missing.push({ key, expected });
      return;
    }
    const found = p.field.value;
    const same = equal(found);
    if (!same && found.trim() && opts.other?.(found)) {
      out.missing.push({ key, expected });
      return;
    }
    const doubt = same ? '' : opts.doubt?.(found) || '';
    if (key in identity && p.strong && found.trim() && !doubt) identity[key] = same;
    if (same) out.matched.push(key);
    else if (doubt) out.review.push({ key, expected, found, why: doubt });
    else if (!p.strong) out.review.push({ key, expected, found, why: `etichetta generica "${p.field.label}": potrebbe essere un altro dato` });
    else if (opts.fixable === false) out.review.push({ key, expected, found, why: 'si corregge dall anagrafica o da una tabella, non scrivendo' });
    else if (!p.field.enabled) out.review.push({ key, expected, found, why: 'campo disattivato' });
    else out.fixes.push({ key, field: p.field, before: found, value: toType(found) });
  };

  judge('numero', inv.numero, (f) => invoiceNumbersCompare(inv.numero, f) === 'uguale', () => inv.numero, {
    doubt: (f) => (invoiceNumbersCompare(inv.numero, f) === 'parziale' ? 'numero parziale: il programma può tenere solo una parte' : ''),
  });
  judge('data', inv.data ? dateText(inv.data, '') : '', (f) => parseLooseDate(f) === inv.data, (cur) => dateText(inv.data, cur));
  if (inv.tipo) {
    judge('tipo', inv.tipo, (f) => f.toUpperCase().includes(inv.tipo), () => inv.tipo, {
      fixable: false,
      other: (f) => !/TD\d\d/i.test(f),
    });
  }
  if (party) {
    const who = party;
    judge('piva', digits(who.piva), (f) => digits(f).toUpperCase() === digits(who.piva).toUpperCase(), () => '', { fixable: false });
    judge('cf', who.cf, (f) => digits(f).toUpperCase() === digits(who.cf).toUpperCase(), () => '', { fixable: false });
    judge('nome', who.nome, (f) => namesMatch(who.nome, f), () => '', {
      fixable: false,
      other: (f) => /^\d+$/.test(f.trim()),
    });
  } else if (inv.cedente.piva || inv.cessionario.piva) {
    if (formPiva) identity.piva = false;
    out.review.push({
      key: 'controparte',
      expected: `${inv.cedente.nome} (${inv.cedente.piva}) / ${inv.cessionario.nome} (${inv.cessionario.piva})`,
      found: formPiva || '(non visibile)',
      why: formPiva ? 'la P.IVA nel modulo non è né del cedente né del cessionario' : 'non si capisce se è acquisto o vendita: indica direction',
    });
  }
  if (inv.totale !== null) {
    const tot = inv.totale;
    judge('totale', euro(tot), (f) => amountsEqual(tot, f, credit), (cur) => amountText(tot, cur));
  }

  // VAT summary: "<colonna> riga N" from a grid, or a single imponibile/imposta pair.
  const rows = new Map<number, { aliquota?: WindowField; natura?: WindowField; imponibile?: WindowField; imposta?: WindowField }>();
  for (const f of fields) {
    const m = normalizeLabel(f.label).match(ROW_LABEL);
    if (!m) continue;
    const row = rows.get(Number(m[2])) || {};
    const col = m[1] === 'natura' || m[1] === 'imponibile' ? m[1] : m[1] === 'imposta' || m[1] === 'importo iva' ? 'imposta' : 'aliquota';
    row[col] = row[col] || f;
    rows.set(Number(m[2]), row);
  }
  const usedRows = [...rows.entries()].filter(([, r]) => r.imponibile?.value.trim() || r.imposta?.value.trim());

  const judgeAmount = (key: string, expected: number | null, field: WindowField | undefined, safe: boolean) => {
    if (expected === null) return;
    if (!field) out.missing.push({ key, expected: euro(expected) });
    else if (amountsEqual(expected, field.value, credit)) out.matched.push(key);
    else if (safe && field.enabled) out.fixes.push({ key, field, before: field.value, value: amountText(expected, field.value) });
    else out.review.push({ key, expected: euro(expected), found: field.value, why: field.enabled ? 'riga IVA non abbinabile con certezza' : 'campo disattivato' });
  };

  if (usedRows.length) {
    const rateOf = (r: { aliquota?: WindowField }) => {
      const m = r.aliquota?.value.match(/\d+(?:[.,]\d+)?/);
      return m ? parseLooseNumber(m[0]) : null;
    };
    const left = [...usedRows];
    const pending: InvoiceVatRow[] = [];
    const take = (test: (r: (typeof usedRows)[number][1]) => boolean) => {
      const hits = left.filter(([, r]) => test(r));
      if (hits.length !== 1) return undefined;
      left.splice(left.indexOf(hits[0]), 1);
      return hits[0];
    };
    const judgeRow = ([n, row]: (typeof usedRows)[number], r: InvoiceVatRow) => {
      judgeAmount(`imponibile riga ${n}`, r.imponibile, row.imponibile, true);
      judgeAmount(`imposta riga ${n}`, r.imposta, row.imposta, true);
      const natura = row.natura?.value.trim() || '';
      if (r.natura && natura && !natura.toUpperCase().includes(r.natura)) {
        out.review.push({ key: `natura riga ${n}`, expected: r.natura, found: natura, why: 'la natura si sceglie dalla tabella codici IVA (F2)' });
      }
    };
    for (const r of inv.righe) {
      const unique = inv.righe.filter((o) => o.aliquota === r.aliquota).length === 1;
      const hit = unique && r.aliquota !== null ? take((x) => rateOf(x) === r.aliquota) : undefined;
      if (!hit) {
        pending.push(r);
        continue;
      }
      judgeRow(hit, r);
    }
    for (const r of pending) {
      const exact = r.imponibile === null ? undefined : take((x) => Boolean(x.imponibile && amountsEqual(r.imponibile!, x.imponibile.value, credit)));
      // One row on each side and no readable rate to contradict it: it is the same row.
      const only = !exact && inv.righe.length === 1 && left.length === 1 && rateOf(left[0][1]) === null ? left.splice(0, 1)[0] : undefined;
      const hit = exact || only;
      if (hit) {
        judgeRow(hit, r);
      } else {
        out.review.push({
          key: `riga IVA ${r.aliquota ?? '?'}%${r.natura ? ` ${r.natura}` : ''}`,
          expected: `imponibile ${r.imponibile === null ? '?' : euro(r.imponibile)}, imposta ${r.imposta === null ? '?' : euro(r.imposta)}`,
          found: '(nessuna riga certa)',
          why: 'riga mancante o aliquota diversa nel castelletto',
        });
      }
    }
    for (const [n, r] of left) {
      out.review.push({ key: `riga ${n}`, expected: '(non c è in fattura)', found: `${r.imponibile?.value || ''} / ${r.imposta?.value || ''}`, why: 'riga in più nel castelletto' });
    }
  } else if (inv.righe.length) {
    const total = (k: 'imponibile' | 'imposta') =>
      inv.righe.some((r) => r[k] === null) ? null : cents(inv.righe.reduce((s, r) => s + (r[k] || 0), 0));
    for (const k of ['imponibile', 'imposta'] as const) {
      const p = pick(k);
      const isTotal = /\btot/.test(normalizeLabel(p.field?.label || ''));
      judgeAmount(k, total(k), p.field, p.strong && (inv.righe.length === 1 || isTotal));
    }
  }

  const known = Object.values(identity).filter((v) => v !== null);
  const yes = known.filter(Boolean).length;
  const no = known.length - yes;
  // Number + supplier identify an invoice within a year; a supplier may restart from 1 every January.
  const formYear = parseLooseDate(pick('data').field?.value || '')?.slice(0, 4);
  const sameYear = !formYear || !inv.data || formYear === inv.data.slice(0, 4);
  if (identity.numero === false && identity.data === false) out.sameInvoice = 'no';
  else if (identity.numero && identity.piva) out.sameInvoice = sameYear ? 'si' : 'incerto';
  else if (yes >= 2 && yes > no) out.sameInvoice = 'si';
  else if (no > yes) out.sameInvoice = 'no';

  if (out.sameInvoice !== 'si') {
    // Possibly another invoice on screen: overwriting it would corrupt a good record.
    for (const f of out.fixes) out.review.push({ key: f.key, expected: f.value, found: f.before, why: 'fattura non confermata' });
    out.fixes = [];
  }
  // Reading order, so a total the program recomputes is written after the rows it depends on.
  out.fixes.sort((a, b) => (Math.abs(a.field.y - b.field.y) > 8 ? a.field.y - b.field.y : a.field.x - b.field.x));
  return out;
}

export interface FieldChange {
  label: string;
  before: string;
  after: string;
}

/** Fields that changed between two reads and were NOT meant to: a keystroke in the wrong box, or a recalculation. */
export function unexpectedChanges(before: WindowField[], after: WindowField[], written: WindowField[]): FieldChange[] {
  const out: FieldChange[] = [];
  for (const b of before) {
    if (sameFieldIn(written, b)) continue;
    const a = sameFieldIn(after, b);
    if (a && !valuesMatch(b.value, a.value)) out.push({ label: b.label || b.id, before: b.value, after: a.value });
  }
  return out;
}

export function describeExpected(inv: InvoiceExpected): string {
  const righe = inv.righe
    .map((r) => `${r.aliquota ?? '?'}%${r.natura ? ` ${r.natura}` : ''} ${r.imponibile === null ? '?' : euro(r.imponibile)}+${r.imposta === null ? '?' : euro(r.imposta)}`)
    .join('; ');
  return `FATTURA AdE: ${inv.tipo} n. ${inv.numero} del ${inv.data ? dateText(inv.data, '') : '?'} | cedente ${inv.cedente.nome} ${inv.cedente.piva} | cessionario ${inv.cessionario.nome} ${inv.cessionario.piva} | IVA ${righe || '?'} | totale ${inv.totale === null ? '?' : euro(inv.totale)}`;
}

export function describeReconciliation(r: InvoiceReconciliation): string {
  const lines: string[] = [`STESSA FATTURA: ${r.sameInvoice.toUpperCase()}`];
  if (r.matched.length) lines.push(`UGUALI: ${r.matched.join(', ')}`);
  if (r.fixes.length) lines.push(`DA CORREGGERE:\n${r.fixes.map((f) => `- ${f.key} "${f.field.label}" (${f.field.x},${f.field.y}): "${f.before}" -> "${f.value}"`).join('\n')}`);
  if (r.review.length) lines.push(`DA VERIFICARE (non toccati):\n${r.review.map((d) => `- ${d.key}: AdE "${d.expected}", e-Bridge "${d.found}" — ${d.why}`).join('\n')}`);
  if (r.missing.length) lines.push(`NON VISIBILI NEL MODULO: ${r.missing.map((m) => `${m.key}=${m.expected}`).join(', ')}`);
  return lines.join('\n');
}
