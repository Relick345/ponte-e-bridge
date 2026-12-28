// Step 1 of the e-Bridge automation: sales invoices, exactly as shown in the recorded session. No AI in here:
// if this screen -> do this -> press this. The rules and screens come from utils/ebridgeMap.ts, the companies and
// their exceptions from the user's Excel. Anything unexpected stops with a clear reason instead of guessing.
import type { AgentQueueItem } from '../utils/agentSkills';
import { EXCEL_AZIENDE, REGOLE_BASE, type EbridgeOrder } from '../utils/ebridgeMap';
import { digits, findAll, findText, semaphore, similarity, toRows, type Rect, type TextHit, type TextRow } from '../utils/screenText';
import { createScreenDriver, Fermata, valueBelow, type CheckBox, type ScreenDriver, type ScreenIo, type ScreenView } from './ebridgeScreen';

export interface Company {
  codice: string;
  nome: string;
  piva: string;
  conto?: { numero: string; nome: string };
  contoCassa?: { numero: string; nome: string };
  contoTrasporto?: { numero: string; nome: string };
  /** Number of the branch that holds the credit notes. */
  filialeNote?: string;
  fermati?: boolean;
  memoria?: string[];
  tabellone?: { attiva: boolean; numero: string; data: string; controllo: string; note: string; annotazioni: string; trimestri: string[] };
}

export interface RunnerOptions {
  order: EbridgeOrder;
  /** The company named in the order (code or name), only for 'buchi'. */
  about?: string;
  speed: string;
  /** Ask before every irreversible button. */
  confirm: () => boolean;
  /** The user has just said OK to the pending button. */
  approvedOnce: boolean;
  today: Date;
  queue: AgentQueueItem[];
  onQueue: (queue: AgentQueueItem[]) => void;
  log: (message: string, ok?: boolean) => void;
  rememberIssue?: (company: Company, note: string) => Promise<void>;
  publishRegister?: (company: Company, result: { number: string; date: string; checked: string; holes: number[] }) => Promise<void>;
}

export interface RunnerResult {
  status: 'completed' | 'paused' | 'awaiting_confirm' | 'blocked';
  message: string;
  target?: TextHit;
  reviewFrame?: string;
  reviewContext?: string;
  nextCheck?: string;
}

/** Excel cells ("A2" -> value) to companies. Columns are found by their title. */
export function companiesFromCells(cells: Record<string, string>): Company[] {
  const rows = new Map<number, Map<string, string>>();
  for (const [ref, value] of Object.entries(cells)) {
    const m = ref.match(/^([A-Z]+)(\d+)$/);
    if (m) rows.set(Number(m[2]), (rows.get(Number(m[2])) || new Map()).set(m[1], value));
  }
  const ordered = [...rows].sort((a, b) => a[0] - b[0]);
  const col = new Map<string, string>();
  const head = ordered.findIndex(([, r]) => [...r.values()].some((v) => /^codice$/i.test(v.trim())));
  if (head < 0) return [];
  for (const [c, v] of ordered[head][1]) col.set(v.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, ''), c);
  const tabellone = col.has('nominativi') || col.has('automatizza');
  if (tabellone && !col.has('automatizza')) throw new Fermata('Manca la colonna Automatizza nel tabellone.');
  const seen = new Set<string>();
  return ordered.slice(head + 1).flatMap(([, r]) => {
    const get = (k: string) => (r.get(col.get(k) || '') || '').trim();
    const raw = get('codice');
    if (tabellone && raw && !/^\d+$/.test(raw)) throw new Fermata('Codice azienda non numerico nel tabellone: ' + raw);
    const codice = raw.replace(/\D/g, '').replace(/^0+/, '');
    if (tabellone && /^s[iì]$/i.test(get('automatizza')) && (!codice || !(get('nominativi') || get('ragionesociale')))) throw new Fermata('Una ditta abilitata è priva di nominativo o codice.');
    if (tabellone && seen.has(codice)) throw new Fermata('Codice duplicato nel tabellone: ' + codice);
    if (!codice || seen.has(codice)) return [];
    seen.add(codice);
    const account = (n: string, d: string) => (get(n) ? { numero: get(n), nome: get(d) } : undefined);
    // Excel drops the leading zero of numeric cells.
    const piva = get('partitaiva').replace(/\D/g, '');
    return [{
      codice, nome: get('ragionesociale') || get('nominativi'),
      ...(tabellone && { tabellone: {
        attiva: /^s[iì]$/i.test(get('automatizza')), numero: get('nultimafattura'),
        data: displaySheetDate(get('dataultimaft')), controllo: displaySheetDate(get('ultimocontrollo')),
        note: get('note'), annotazioni: get('annotazioni'), trimestri: [1,2,3,4].map(q => get(q + 'trim')),
      } }), piva: piva ? piva.padStart(11, '0') : '',
      conto: account('conto', 'nomeconto'), contoCassa: account('contocassa', 'nomecontocassa'),
      contoTrasporto: account('contotrasporto', ''), filialeNote: digits(get('filialenotedicredito')) || undefined,
      fermati: /^(s|x|1)/i.test(get('fermati')),
    }];
  });
}

/** The native XLSX reader returns Excel date serials. Google returns formatted text. */
function displaySheetDate(value: string): string {
  if (!/^\d{5}$/.test(value)) return value;
  return new Date(Date.UTC(1899, 11, 30) + Number(value) * 86400000).toLocaleDateString('it-IT', { timeZone: 'UTC' });
}

export function tabelloneSummary(all: Company[], query: string): string {
  const key = (v: string) => v.trim().toLocaleLowerCase('it').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const about = key(query);
  const matches = all.filter(c => about && (key(c.nome) === about || (/^\d+$/.test(about) && about.replace(/^0+/, '') === c.codice)));
  if (matches.length !== 1) throw new Fermata('Indica un codice o un nominativo univoco presente nel tabellone.');
  const { nome, codice, tabellone: row } = matches[0];
  if (!row) throw new Fermata('Il foglio aziende collegato non contiene le colonne del TABELLONE.');
  return [
    codice + ' ' + nome, 'Ultima fattura: ' + (row.numero || 'non indicata'),
    'Data fattura: ' + (row.data || 'non indicata'), 'Ultimo controllo: ' + (row.controllo || 'non indicato'),
    ...row.trimestri.flatMap((v,i) => v ? [(i+1) + '° trimestre: ' + v] : []),
    'Note: ' + (row.note || '—'), 'Annotazioni: ' + (row.annotazioni || '—'), ...(matches[0].memoria || []),
  ].join('\n');
}

/** The code can be misread by one digit, so it needs a second proof: VAT number or name. */
export function sameCompany(c: Company, seen: { codice: string; nome: string; piva?: string }): boolean {
  const nome = similarity(c.nome, seen.nome);
  if (c.tabellone) {
    if (seen.codice !== c.codice) return false;
    if (c.piva && seen.piva) return seen.piva === c.piva && nome >= 0.6;
    return nome >= 0.85;
  }
  if (seen.codice === c.codice) return nome >= 0.6 || (!!c.piva && seen.piva === c.piva);
  // Two companies can share one VAT number (old and new record): only digits the reader really swaps are forgiven.
  const wrong = [...c.codice].flatMap((d, i) => (d === seen.codice[i] ? [] : [[d, seen.codice[i]].sort().join('')]));
  return !!c.piva && seen.piva === c.piva && nome >= 0.8 && seen.codice.length === c.codice.length &&
    wrong.length === 1 && /^(14|17|38|06|08|56|68)$/.test(wrong[0]);
}

/** Invoice numbers missing between the first and the last registered one. Every row: document number + VAT protocol. */
export function findHoles(rows: Array<{ numero: number; protocollo: number }>): number[] {
  const byProt = [...new Map(rows.map((r) => [r.protocollo, r])).values()].sort((a, b) => a.protocollo - b.protocollo);
  const holes: number[] = [];
  for (let i = 1; i < byProt.length; i++) {
    const a = byProt[i - 1], b = byProt[i];
    const extra = b.numero - a.numero - (b.protocollo - a.protocollo);
    // The next row must agree, or it is only a misread digit.
    const next = byProt[i + 1];
    const confirmed = !next || next.numero - next.protocollo >= b.numero - b.protocollo;
    if (b.protocollo - a.protocollo === 1 && extra > 0 && extra <= 50 && confirmed) {
      for (let n = a.numero + 1; n < b.numero; n++) holes.push(n);
    }
  }
  return holes;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ddmmyyyy = (d: Date) => `${pad(d.getDate())}${pad(d.getMonth() + 1)}${d.getFullYear()}`;
export const quarterStart = (d: Date) => new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);

const isBlue = (c: number[]) => c[2] - c[0] > 30;
const EXTRA_COSTS = /\b(boll[oi]|trasport\w*|spedizion\w*|anticipat\w*|rimbors\w*)\b/i;
/** Column titles printed on every invoice, not real costs. */
const FIXED_TITLES = /imposta\s*bollo|spese\s*accessorie|bollo\s*virtuale/gi;

const MONTHS = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];

const MONEY = /(\d{1,3}(?:\.\d{3})+|\d+)[.,](\d{2})(?!\d)/g;
/** Amounts in a text, in cents: "1.234,56" -> 123456. */
const amounts = (text: string) => [...text.matchAll(MONEY)].map((m) => Number(m[1].replace(/\./g, '')) * 100 + Number(m[2]));
const money = (c: number) => (c % 100 ? `${Math.floor(c / 100)},${pad(c % 100)}` : String(c / 100));
const STAMP = 200;

/** Extra costs written in the invoice text (one string per page read, pages overlap). `why` = a person must look. */
export function extraCosts(pages: string[]): { bollo: boolean; trasporto: number; why: string } {
  const out = { bollo: false, trasporto: 0, why: '' };
  let declared = false;
  for (const page of pages) {
    let stamps = 0, trips = 0;
    for (const raw of page.split('\n')) {
      if (raw === DECLARED_STAMP) { declared = true; continue; }
      const line = raw.replace(FIXED_TITLES, ' ');
      const word = line.match(EXTRA_COSTS)?.[0];
      if (!word) continue;
      const trip = /\b(trasport|spedizion)/i.test(line), stamp = /\bboll[oi]\b/i.test(line);
      // Quantity 1,00 and the VAT rate stand on the same line: they are not the price.
      const price = [...new Set(amounts(line).filter((a) => ![0, 100, 400, 500, 1000, 2200].includes(a)))];
      if (stamp && !trip && price.length === 1 && price[0] === STAMP) { out.bollo = true; stamps++; }
      else if (trip && !stamp && price.length === 1 && (!out.trasporto || out.trasporto === price[0])) { out.trasporto = price[0]; trips++; }
      else out.why ||= `nella descrizione c’è "${word}": serve una riga a parte.`;
    }
    if (stamps > 1 || trips > 1) out.why ||= 'ci sono più righe di spesa uguali.';
  }
  if (declared && !out.bollo) out.why ||= 'c’è l’imposta di bollo ma non la riga da 2,00 nella descrizione.';
  return out;
}
const DECLARED_STAMP = '[imposta bollo compilata]';

type GridRow = { y: number; numero: string; tipo: 'parcella' | 'incassata' | 'vendita' | 'nota' | 'altro'; key: string };

/** The number written after a label, also when the reader glued them: "N. File : 24", "azienda:533-ROSSI". */
function numberAfter(view: ScreenView, label?: TextHit): string {
  if (!label) return '';
  const row = toRows(view.words, { x: label.x - 6, y: label.y - 3, w: label.w + 130, h: label.h + 6 });
  return digits(row.map((r) => r.text).join('').replace(/\s/g, '').match(/^\D*(\d[\doOlI]*)/)?.[1] || '');
}

/** The user's company list, read on the PC. Nothing leaves it. */
export async function readCompanies(io: Pick<ScreenIo, 'postBridgeAction'>): Promise<Company[]> {
  const res = await io.postBridgeAction('/files/read', { filePath: EXCEL_AZIENDE, sheetName: '', maxRows: 3000 }, 8000);
  if (!res.ok) throw new Fermata(String(res.error || 'Impossibile leggere Ponte_Aziende.xlsx sul PC collegato.'));
  return companiesFromCells((res.cells || {}) as Record<string, string>);
}

export async function runEbridgeOrder(io: ScreenIo & { readCompanies: () => Promise<Company[]> }, opts: RunnerOptions): Promise<RunnerResult> {
  const s: ScreenDriver = createScreenDriver(io, opts.log, opts.speed);
  let approved = opts.approvedOnce;
  let activeCompany: Company | undefined;
  async function remember(company: Company, note: string) {
    if (!opts.rememberIssue || io.shouldStop() || company.memoria?.includes('Da verificare: ' + note.slice(0, 700))) return;
    try { await opts.rememberIssue(company, note); }
    catch (error) { opts.log('Memoria Google: ' + (error as Error).message, false); }
  }
  let queue = [...opts.queue];
  const mark = (id: string, name: string, status: AgentQueueItem['status'], note = '') => {
    queue = [...queue.filter((q) => q.id !== id), { id, name, status, note }];
    opts.onQueue(queue);
  };
  const done = (id: string) => queue.some((q) => q.id === id && (q.status === 'done' || q.status === 'failed'));

  /** Every irreversible button passes here. */
  const press = async (hit: TextHit, question: string) => {
    if (opts.confirm() && !approved) throw new Fermata(question, 'conferma', hit);
    approved = false;
    await s.clickAt(hit.cx, hit.cy);
  };

  async function openContabilita(view: ScreenView): Promise<ScreenView> {
    if (view.note?.id !== 'home') return view;
    const bar = s.need(view, 'Parcellazione');
    const icon = view.words.filter((w) => similarity(w.t, 'Contabilità') > 0.8 && Math.abs(w.y - bar.y) < 14).sort((a, b) => a.x - b.x)[0];
    if (!icon) throw new Fermata('Non trovo l’icona Contabilità.');
    await s.clickAt(icon.x + icon.w / 2, icon.y - 24, true);
    return s.waitScreen('contabilita', 40_000);
  }

  /** Contabilità window, then Collegamenti > Acquisizione da file XML > item. */
  async function openFromMenu(item: string, neighbour: string) {
    let view = await openContabilita(await s.settle());
    const menu = findText(view.words, 'Collegamenti');
    if (!menu) throw new Fermata('Non vedo il menu Collegamenti: apri Contabilità in e-Bridge e dimmi "continua".');
    await s.clickAt(menu.cx, menu.cy);
    view = await s.waitFor((v) => !!findText(v.words, 'Acquisizione da file XML'), 'il menu Collegamenti');
    const sub = s.need(view, 'Acquisizione da file XML');
    await s.clickAt(sub.cx, sub.cy);
    view = await s.waitFor((v) => !!findText(v.words, neighbour), 'il sottomenu XML');
    const entry = s.need(view, item, { near: s.need(view, neighbour) });
    await s.clickAt(entry.cx, entry.cy);
  }

  // ------------------------------------------------------------------ step 1: ask AdE for the invoices
  async function askInvoices(companies: Company[]) {
    let view = await s.settle();
    const prepared = queue.some((q) => q.id === 'richieste' && q.status === 'active');
    if (prepared && view.note?.id !== 'pianificazione') {
      throw new Fermata('La pianificazione è cambiata. Verifica in e-Bridge se la richiesta risulta inviata.');
    }
    if (!prepared) {
      if (view.note?.id === 'pianificazione' || view.note?.id === 'selezione-aziende') {
        throw new Fermata('La finestra "Pianificazione richieste" è già aperta: chiudila con Annulla e dimmi "continua".');
      }
      if (view.note?.id !== 'gestione-richieste') {
        await openFromMenu('Richieste massive FE/COR', 'Censimenti massivi FE/COR');
        view = await s.waitScreen('gestione-richieste', 40_000);
      }
      const insert = s.need(view, 'Inserimento richieste');
      await s.clickAt(insert.cx, insert.cy);
      view = await s.waitScreen('pianificazione', 20_000);
      const manual = s.need(view, 'Manuale');
      await s.clickAt(manual.cx, manual.cy);
      const who = s.need(view, 'Intermediario', { below: s.need(view, 'Dati Intermediario') });
      await s.clickAt(who.x + 25, who.y + who.h + 14);
      await s.typeTab(REGOLE_BASE.intermediario);
      const sales = s.need(view, 'Fatture attive', { below: manual });
      const from = opts.today, dal = ddmmyyyy(quarterStart(from)), al = ddmmyyyy(from);
      const dalAt = s.need(view, 'Dal', { below: sales }), alAt = s.need(view, 'Al', { near: { ...dalAt, cx: dalAt.cx + 120 } });
      const read = (v: ScreenView, at: TextHit) => digits(valueBelow(v, at));
      for (let attempt = 0; ; attempt++) {
        if (attempt === 2) throw new Fermata('Le date non sono entrate nei campi: controllale e dimmi "continua".');
        await s.clickAt(sales.cx, sales.cy);
        await s.clickAt(dalAt.cx, dalAt.cy + 24);
        await s.typeTab(dal);
        view = await s.settle();
        if (read(view, dalAt) === dal && read(view, alAt) !== al) {
          await s.clickAt(alAt.cx, alAt.cy + 24);
          await s.typeTab(al);
          view = await s.settle();
        }
        if (read(view, dalAt) === dal && read(view, alAt) === al) break;
      }
      const add = s.need(view, 'Aggiungi aziende');
      await s.clickAt(add.cx, add.cy);
      const found = await tickCompanies(companies);
      opts.log(`Spuntate ${found} aziende su ${companies.length}`);
      view = await s.waitScreen('pianificazione', 20_000);
      mark('richieste', 'Richieste ad AdE', 'active', `${found} aziende, dal ${dal} al ${al}`);
    }
    view = await s.look(true);
    if (view.note?.id !== 'pianificazione') throw new Fermata('La schermata di pianificazione è cambiata.');
    await press(s.need(view, 'Conferma'), 'Richieste pronte. Controlla periodo e aziende: premo Conferma?');
    await s.sleep(1500);
    await s.waitFor((v) => v.note?.id !== 'pianificazione', 'la fine dell’invio delle richieste', 60_000);
    mark('richieste', 'Richieste ad AdE', 'done', 'Inviate');
  }

  /** Keyboard only: arrows to move, Space to tick. The highlighted row is checked before every tick. */
  async function tickCompanies(companies: Company[]): Promise<number> {
    let view = await s.waitScreen('selezione-aziende', 20_000);
    const all = s.need(view, 'Seleziona tutte');
    const head = s.need(view, 'Ragione sociale', { below: all });
    const vat = s.need(view, 'Partita IVA', { near: { ...head, cx: head.cx + 500 } });
    const first = s.need(view, 'Nome', { near: { ...head, cx: head.cx + 330 } });
    const footer = s.need(view, 'Num. aziende', { below: head });
    const list: Rect = { x: all.x - 12, y: head.y + head.h + 3, w: 40, h: footer.y - head.y - head.h - 14 };
    const colorX = first.x - 12;
    const readBoxes = () => s.boxes(list, colorX);
    const between = (row: TextRow, a: number, b: number) => row.words.filter((w) => w.x + w.w / 2 >= a && w.x + w.w / 2 < b).map((w) => w.t).join(' ');
    const visibleRows = (v: ScreenView) => toRows(v.words, { x: list.x, y: list.y, w: vat.x + 100 - list.x, h: list.h + 6 }).map((r) => ({
      y: r.y,
      codice: digits(between(r, list.x + 22, head.x - 8)),
      nome: between(r, head.x - 8, vat.x - 6),
      piva: digits(between(r, vat.x - 6, vat.x + 100)),
    }));
    const ticked = new Set<string>();
    let last = '';
    const start = (await readBoxes())[0];
    if (!start) throw new Fermata('Non vedo le caselle delle aziende.');
    await s.clickAt(head.x + 30, start.y);

    for (let page = 0; page < 120 && ticked.size < companies.length; page++) {
      if (page) view = await s.settle();
      const rows = visibleRows(view);
      const signature = rows.map((r) => r.codice + r.piva).join(',');
      if (signature === last) break;
      last = signature;
      let boxes = await readBoxes();
      for (const row of rows) {
        const company = companies.find((c) => !ticked.has(c.codice) && sameCompany(c, row));
        const at = boxes.findIndex((b) => Math.abs(b.y - row.y) < 9);
        if (!company || at < 0) continue;
        if (!boxes[at].on) {
          const verify = async () => {
            const current = await s.look();
            if (current.note?.id !== 'selezione-aziende' ||
                !visibleRows(current).some(v => Math.abs(v.y - boxes[at].y) < 9 && v.codice === row.codice && sameCompany(company, v))) {
              throw new Fermata(`La riga della ditta ${company.codice} si è spostata o non è leggibile.`);
            }
          };
          boxes = await tickRow(at, boxes, readBoxes, head.x + 30, verify);
        }
        ticked.add(company.codice);
      }
      if (ticked.size < companies.length) {
        await s.keys(['pagedown']);
        await s.sleep(250);
      }
    }
    view = await s.settle();
    const count = s.need(view, 'Numero aziende selezionate');
    const shown = Number(numberAfter(view, count));
    if (!ticked.size || shown !== ticked.size) throw new Fermata(`e-Bridge conta ${shown} aziende, io ne ho spuntate ${ticked.size}: controlla l’elenco.`);
    const missing = companies.filter((c) => !ticked.has(c.codice));
    if (missing.length && companies.some(c => c.tabellone)) {
      throw new Fermata(`Selezionate ${ticked.size} ditte su ${companies.length}. Mancano i codici ${missing.map(c => c.codice).join(', ')}. Verifica l’elenco prima di inviare.`);
    }
    if (missing.length) opts.log(`Non trovate in e-Bridge: ${missing.map((c) => c.codice).join(', ').slice(0, 400)}`, false);
    const ok = s.need(view, 'Conferma', { near: count });
    await s.clickAt(ok.cx, ok.cy);
    return ticked.size;
  }

  async function tickRow(at: number, boxes: CheckBox[], readBoxes: () => Promise<CheckBox[]>, nameX: number, verify: () => Promise<void>): Promise<CheckBox[]> {
    const cur = boxes.findIndex((b) => isBlue(b.c));
    if (cur < 0) await s.clickAt(nameX, boxes[at].y);
    else if (cur !== at) await s.keys([at > cur ? 'down' : 'up'], Math.abs(at - cur));
    let now = await readBoxes();
    if (!now[at] || !isBlue(now[at].c)) { await s.clickAt(nameX, boxes[at].y); now = await readBoxes(); }
    if (now.length !== boxes.length || !isBlue(now[at].c)) throw new Fermata('L’elenco delle aziende si è mosso da solo: ricomincio quando dici "continua".');
    await verify();
    if (!now[at].on) await s.keys(['space']);
    now = await readBoxes();
    if (!now[at]?.on) {
      await verify();
      await s.clickAt(boxes[at].x, boxes[at].y);
      now = await readBoxes();
    }
    if (!now[at]?.on) throw new Fermata('La casella dell’azienda non si spunta.');
    return now;
  }

  // ------------------------------------------------------------------ step 2: fix and register, company by company
  const openCode = (v: ScreenView) => numberAfter(v, findText(v.words, 'Elenco XML Fatture attive azienda'));
  const fileCount = (v: ScreenView) => Number(numberAfter(v, findText(v.words, 'N. File')) || NaN);

  async function registerInvoices(companies: Company[]) {
    let view = await s.settle();
    if (view.note?.id === 'prima-nota') {
      const code = openCode(view) || queue.find((q) => q.status === 'active' && q.id !== 'richieste')?.id || 'Azienda aperta';
      const company = companies.find(c => c.codice === code);
      if (!company) throw new Fermata('La ditta aperta in prima nota non è tra quelle abilitate.');
      activeCompany = company;
      await confirmInvoices(code, company);
      activeCompany = undefined;
      const item = queue.find((q) => q.id === code);
      if (item) mark(code, item.name, 'done', 'Registrate');
      view = await s.settle();
    }
    if (view.note?.id !== 'acquisizione') {
      await openFromMenu('Acquisizione Fatture Attive', 'Acquisizione Fatture Passive');
      view = await s.waitScreen('acquisizione', 60_000);
    }
    let lastList = '';
    for (;;) {
      const next = findNextCompany(view, companies);
      if (!next.company) {
        // The list may be longer than the screen.
        if (next.signature === lastList || !next.signature) break;
        lastList = next.signature;
        await s.scroll('down', 5, next.x, next.y);
        await s.sleep(300);
        view = await s.settle();
        continue;
      }
      const { company, x, y } = next;
      const label = `${company.codice} ${company.nome}`;
      const prepared = queue.find((q) => q.id === company.codice)?.note === 'pronta' && openCode(view) === company.codice;
      try {
        if (!prepared) {
          mark(company.codice, label, 'active');
          await openCompany(company, x, y);
        }
        activeCompany = company;
        const count = fileCount(await s.settle());
        if (Number.isNaN(count)) throw new Fermata('Non leggo il numero dei file.', 'azienda');
        if (!count) mark(company.codice, label, 'done', 'Niente da registrare');
        else {
          if (!prepared) {
            await fixCompany(company, count);
            mark(company.codice, label, 'active', 'pronta');
          }
          await acquire(company, count);
          mark(company.codice, label, 'done', `${count} fatture`);
        }
      } catch (e) {
        if (!(e instanceof Fermata) || e.tipo !== 'azienda') throw e;
        opts.log(`${label}: ${e.message}`, false);
        mark(company.codice, label, 'failed', e.nextCheck ? e.message + ' ' + e.nextCheck : e.message);
        if (activeCompany?.codice === company.codice) await remember(company, e.message);
      }
      activeCompany = undefined;
      lastList = '';
      view = await s.waitScreen('acquisizione', 20_000);
    }
  }

  function findNextCompany(view: ScreenView, companies: Company[]) {
    const top = s.need(view, 'Elenco aziende', { below: s.need(view, 'Elenca per denominazione') });
    const edge = s.need(view, 'Nascondi selezione aziende');
    const rows = toRows(view.words, { x: 0, y: top.y + top.h, w: edge.x - 24, h: view.height - top.y - 90 });
    for (const r of rows) {
      const m = r.text.match(/(\d[\dOolI]{0,3})\s*[-–·.]\s*(.+)$/);
      if (!m) continue;
      const seen = { codice: digits(m[1]), nome: m[2] };
      const company = companies.find((c) => !done(c.codice) && sameCompany(c, seen));
      if (company) return { company, x: r.words.at(-1)!.x + 4, y: r.y, signature: '' };
    }
    return { company: undefined, x: top.cx, y: top.y + 200, signature: rows.map((r) => r.text).join('|') };
  }

  async function openCompany(company: Company, x: number, y: number) {
    s.answered.clear();
    // Double at once: right for both kinds of list, a single click first cost 6 seconds per company.
    for (let attempt = 0; attempt < 2; attempt++) {
      await s.clickAt(x, y, true);
      const end = s.now() + 6000;
      do {
        const view = await s.settle();
        if (openCode(view) === company.codice || s.answered.has('gia-contabilizzati')) return;
        await s.sleep(200);
      } while (s.now() < end);
    }
    throw new Fermata('L’azienda non si apre.', 'azienda');
  }

  /** "Var.multipla XML" adds the tick column on the left: that is how we know it is on. */
  async function bulkMode(on: boolean) {
    for (let i = 0; i < 3; i++) {
      const view = await s.settle();
      const isOn = s.need(view, 'Incluso').cx - s.need(view, 'Seleziona', { below: s.need(view, 'Var.multipla XML') }).cx > 15;
      if (isOn === on) return view;
      const b = s.need(view, 'Var.multipla XML');
      await s.clickAt(b.cx, b.cy);
      await s.sleep(400);
    }
    throw new Fermata('"Var.multipla XML" non risponde.');
  }

  const gridArea = (view: ScreenView) => {
    const head = s.need(view, 'Incluso'), foot = s.need(view, 'Dettaglio', { below: head });
    return { head, y: head.y + head.h + 2, h: foot.y - head.y - head.h - 26 };
  };

  function readGrid(view: ScreenView): GridRow[] {
    const { y, h } = gridArea(view);
    const num = s.need(view, 'Num. Documento'), tot = s.need(view, 'Tot. Docu');
    return toRows(view.words, { x: gridArea(view).head.x - 60, y, w: view.width, h }).flatMap((r) => {
      const numero = r.words.filter((w) => w.x + w.w / 2 > num.x && w.x + w.w <= tot.x + 12).map((w) => w.t).join('');
      if (!/\d{2}\/\d{2}\/\d{4}/.test(r.text.replace(/\s/g, ''))) return [];
      const says = (t: string) => findText(r.words.flatMap((w) => w.t.split('-').map((t) => ({ ...w, t }))), t);
      const tipo = says('Nota di credito') || says('NOTA CREDITO') ? 'nota' : says('FATTURA DI VENDITA') ? 'vendita'
        : says('EMESSA PARCELLA') ? 'parcella' : says('PARCELLA CON INCASSO') ? 'incassata' : 'altro';
      return [{ y: r.y, numero, tipo, key: `${tipo}|${numero}` } as GridRow];
    });
  }

  /** Every row, also the ones below the visible part. */
  async function readAllRows(count: number): Promise<GridRow[]> {
    let view = await s.settle();
    const rows = new Map(readGrid(view).map((r) => [r.key, r]));
    if (rows.size < count) {
      // A date cell: a click on "Incluso" would switch the invoice off.
      await s.clickAt(s.need(view, 'Data Invio').cx, gridArea(view).y + 10);
      for (let page = 0, idle = 0; page < 200 && idle < 2 && rows.size < count; page++) {
        await s.keys(['pagedown']);
        await s.sleep(200);
        view = await s.settle();
        const before = rows.size;
        readGrid(view).forEach((r) => rows.set(r.key, r));
        idle = rows.size === before ? idle + 1 : 0;
      }
      await s.keys(['ctrl', 'home']);
    }
    if (rows.size !== count) throw new Fermata(`Leggo ${rows.size} fatture su ${count}: da guardare a mano.`, 'azienda');
    return [...rows.values()];
  }

  const gridBoxes = async (view: ScreenView) => {
    const { head, y, h } = gridArea(view);
    return s.boxes({ x: head.x - 46, y, w: 34, h }, head.x - 6);
  };

  async function selectAll(): Promise<ScreenView> {
    const view = await bulkMode(true);
    const b = s.need(view, 'Seleziona', { below: s.need(view, 'Var.multipla XML') });
    await s.clickAt(b.cx, b.cy);
    const boxes = await gridBoxes(view);
    if (!boxes.length || boxes.some((x) => !x.on)) throw new Fermata('"Seleziona" non ha spuntato tutte le fatture.', 'azienda');
    return view;
  }

  async function openDialog(button: string, id: string): Promise<ScreenView> {
    const b = s.need(await s.settle(), button);
    await s.clickAt(b.cx, b.cy);
    return s.waitScreen(id);
  }
  async function closeDialog(id: string, near?: string) {
    const view = await s.settle();
    const ok = s.need(view, 'Conferma', near ? { near: s.need(view, near) } : undefined);
    await s.clickAt(ok.cx, ok.cy);
    await s.waitFor((v) => v.note?.id !== id, 'la chiusura della finestra', 60_000);
  }
  /** Leaves an open dialog without changes, so the next company starts clean. */
  async function cancelDialog(why: string): Promise<never> {
    for (let i = 0; i < 3; i++) {
      const view = await s.settle();
      if (view.note?.id === 'acquisizione') break;
      const no = findText(view.words, 'Annulla');
      if (no) await s.clickAt(no.cx, no.cy); else await s.keys(['esc']);
      await s.sleep(300);
    }
    throw new Fermata(why, 'azienda');
  }

  async function fixCompany(company: Company, count: number) {
    await bulkMode(true);
    let rows = await readAllRows(count);
    const kinds = new Set(rows.map((r) => r.tipo));
    const notes = rows.filter((r) => r.tipo === 'nota').length;
    if (kinds.has('altro')) throw new Fermata('C’è una causale che non conosco.', 'azienda');
    if (kinds.has('vendita') && (kinds.has('parcella') || kinds.has('incassata'))) throw new Fermata('Parcelle e fatture di vendita nello stesso gruppo.', 'azienda', undefined, 'Verifica la causale dei due gruppi prima di registrarli.');

    // 1. causale
    if (kinds.has('parcella')) {
      await selectAll();
      let view = await openDialog('Dati registr.', 'dati-registrazione');
      const tick = s.need(view, 'Modifica causale');
      await s.clickAt(tick.cx, tick.cy);
      const code = s.need(view, 'Codice', { below: tick });
      await s.clickAt(code.cx + 10, code.cy + 24);
      await s.typeTab(REGOLE_BASE.causaleParcella);
      view = await s.settle();
      const name = valueBelow(view, s.need(view, 'Causale', { near: { ...code, cx: code.cx + 70 } }), 40, 6, 260);
      if (!/incass/i.test(name)) await cancelDialog(`La causale ${REGOLE_BASE.causaleParcella} qui è "${name}", non "incassata".`);
      await closeDialog('dati-registrazione');
      // 2. credit notes go back to their own causale
      if (notes) await restoreCreditNotes(notes);
    }
    // 3. registration date = document date, always
    await selectAll();
    let view = await openDialog('Dati registr.', 'dati-registrazione');
    const tick = s.need(view, 'Modifica data registrazione');
    await s.clickAt(tick.cx, tick.cy);
    await s.clickAt(s.need(view, 'Data di registrazione').x - 21, s.need(view, 'Impostazione data registrazione').cy + 23);
    view = await s.waitFor((v) => !!findText(v.words, 'Uguale alla data del documento'), 'le scelte della data');
    const same = s.need(view, 'Uguale alla data del documento');
    await s.clickAt(same.cx, same.cy);
    view = await s.settle();
    if (!findText(view.words, 'Uguale alla data del documento') || findText(view.words, 'Uguale alla data invio')) await cancelDialog('Non riesco a scegliere la data del documento.');
    await closeDialog('dati-registrazione');
    // 4. VAT codes and accounts
    await fixVatAndAccounts(company, !kinds.has('vendita'));

    // 5. credit notes have their own numbers: they go to their own branch
    if (notes) await moveCreditNotes(company, notes);

    // 6. check
    view = await bulkMode(false);
    const light = semaphore(acquireButton(view).c);
    if (light === 'rosso') throw new Fermata(`Resta rosso: ${anomalies(view)}`, 'azienda');
    rows = await readAllRows(count);
    const invoices = rows.filter((r) => r.tipo !== 'nota');
    if (new Set(invoices.map((r) => r.numero.replace(/\d+/g, '#'))).size > 1) throw new Fermata('Due numerazioni diverse (es. 1 e 1A): vanno in filiali separate.', 'azienda', undefined, 'Verifica l’associazione fra serie e filiali in e-Bridge.');
    const numbers = invoices.map((r) => Number(r.numero)).filter(Number.isFinite).sort((a, b) => a - b);
    const missing = numbers.flatMap((n, i) => (i && n - numbers[i - 1] > 1 && n - numbers[i - 1] <= 20 ? [`${numbers[i - 1] + 1}${n - numbers[i - 1] > 2 ? `-${n - 1}` : ''}`] : []));
    if (missing.length) opts.log(`${company.nome}: mancano i numeri ${missing.join(', ')}`, false);
    if (company.fermati) throw new Fermata('Pronta. Nel foglio c’è "Fermati": registra tu.', 'azienda');
  }

  /** Ticks the credit notes and nothing else. */
  async function tickCreditNotes(notes: number): Promise<ScreenView> {
    const start = await bulkMode(true);
    const none = s.need(start, 'Deseleziona');
    await s.clickAt(none.cx, none.cy);
    for (let i = 0; ; i++) {
      const view = await s.settle();
      const top = readGrid(view).slice(0, notes);
      if (top.length === notes && top.every((r) => r.tipo === 'nota')) break;
      if (i === 3) throw new Fermata('Non riesco a mettere in alto le note di credito.', 'azienda');
      const head = s.need(view, 'Causale', { near: { ...gridArea(view).head, cx: gridArea(view).head.cx + 600 } });
      await s.clickAt(head.cx, head.cy);
      await s.sleep(300);
    }
    const view = await s.settle();
    const boxes = await gridBoxes(view);
    for (const b of boxes.slice(0, notes)) if (!b.on) await s.clickAt(b.x, b.y);
    const after = await gridBoxes(view);
    if (after.filter((b) => b.on).length !== notes || after.slice(0, notes).some((b) => !b.on)) throw new Fermata('Le note di credito non sono spuntate bene.', 'azienda');
    return view;
  }

  async function restoreCreditNotes(notes: number) {
    const view = await tickCreditNotes(notes);
    s.answered.clear();
    const b = s.need(view, 'Ripristina dati');
    await s.clickAt(b.cx, b.cy);
    await s.waitFor((v) => s.answered.has('ripristino') && v.note?.id === 'acquisizione', 'il ripristino delle note di credito', 60_000);
  }

  /** Dati registr. > Modifica attività e filiale. The number is accepted only if e-Bridge shows the right name beside it. */
  async function moveCreditNotes(company: Company, notes: number) {
    await tickCreditNotes(notes);
    let view = await openDialog('Dati registr.', 'dati-registrazione');
    const tick = s.need(view, 'Modifica attività e filiale');
    await s.clickAt(tick.cx, tick.cy);
    const branch = s.need(view, 'Filiale', { below: tick }), activity = s.need(view, 'Att', { below: tick });
    const nameOf = (v: ScreenView, label: TextHit) => valueBelow(v, { ...label, x: label.x + 40, w: 60 }, 34, 4, 260);
    if (!nameOf(await s.settle(), activity)) {
      await s.clickAt(activity.cx, activity.cy + 22);
      await s.typeTab('A');
    }
    for (const n of company.filialeNote ? [company.filialeNote] : ['2', '3', '4', '5']) {
      await s.clickAt(branch.cx, branch.cy + 23);
      await s.typeTab(n);
      await s.sleep(400); // the name comes from the server: an old one must not be taken for the new one
      view = await s.settle();
      const name = view.note?.id === 'dati-registrazione' ? nameOf(view, branch) : '';
      if (!name) break;
      if (company.filialeNote || /cred/i.test(name)) {
        opts.log(`${company.nome}: ${notes} note di credito nella filiale ${n} ${name}`);
        return closeDialog('dati-registrazione');
      }
    }
    await cancelDialog('Manca la filiale delle note di credito: creala in Dati Azienda → Variazione parametri azienda, oppure scrivi il suo numero nella colonna "Filiale note di credito" del foglio. Il resto è già sistemato.');
  }

  async function fixVatAndAccounts(company: Company, parcelle: boolean) {
    await selectAll();
    const DIALOG = 'codici-iva-conti';
    let view = await openDialog('Cod.IVA/Conti', DIALOG);
    const wanted = (r: { cassa: boolean; conto: string }) =>
      r.cassa ? company.contoCassa || (r.conto ? undefined : REGOLE_BASE.contoCassa) : company.conto || (r.conto ? undefined : parcelle ? REGOLE_BASE.conto : null);
    for (let turn = 0; ; turn++) {
      if (turn > 24) await cancelDialog('I codici IVA o i conti non restano scritti.');
      const table = readVatTable(view);
      if (!table.rows.length) await cancelDialog('Non leggo la tabella dei codici IVA.');
      if (table.rows.some((r) => !r.aliquota && (!r.codice || !r.conto))) await cancelDialog('Una riga senza aliquota non ha codice o conto: scegli tu.');
      const badVat = table.rows.find((r) => r.aliquota && r.codice !== r.aliquota);
      if (badVat) {
        await s.clickAt(table.codeButtonX, badVat.y);
        view = await s.waitScreen('lista-iva');
        await s.typeTab(badVat.aliquota);
        view = await s.settle();
        await pickRow(view, 'Num. codici IVA', (r) => new RegExp(`^\\D{0,3}${badVat.aliquota}\\s*ALIQUOTA\\s*${badVat.aliquota}\\s*%`, 'i').test(r.text));
      } else {
        const badAccount = table.rows.find((r) => {
          if (!r.aliquota) return false;
          const w = wanted(r);
          return w === null || (w && !sameAccount(w, r));
        });
        if (!badAccount) break;
        const w = wanted(badAccount);
        if (!w) return cancelDialog('Manca il conto: scrivilo nella colonna "Conto" del foglio aziende.');
        await s.clickAt(table.accountButtonX, badAccount.y);
        view = await s.waitScreen('lista-conti');
        if (badAccount.cassa && !listRows(view, s.need(view, 'Num. conti')).some(isAccountRow(w))) {
          const group = s.need(view, 'Passivo');
          await s.clickAt(group.cx, group.cy);
          view = await s.settle();
        }
        await pickRow(view, 'Num. conti', isAccountRow(w));
      }
      view = await s.waitScreen(DIALOG);
    }
    await closeDialog(DIALOG);
  }

  const sameAccount = (w: { numero: string; nome: string }, r: { conto: string; descrizione: string }) => {
    const name = w.nome && similarity(w.nome, r.descrizione) > 0.85;
    const cut = w.nome && /\.\.\.?$|…$/.test(r.descrizione) && similarity(w.nome.slice(0, r.descrizione.length - 3), r.descrizione.replace(/[.…]+$/, '')) > 0.8;
    const m = r.conto.match(/(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)/);
    return m ? m.slice(1).join('/') === w.numero.replace(/\s/g, '') || Boolean(!w.numero && name) : Boolean(name || cut);
  };
  /** Rows of the open list (codes or accounts). "Preferiti" is also a button on the right: the column is the left one. */
  const listRows = (view: ScreenView, foot: TextHit) => {
    const head = findAll(view.words, 'Preferiti').sort((a, b) => a.x - b.x)[0];
    if (!head) throw new Fermata('Non leggo l’elenco.');
    return toRows(view.words, { x: head.x + head.w - 4, y: head.y + head.h, w: 420, h: foot.y - head.y - head.h - 4 });
  };
  const isAccountRow = (w: { numero: string; nome: string }) => (r: TextRow) => sameAccount(w, { conto: r.text, descrizione: r.text.replace(/^[\d\s/]+/, '') });

  /** Click the row and Conferma. The caller reads the table again, so a wrong pick is seen. */
  async function pickRow(view: ScreenView, counter: string, test: (r: TextRow) => boolean) {
    const foot = s.need(view, counter);
    const row = listRows(view, foot).find(test);
    if (!row) return cancelDialog('Il codice o il conto che cerco non è nell’elenco.');
    await s.clickAt(row.words[0].x + row.words[0].w / 2, row.y);
    const ok = s.need(view, 'Conferma', { near: foot });
    await s.clickAt(ok.cx, ok.cy);
    await s.sleep(250);
  }

  function readVatTable(view: ScreenView) {
    const code = s.need(view, 'Cod. IVA'), rate = s.need(view, 'Aliquota', { near: { ...code, cx: code.cx - 400 } });
    const account = s.need(view, 'Conto', { near: { ...code, cx: code.cx + 250 } });
    const accountName = s.need(view, 'Descrizione conto', { near: { ...account, cx: account.cx + 140 } });
    const foot = s.need(view, 'Conferma', { below: code });
    const part = (r: TextRow, a: number, b: number) => r.words.filter((w) => w.x + w.w / 2 >= a && w.x + w.w / 2 < b).map((w) => w.t).join(' ').trim();
    const rows = toRows(view.words, { x: rate.x - 8, y: code.y + code.h + 1, w: accountName.x + 170 - rate.x, h: foot.y - code.y - code.h - 20 }).flatMap((r) => {
      const all = part(r, 0, view.width);
      if (!/\d/.test(all) || all.length < 6) return [];
      // From after the green/yellow icon, which the reader can take for a letter.
      const text = part(r, code.x + 26, account.x - 26), conto = part(r, account.x + 14, accountName.x - 6);
      return [{
        y: r.y,
        // "22,00" -> 22, "5,00" -> 5
        aliquota: (part(r, 0, rate.x + rate.w + 6).match(/(\d{1,2})[.,]\d{2}/)?.[1] || '').replace(/^0+(?=\d)/, ''),
        cassa: /cassa/i.test(part(r, rate.x + rate.w, code.x)),
        codice: text.match(/^\D{0,2}(\d+)/)?.[1] || '',
        conto: /\d/.test(conto) ? conto : '',
        descrizione: part(r, accountName.x - 6, accountName.x + 155),
      }];
    });
    return { rows, codeButtonX: code.x - 16, accountButtonX: account.x - 16 };
  }

  /** Its text sits on a colour and is often misread: the best look-alike on the right half counts. */
  const acquireButton = (view: ScreenView): TextHit => {
    const [best] = view.words.filter((w) => w.x > view.width * 0.6 && w.h < 40).map((w) => ({ w, score: similarity(w.t.replace(/XML.*$/i, ''), 'Acquisisci') })).sort((a, b) => b.score - a.score);
    if (!best || best.score < 0.5) throw new Fermata('Non trovo il pulsante "Acquisisci XML".');
    return { ...best.w, cx: best.w.x + best.w.w / 2, cy: best.w.y + best.w.h / 2 };
  };
  const anomalies = (view: ScreenView) => {
    const a = findText(view.words, 'Anomalie documento');
    return a ? toRows(view.words, { x: a.x - 10, y: a.y + a.h, w: 1200, h: 130 }).map((r) => r.text).join(' ').slice(0, 260) || 'motivo non leggibile' : 'motivo non leggibile';
  };

  async function acquire(company: Company, count: number) {
    const view = await bulkMode(false);
    await press(acquireButton(view), `${company.codice} ${company.nome}: ${count} fatture sistemate. Premo "Acquisisci XML"?`);
    await s.waitScreen('prima-nota', 60_000);
    await confirmInvoices(company.codice, company);
  }

  async function confirmInvoices(code: string, rules?: Company) {
    const company = queue.find((q) => q.id === code)?.name || code;
    for (let last = '', stuck = 0; ; ) {
      const view = await s.waitFor((v) => v.note?.id === 'prima-nota' || v.note?.id === 'acquisizione', 'la fattura', 60_000);
      if (view.note?.id === 'acquisizione') return;
      const doc = s.need(view, 'N° documento', { near: s.need(view, 'Protocollo') });
      const number = valueBelow(view, doc);
      const protocol = valueBelow(view, s.need(view, 'Protocollo'), 34, 12, 55);
      if (!/\d/.test(number) || !/^\d+$/.test(protocol.trim())) {
        throw new Fermata(`${company}: non riesco a identificare la fattura in modo univoco.`, 'tutto', undefined, 'Controlla numero del documento e protocollo in prima nota.');
      }
      const id = `${number}|${protocol}`;
      if (id === last) {
        if (++stuck > 20) throw new Fermata(`La fattura ${valueBelow(view, doc)} non si chiude dopo Conferma: guarda i messaggi a destra.`);
        await s.sleep(400);
        continue;
      }
      const why = await checkInvoice(view, rules);
      if (why) throw new Fermata(`${company}, fattura ${number}: ${why.message}`, 'tutto', undefined, why.nextCheck);
      const finalView = await s.look(true);
      if (finalView.note?.id !== 'prima-nota') throw new Fermata('La prima nota è cambiata prima della conferma.', 'tutto', undefined, 'Riapri la fattura in lavorazione e verifica il numero prima di continuare.');
      const finalProtocol = s.need(finalView, 'Protocollo');
      const finalDoc = s.need(finalView, 'N° documento', { near: finalProtocol });
      if (`${valueBelow(finalView, finalDoc)}|${valueBelow(finalView, finalProtocol, 34, 12, 55)}` !== id) {
        throw new Fermata('Documento o protocollo cambiato prima della conferma.', 'tutto', undefined, 'Confronta numero del documento e protocollo con la fattura da registrare.');
      }
      const finalIssue = blocked(finalView);
      if (finalIssue) throw new Fermata(`${company}, fattura ${number}: ${finalIssue.message}`, 'tutto', undefined, finalIssue.nextCheck);
      const ok = s.need(finalView, 'Conferma', { near: s.need(finalView, 'Saldo conto') });
      await press(ok, `${company}, fattura ${number}: controllata, tutto torna. Premo Conferma?`);
      opts.log(`${company}: fattura ${number} confermata`);
      last = id;
      stuck = 0;
      await s.sleep(500);
    }
  }

  type InvoiceIssue = { message: string; nextCheck?: string };

  function blocked(view: ScreenView): InvoiceIssue | undefined {
    if (findText(view.words, 'Messaggi bloccanti')) return { message: 'c’è un messaggio bloccante.' };
    const diff = difference(view);
    if (!isZero(diff)) return { message: `la Differenza è "${diff}", non 0,00.`, nextCheck: 'Confronta il totale XML con imponibile, IVA e righe contabili. Prosegui quando la differenza è zero.' };
    // "Data documento" is also in the XML preview below: the field is the one near the registration date.
    const regAt = s.need(view, 'Data registrazione'), docAt = s.need(view, 'Data documento', { near: regAt });
    const reg = digits(valueBelow(view, regAt)), doc = digits(valueBelow(view, docAt));
    if (doc.length !== 8 || reg !== doc) return { message: `data registrazione (${reg}) diversa dalla data documento (${doc}).`, nextCheck: 'Verifica la data del documento nell’XML e il campo Data registrazione.' };
    const button = s.need(view, 'Conferma', { near: s.need(view, 'Saldo conto') });
    return semaphore(button.c) === 'rosso' ? { message: 'il pulsante Conferma è rosso.' } : undefined;
  }
  const difference = (view: ScreenView) => valueBelow(view, s.need(view, 'Differenza'), 34, 12, 95).replace(/\s/g, '');
  const isZero = (diff: string) => /^[^\d]*0[.,]00$/.test(diff.replace(/[oO]/g, '0'));

  /** Checks the invoice and its extra costs before confirming. */
  async function checkInvoice(view: ScreenView, company?: Company): Promise<InvoiceIssue | undefined> {
    const why = blocked(view);
    if (why) return why;
    const pages = await readDocument(view);
    if (pages.join('').length < 40) return { message: 'non leggo la descrizione della fattura.' };
    const costs = extraCosts(pages);
    if (costs.why) return { message: costs.why };
    if (costs.trasporto && !company?.contoTrasporto) return { message: 'ci sono spese di trasporto e manca il relativo conto.', nextCheck: 'Verifica il conto e compilalo nella colonna "Conto trasporto" del foglio aziende.' };
    const own = [REGOLE_BASE.contoBollo, ...(company?.contoTrasporto ? [company.contoTrasporto] : [])];
    if (costs.bollo) await addCostRow(STAMP, own[0], own);
    if (costs.trasporto) await addCostRow(costs.trasporto, own[1], own);
    return costs.bollo || costs.trasporto ? blocked(await s.settle()) : undefined;
  }

  /** Rows of the open invoice. The titles "Al" and "Gr" are too short to be read well: their place comes from the next column. */
  function readAccounts(view: ScreenView) {
    for (const imp of findAll(view.words, 'Imponibile')) {
      const at = (re: RegExp) => view.words.filter((w) => Math.abs(w.y + w.h / 2 - imp.cy) < 9 && w.x > imp.x && re.test(w.t)).sort((a, b) => a.x - b.x)[0];
      const vat = at(/^[il1]va$/i), con = at(/^con$/i), sott = at(/^s[o0]tt$/i), name = at(/^descrizione$/i);
      if (!vat || !con || !sott || !name) continue;
      const top = imp.y + imp.h + 2;
      const rows = toRows(view.words, { x: 0, y: top, w: name.x + 300, h: s.need(view, 'Documento XML').y - top - 4 }).map((r) => {
        const part = (a: number, b: number) => r.words.filter((w) => w.x + w.w / 2 >= a && w.x + w.w / 2 < b).map((w) => w.t).join(' ').trim();
        return {
          y: r.y, al: digits(part(imp.x - 70, imp.x - 10)), cents: amounts(part(imp.x - 10, vat.x + 7).replace(/\s/g, ''))[0] ?? null,
          conto: [part(con.x - 44, con.x - 5), part(con.x - 5, sott.x - 6), part(sott.x - 6, name.x - 5)].map(digits).join('/'), descrizione: part(name.x - 5, name.x + 300),
        };
      });
      return { rows, alX: imp.x - 52, amountX: imp.x + 60, groupX: con.x - 22 };
    }
    throw new Fermata('Non leggo le righe della fattura.');
  }

  /** New row with the cost on its own account, the same amount off the first row: the total stays the same. Nothing is saved before Conferma. */
  async function addCostRow(amount: number, account: { numero: string; nome: string }, own: Array<{ numero: string; nome: string }>) {
    const give = (why: string): never => { throw new Fermata(`Spesa da ${money(amount)} €: ${why} Sistemala, premi Conferma tu e dimmi "continua".`); };
    const { rows, alX, amountX, groupX } = readAccounts(await s.settle());
    const full = rows.filter((r) => r.cents !== null);
    const there = full.find((r) => sameAccount(account, r));
    if (there) { if (there.cents !== amount) give(`c’è già una riga sul conto ${account.numero} con un altro importo.`); return; }
    if (full.some((r) => r.cents === amount)) give('c’è già una riga con questo importo su un altro conto.');
    const main = full.filter((r) => !/cassa/i.test(r.descrizione) && !own.some((o) => sameAccount(o, r)));
    const next = rows[rows.indexOf(full.at(-1)!) + 1];
    if (main.length !== 1 || main[0] !== rows[0] || !main[0].al || main[0].cents! <= amount) give('non so da quale riga toglierla.');
    if (!next || next.cents !== null) give('non vedo una riga libera.');
    const rest = main[0].cents! - amount;
    await s.clickAt(alX, next.y);
    await s.typeTab(main[0].al);
    await s.typeTab(money(amount));
    await s.clickAt(groupX, next.y);
    for (const n of account.numero.split('/')) await s.typeTab(n.trim());
    await s.clickAt(amountX, main[0].y);
    await s.typeTab(money(rest));
    await s.waitFor((v) => {
      const now = readAccounts(v).rows;
      const row = now[rows.indexOf(next)];
      return now[0].cents === rest && now[0].conto === rows[0].conto && row?.cents === amount && row.al === main[0].al && sameAccount(account, row) && isZero(difference(v));
    }, `la riga da ${money(amount)} € sul conto ${account.numero} e Differenza 0,00. Non ho salvato: controlla le righe`, 6000);
    opts.log(`Riga da ${money(amount)} € sul conto ${account.numero}, tolta dalla prima riga`);
  }

  /** The XML preview is longer than its box: from the top, down until it stops moving. */
  async function readDocument(view: ScreenView): Promise<string[]> {
    const tab = s.need(view, 'Documento XML'), foot = s.need(view, 'Saldo conto');
    const area: Rect = { x: s.need(view, 'Registrazione contabile').x - 20, y: tab.y + tab.h + 2, w: 1060, h: foot.y - tab.y - tab.h - 8 };
    const scroll = (direction: string, amount: number) => s.scroll(direction, amount, tab.cx, area.y + area.h / 2);
    await scroll('up', 20);
    const pages: string[] = [];
    let last = '';
    for (let i = 0; i < 8; i++) {
      await s.sleep(250);
      const now = await s.settle();
      const part = toRows(now.words, area).map((r) => r.text).join('\n');
      if (part === last) break;
      const stamp = findText(now.words, 'Imposta bollo');
      pages.push(stamp && /\d/.test(valueBelow(now, stamp)) ? `${part}\n${DECLARED_STAMP}` : part);
      last = part;
      await scroll('down', 3);
    }
    return pages;
  }

  // ------------------------------------------------------------------ step 3: holes in the numbers
  /** The company in the window title: "Contabilità - AZIENDA: (00533) ROSSI". */
  const titleCode = (v: ScreenView) => findAll(v.words, 'AZIENDA').map((h) => numberAfter(v, h)).find(Boolean)?.replace(/^0+/, '') || '';

  function namedCompany(companies: Company[]): Company | undefined {
    const about = opts.about || '';
    if (!about) return undefined;
    const scored = companies.map((c) => ({ c, score: digits(about) === c.codice ? 2 : similarity(c.nome.slice(0, Math.max(about.length, 4)), about) })).sort((a, b) => b.score - a.score);
    if (!scored[0] || scored[0].score < 0.75) throw new Fermata(`Non trovo "${about}" nel foglio aziende. Dimmi il codice.`);
    if (scored[1] && scored[0].score < 2 && scored[0].score - scored[1].score < 0.08) throw new Fermata(`"${about}" può essere ${scored[0].c.codice} ${scored[0].c.nome} o ${scored[1].c.codice} ${scored[1].c.nome}: dimmi il codice.`);
    return scored[0].c;
  }

  /** Contabilità > Prima Nota > Gestione Prima Nota > company > VAT register, month, sales. Reads only: nothing to confirm. */
  async function openRegister(company?: Company): Promise<ScreenView> {
    let view = await s.settle();
    const right = (v: ScreenView) => {
      const code = titleCode(v);
      if (company && code !== company.codice) throw new Fermata(code
        ? `In Contabilità è aperta l’azienda ${code}, non ${company.codice}. Chiudi la finestra Contabilità, lascia quella iniziale di e-Bridge e dimmi "continua".`
        : 'Non leggo quale azienda è aperta in Contabilità.');
      return v;
    };
    if (view.note?.id === 'lista-prima-nota') return right(view);
    if (!company) throw new Fermata('Di quale azienda? Dimmi "controlla i buchi di" e il codice o il nome.');
    if (view.note?.id === 'acquisizione') {
      // The remote window title touches the top of the screen only in full screen: then the X in the corner is the one of this window.
      const title = s.need(view, 'Acquisizione fatture attive da file');
      if (title.cy > 32 || title.x > 60) throw new Fermata('Chiudi la finestra "Acquisizione fatture attive" e dimmi "continua".');
      await s.clickAt(view.width - 28, title.cy);
      view = await s.waitFor((v) => v.note?.id !== 'acquisizione', 'la chiusura delle fatture attive', 20_000);
    }
    view = await openContabilita(view);
    if (view.note?.id === 'contabilita') {
      if (titleCode(view)) right(view);
      if (!findText(view.words, 'Gestione Prima Nota')) {
        // The big title, not the small "Imm. / Gest. Prima Nota" under it nor the menu above.
        const menu = s.need(view, 'Gestione Contabile');
        const tile = findAll(view.words, 'Prima Nota').find((h) => h.cy > menu.cy + 20);
        if (!tile) throw new Fermata('Non vedo "Prima Nota" in Contabilità.');
        await s.clickAt(tile.cx, tile.cy);
        view = await s.waitFor((v) => !!findText(v.words, 'Gestione Prima Nota'), 'il menu Prima Nota');
      }
      const tile = s.need(view, 'Gestione Prima Nota');
      await s.clickAt(tile.cx, tile.cy);
      view = await s.waitFor((v) => v.note?.id === 'lista-aziende' || v.note?.id === 'filtri-prima-nota', 'la lista delle aziende', 30_000);
    }
    if (view.note?.id === 'lista-aziende') {
      const search = s.need(view, 'Ricerca');
      await s.clickAt(search.cx + 20, search.cy + 20);
      await s.typeTab(company.codice);
      view = await s.settle();
      const rows = toRows(view.words, { x: 0, y: s.need(view, 'Ragione sociale').y + 14, w: view.width, h: view.height });
      const row = rows.find((r) => digits(r.words[0].t) === company.codice);
      if (!row) throw new Fermata(`Non vedo ${company.codice} ${company.nome} nella lista delle aziende.`);
      await s.clickAt(row.words[0].x + row.words[0].w / 2, row.y, true);
      view = await s.waitFor((v) => v.note?.id === 'filtri-prima-nota', 'i filtri della prima nota', 30_000);
    }
    if (view.note?.id !== 'filtri-prima-nota') throw new Fermata('Apri Contabilità in e-Bridge e dimmi "continua".');
    right(view);
    const month = opts.today.getMonth();
    for (let attempt = 0; ; attempt++) {
      if (attempt === 2) throw new Fermata('I filtri della prima nota non restano scritti.');
      const by = s.need(view, 'Filtra per');
      if (attempt) await s.clickAt(by.cx, by.cy + 21);
      for (const value of ['R', String(opts.today.getFullYear()), pad(month + 1), '2']) await s.typeTab(value);
      view = await s.settle();
      if (findText(view.words, 'Registro IVA Vendite') && findText(view.words, MONTHS[month])) break;
    }
    const apply = s.need(view, 'Applica');
    await s.clickAt(apply.cx, apply.cy);
    return right(await s.waitScreen('lista-prima-nota', 120_000));
  }

  type Numbered = { numero: number; protocollo: number; data: string };
  const distances = (rows: Numbered[]) => new Set(rows.map((r) => r.numero - r.protocollo));

  function readNumbers(view: ScreenView): { text: string; rows: Numbered[] } {
    const head = s.need(view, 'Descrizione aggiuntiva');
    const lines = toRows(view.words, { x: head.x - 10, y: head.y + head.h, w: 420, h: view.height }).map((r) => r.text);
    const rows = lines.flatMap((line, i) => {
      const m = line.match(/(\d{8})\s*[^\d\s](\d{1,15})\s*P\w\.?\s*(\d+)/);
      if (!m) {
        if (opts.order === 'prepara-tabellone' && /\bdel\s+\d/i.test(line)) throw new Fermata('Numero documento illeggibile o composto: verifica la serie.');
        return [];
      }
      // A narrow column cuts the protocol ("Pr51..."): the next line has it whole ("Prot. 5109 ...").
      const whole = lines[i + 1]?.match(/^\s*Pr\w*\.?\s*(\d+)/)?.[1];
      if (whole ? !whole.startsWith(m[3]) : /[.…]$/.test(line)) {
        if (opts.order === 'prepara-tabellone') throw new Fermata('Protocollo illeggibile: verifica il registro.');
        return [];
      }
      return [{ numero: Number(m[2]), protocollo: Number(whole || m[3]), data: m[1] }];
    });
    return { text: lines.join('\n'), rows };
  }

  /** First and last page. The pages between only if the distance number - protocol is not the same: there is a hole inside. */
  async function readMonth(view: ScreenView): Promise<Numbered[]> {
    const head = s.need(view, 'Descrizione aggiuntiva');
    if (!readNumbers(view).rows.length) return [];
    const go = async (...k: string[]) => { await s.keys(k); await s.sleep(200); return readNumbers(await s.settle()); };
    await s.clickAt(head.cx, head.cy + 40);
    const top = await go('ctrl', 'home'), end = await go('ctrl', 'end');
    const rows = [...top.rows, ...end.rows];
    if (top.text === end.text || (opts.order !== 'prepara-tabellone' && distances(rows).size < 2)) return rows;
    let page = await go('ctrl', 'home');
    for (let i = 0, last = ''; i < 400 && page.text !== last; i++) {
      rows.push(...page.rows);
      last = page.text;
      page = await go('pagedown');
    }
    if (opts.order === 'prepara-tabellone' && page.text !== end.text) throw new Fermata('La lettura del mese è incompleta.');
    return rows;
  }

  async function checkHoles(company?: Company): Promise<string> {
    let view = await openRegister(company);
    const shown = MONTHS.findIndex((m) => findText(view.words, `Periodo IVA ${opts.today.getFullYear()} ${m}`));
    const rows: Numbered[] = [];
    let month = shown < 0 ? opts.today.getMonth() : shown;
    const newest = month;
    for (;;) {
      const monthly = await readMonth(view);
      if (opts.order === 'prepara-tabellone' && !monthly.length) throw new Fermata('Mese privo di righe leggibili. Verifica prima nota.');
      rows.push(...monthly);
      // Number = protocol: nothing is missing before this point.
      if (shown < 0 || !month || (rows.length && Math.min(...distances(rows)) <= 0)) break;
      month--;
      // Twelve small buttons, all the same width: from the first and the last one.
      const bar = s.need(view, 'Aggiorna visualizzazione');
      const button = (re: RegExp) => view.words.find((w) => Math.abs(w.y + w.h / 2 - bar.cy) < 12 && re.test(w.t));
      const jan = button(/^\W?[gc]en\b/i), dec = button(/^\W?d[il1][ce]\b/i);
      if (!jan || !dec) throw new Fermata('Non vedo i pulsanti dei mesi.');
      const x = (w: { x: number; w: number }) => w.x + w.w / 2;
      await s.clickAt(x(jan) + ((x(dec) - x(jan)) * month) / 11, bar.cy);
      view = await s.waitFor((v) => v.note?.id === 'lista-prima-nota' && !!findText(v.words, `Periodo IVA ${opts.today.getFullYear()} ${MONTHS[month]}`), `le fatture di ${MONTHS[month]}`, 60_000);
    }
    const seen = new Map(rows.map((r) => [r.protocollo, r]));
    if (seen.size < 2) throw new Fermata('Non leggo i numeri delle fatture in questa lista.');
    const holes = findHoles([...seen.values()]);
    const what = `${company ? `${company.codice} ${company.nome}: ` : ''}controllato da ${MONTHS[month]} a ${MONTHS[newest]}`;
    if (opts.order === 'prepara-tabellone' && company) {
      if (shown !== opts.today.getMonth() || !company.tabellone) throw new Fermata('Servono il mese del registro e una riga del modello TABELLONE.');
      if (distances(rows).size > 1 && !holes.length) throw new Fermata('Progressione da verificare: impossibile preparare un aggiornamento attendibile.');
      const ordered = [...seen.values()].sort((a,b) => a.protocollo - b.protocollo);
      if (rows.some(r => seen.get(r.protocollo)?.numero !== r.numero || seen.get(r.protocollo)?.data !== r.data) ||
          ordered.some((r,i) => i > 0 && (r.protocollo !== ordered[i-1].protocollo + 1 || r.numero <= ordered[i-1].numero || r.numero - ordered[i-1].numero > 51))) {
        throw new Fermata('Serie o protocolli discontinui: verifica il registro prima di aggiornare il tabellone.');
      }
      const latest = rows.reduce((a,b) => a.protocollo > b.protocollo ? a : b);
      if (io.shouldStop()) throw new Fermata('Preparazione interrotta.', 'stop');
      if (opts.publishRegister) {
        try {
          await opts.publishRegister(company, { number: String(latest.numero), date: latest.data, checked: ddmmyyyy(opts.today), holes });
        } catch (error) { throw new Fermata((error as Error).message); }
        return what + '. Tabellone Google aggiornato.' + (holes.length ? ' Numeri da verificare in AdE: ' + holes.join(', ') : '');
      }
      const draft = await io.postBridgeAction('/files/tabellone-draft', {
        codice: company.codice, nome: company.nome, numero: String(latest.numero), data: latest.data,
        controllo: ddmmyyyy(opts.today), buchi: holes,
      }, 20000);
      if (!draft.ok) throw new Fermata(String(draft.error || 'Aggiorna il ponte Windows per generare la copia Excel.'));
      return what + '. Copia da verificare: ' + draft.path;
    }
    if (holes.length) return `${what}. Mancano: ${holes.join(', ')}. Guarda in AdE se sono state inviate.`;
    return distances(rows).size > 1 ? `${what}. La distanza tra numero e protocollo cambia, ma non leggo dove: guarda tu.` : `${what}: nessun buco.`;
  }

  try {
    if (opts.order === 'buchi' && !opts.about) return { status: 'completed', message: await checkHoles() };
    const all = await io.readCompanies();
    if (opts.order === 'tabellone') {
      return { status: 'completed', message: tabelloneSummary(all, opts.about || '') };
    }
    if (opts.order === 'prepara-tabellone') {
      const company = all.find(c => /^\d+$/.test(opts.about || '') && c.codice === opts.about!.replace(/^0+/, ''));
      if (!company?.tabellone) throw new Fermata('Indica il codice di una ditta nel tabellone.');
      return { status: 'completed', message: await checkHoles(company) };
    }
    const companies = opts.order === 'buchi' ? all : all.filter(c => !c.tabellone || c.tabellone.attiva);
    if (!companies.length) throw new Fermata('Apri “Foglio aziende” e verifica la fonte. Nel tabellone imposta Automatizza su Sì per le ditte da elaborare.');
    if (opts.order === 'buchi') return { status: 'completed', message: await checkHoles(namedCompany(companies)) };
    if (opts.order !== 'acquisizione' && !done('richieste')) await askInvoices(companies);
    if (opts.order !== 'richieste') await registerInvoices(companies);
    const failed = queue.filter((q) => q.status === 'failed');
    const ok = queue.filter((q) => q.status === 'done').length;
    return {
      status: 'completed',
      message: `Finito: ${ok} a posto${failed.length ? `, ${failed.length} da guardare: ${failed.map((q) => `${q.name} (${q.note})`).join('; ').slice(0, 500)}` : '.'}`,
    };
  } catch (e) {
    if (!(e instanceof Fermata)) throw e;
    const status = e.tipo === 'conferma' ? 'awaiting_confirm' : e.tipo === 'stop' ? 'paused' : 'blocked';
    const reviewFrame = status === 'blocked' && !e.nextCheck ? await s.reviewFrame().catch(() => undefined) : undefined;
    if (status === 'blocked' && activeCompany) await remember(activeCompany, e.message);
    const reviewContext = activeCompany ? [activeCompany.tabellone?.note, ...(activeCompany.memoria || [])].filter(Boolean).join(' ').slice(0,350) : undefined;
    return { status, message: e.message, target: e.target, reviewFrame, reviewContext, nextCheck: e.nextCheck };
  }
}
