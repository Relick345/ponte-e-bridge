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
  fermati?: boolean;
}

export interface RunnerOptions {
  order: EbridgeOrder;
  speed: string;
  /** Ask before every irreversible button. */
  confirm: () => boolean;
  /** The user has just said OK to the pending button. */
  approvedOnce: boolean;
  today: Date;
  queue: AgentQueueItem[];
  onQueue: (queue: AgentQueueItem[]) => void;
  log: (message: string, ok?: boolean) => void;
}

export interface RunnerResult {
  status: 'completed' | 'paused' | 'awaiting_confirm' | 'blocked';
  message: string;
  target?: TextHit;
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
  for (const [c, v] of ordered[head][1]) col.set(v.toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), c);
  const seen = new Set<string>();
  return ordered.slice(head + 1).flatMap(([, r]) => {
    const get = (k: string) => (r.get(col.get(k) || '') || '').trim();
    const codice = get('codice').replace(/\D/g, '').replace(/^0+/, '');
    if (!codice || seen.has(codice)) return [];
    seen.add(codice);
    const account = (n: string, d: string) => (get(n) ? { numero: get(n), nome: get(d) } : undefined);
    // Excel drops the leading zero of numeric cells.
    const piva = get('partitaiva').replace(/\D/g, '');
    return [{
      codice, nome: get('ragionesociale'), piva: piva ? piva.padStart(11, '0') : '',
      conto: account('conto', 'nomeconto'), contoCassa: account('contocassa', 'nomecontocassa'),
      fermati: /^(s|x|1)/i.test(get('fermati')),
    }];
  });
}

/** The code can be misread by one digit, so it needs a second proof: VAT number or name. */
export function sameCompany(c: Company, seen: { codice: string; nome: string; piva?: string }): boolean {
  const nome = similarity(c.nome, seen.nome);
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
  return res.ok ? companiesFromCells((res.cells || {}) as Record<string, string>) : [];
}

export async function runEbridgeOrder(io: ScreenIo & { readCompanies: () => Promise<Company[]> }, opts: RunnerOptions): Promise<RunnerResult> {
  const s: ScreenDriver = createScreenDriver(io, opts.log, opts.speed);
  let approved = opts.approvedOnce;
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

  /** Contabilità window, then Collegamenti > Acquisizione da file XML > item. */
  async function openFromMenu(item: string, neighbour: string) {
    let view = await s.settle();
    if (view.note?.id === 'home') {
      const bar = s.need(view, 'Parcellazione');
      const icon = view.words.filter((w) => similarity(w.t, 'Contabilità') > 0.8 && Math.abs(w.y - bar.y) < 14).sort((a, b) => a.x - b.x)[0];
      if (!icon) throw new Fermata('Non trovo l’icona Contabilità.');
      await s.clickAt(icon.x + icon.w / 2, icon.y - 24, true);
      view = await s.waitScreen('contabilita', 40_000);
    }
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
      mark('richieste', 'Richieste ad AdE', 'done', 'Confermate da te');
      return;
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
    const ticked = new Set<string>();
    let last = '';
    const start = (await readBoxes())[0];
    if (!start) throw new Fermata('Non vedo le caselle delle aziende.');
    await s.clickAt(head.x + 30, start.y);

    for (let page = 0; page < 120 && ticked.size < companies.length; page++) {
      if (page) view = await s.settle();
      const rows = toRows(view.words, { x: list.x, y: list.y, w: vat.x + 100 - list.x, h: list.h + 6 }).map((r) => ({
        y: r.y,
        codice: digits(between(r, list.x + 22, head.x - 8)),
        nome: between(r, head.x - 8, vat.x - 6),
        piva: digits(between(r, vat.x - 6, vat.x + 100)),
      }));
      const signature = rows.map((r) => r.codice + r.piva).join(',');
      if (signature === last) break;
      last = signature;
      let boxes = await readBoxes();
      for (const row of rows) {
        const company = companies.find((c) => !ticked.has(c.codice) && sameCompany(c, row));
        const at = boxes.findIndex((b) => Math.abs(b.y - row.y) < 9);
        if (!company || at < 0) continue;
        if (!boxes[at].on) boxes = await tickRow(at, boxes, readBoxes, head.x + 30);
        ticked.add(company.codice);
      }
      await s.keys(['pagedown']);
      await s.sleep(250);
    }
    view = await s.settle();
    const count = s.need(view, 'Numero aziende selezionate');
    const shown = Number(numberAfter(view, count));
    if (!ticked.size || shown !== ticked.size) throw new Fermata(`e-Bridge conta ${shown} aziende, io ne ho spuntate ${ticked.size}: controlla l’elenco.`);
    const missing = companies.filter((c) => !ticked.has(c.codice));
    if (missing.length) opts.log(`Non trovate in e-Bridge: ${missing.map((c) => `${c.codice} ${c.nome}`).join(', ').slice(0, 400)}`, false);
    const ok = s.need(view, 'Conferma', { near: count });
    await s.clickAt(ok.cx, ok.cy);
    return ticked.size;
  }

  async function tickRow(at: number, boxes: CheckBox[], readBoxes: () => Promise<CheckBox[]>, nameX: number): Promise<CheckBox[]> {
    const cur = boxes.findIndex((b) => isBlue(b.c));
    if (cur < 0) await s.clickAt(nameX, boxes[at].y);
    else if (cur !== at) await s.keys([at > cur ? 'down' : 'up'], Math.abs(at - cur));
    let now = await readBoxes();
    if (!now[at] || !isBlue(now[at].c)) { await s.clickAt(nameX, boxes[at].y); now = await readBoxes(); }
    if (now.length !== boxes.length || !isBlue(now[at].c)) throw new Fermata('L’elenco delle aziende si è mosso da solo: ricomincio quando dici "continua".');
    if (!now[at].on) await s.keys(['space']);
    now = await readBoxes();
    if (!now[at]?.on) { await s.clickAt(boxes[at].x, boxes[at].y); now = await readBoxes(); }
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
      await confirmInvoices(code);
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
        await io.postBridgeAction('/action/scroll', { direction: 'down', amount: 5, x: (next.x / view.width) * 1000, y: (next.y / view.height) * 1000 });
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
        mark(company.codice, label, 'failed', e.message);
      }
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
    for (const twice of [false, true]) {
      await s.clickAt(x, y, twice);
      const end = s.now() + 6000;
      do {
        const view = await s.settle();
        if (openCode(view) === company.codice || s.answered.has('gia-contabilizzati')) return;
        await s.sleep(300);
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
    if (kinds.has('vendita') && (kinds.has('parcella') || kinds.has('incassata'))) throw new Fermata('Parcelle e fatture di vendita insieme: decidi tu la causale.', 'azienda');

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

    // 5. check
    view = await bulkMode(false);
    const light = semaphore(acquireButton(view).c);
    if (light === 'rosso') throw new Fermata(`Resta rosso: ${anomalies(view)}`, 'azienda');
    rows = await readAllRows(count);
    if (notes) throw new Fermata('Ci sono note di credito: scegli tu la filiale. Il resto è già sistemato.', 'azienda');
    if (new Set(rows.map((r) => r.numero.replace(/\d+/g, '#'))).size > 1) throw new Fermata('Due numerazioni diverse (es. 1 e 1A): vanno in filiali separate.', 'azienda');
    const numbers = rows.map((r) => Number(r.numero)).filter(Number.isFinite).sort((a, b) => a - b);
    const missing = numbers.flatMap((n, i) => (i && n - numbers[i - 1] > 1 && n - numbers[i - 1] <= 20 ? [`${numbers[i - 1] + 1}${n - numbers[i - 1] > 2 ? `-${n - 1}` : ''}`] : []));
    if (missing.length) opts.log(`${company.nome}: mancano i numeri ${missing.join(', ')}`, false);
    if (company.fermati) throw new Fermata('Pronta. Nell’Excel c’è "Fermati": registra tu.', 'azienda');
  }

  async function restoreCreditNotes(notes: number) {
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
    s.answered.clear();
    const b = s.need(view, 'Ripristina dati');
    await s.clickAt(b.cx, b.cy);
    await s.waitFor((v) => s.answered.has('ripristino') && v.note?.id === 'acquisizione', 'il ripristino delle note di credito', 60_000);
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
        if (!w) return cancelDialog('Manca il conto: scrivilo nella colonna "Conto" dell’Excel.');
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
    await confirmInvoices(company.codice);
  }

  async function confirmInvoices(code: string) {
    const company = queue.find((q) => q.id === code)?.name || code;
    for (let last = '', stuck = 0; ; ) {
      const view = await s.waitFor((v) => v.note?.id === 'prima-nota' || v.note?.id === 'acquisizione', 'la fattura', 60_000);
      if (view.note?.id === 'acquisizione') return;
      const doc = s.need(view, 'N° documento', { near: s.need(view, 'Protocollo') });
      const id = `${valueBelow(view, doc)}|${valueBelow(view, s.need(view, 'Protocollo'), 34, 12, 55)}`;
      if (id === last) {
        if (++stuck > 20) throw new Fermata(`La fattura ${valueBelow(view, doc)} non si chiude dopo Conferma: guarda i messaggi a destra.`);
        await s.sleep(400);
        continue;
      }
      const why = await checkInvoice(view);
      const number = valueBelow(view, doc);
      if (why) throw new Fermata(`${company}, fattura ${number}: ${why} Sistemala, premi Conferma tu e dimmi "continua".`);
      const ok = s.need(view, 'Conferma', { near: s.need(view, 'Saldo conto') });
      await press(ok, `${company}, fattura ${number}: controllata, tutto torna. Premo Conferma?`);
      opts.log(`${company}: fattura ${number} confermata`);
      last = id;
      stuck = 0;
      await s.sleep(500);
    }
  }

  /** Empty string = everything matches. */
  async function checkInvoice(view: ScreenView): Promise<string> {
    if (findText(view.words, 'Messaggi bloccanti')) return 'c’è un messaggio bloccante.';
    const diff = valueBelow(view, s.need(view, 'Differenza'), 34, 12, 95).replace(/\s/g, '');
    if (!/^[^\d]*0[.,]00$/.test(diff.replace(/[oO]/g, '0'))) return `la Differenza è "${diff}", non 0,00.`;
    // The first digit is highlighted (the cursor is there) and can be misread: the other seven are enough.
    const reg = digits(valueBelow(view, s.need(view, 'Data registrazione'))), doc = digits(valueBelow(view, s.need(view, 'Data documento')));
    if (doc.length !== 8 || reg.slice(-7) !== doc.slice(-7)) return `data registrazione (${reg}) diversa dalla data documento (${doc}).`;
    const button = s.need(view, 'Conferma', { near: s.need(view, 'Saldo conto') });
    if (semaphore(button.c) === 'rosso') return 'il pulsante Conferma è rosso.';
    const text = await readDocument(view);
    if (text.length < 40) return 'non leggo la descrizione della fattura.';
    const cost = text.replace(FIXED_TITLES, ' ').match(EXTRA_COSTS);
    return cost ? `nella descrizione c’è "${cost[0]}": serve una riga a parte.` : '';
  }

  /** The XML preview is longer than its box: from the top, down until it stops moving. */
  async function readDocument(view: ScreenView): Promise<string> {
    const tab = s.need(view, 'Documento XML'), foot = s.need(view, 'Saldo conto');
    const area: Rect = { x: s.need(view, 'Registrazione contabile').x - 20, y: tab.y + tab.h + 2, w: 1060, h: foot.y - tab.y - tab.h - 8 };
    const scroll = (direction: string, amount: number) => io.postBridgeAction('/action/scroll', {
      direction, amount, x: ((tab.cx) / view.width) * 1000, y: ((area.y + area.h / 2) / view.height) * 1000,
    });
    await scroll('up', 20);
    let text = '', last = '';
    for (let i = 0; i < 8; i++) {
      await s.sleep(250);
      const now = await s.settle();
      const part = toRows(now.words, area).map((r) => r.text).join('\n');
      if (part === last) break;
      const stamp = findText(now.words, 'Imposta bollo');
      text += `${part}\n${stamp && /\d/.test(valueBelow(now, stamp)) ? 'bollo in fattura\n' : ''}`;
      last = part;
      await scroll('down', 3);
    }
    return text;
  }

  // ------------------------------------------------------------------ step 3: holes in the numbers
  async function checkHoles(): Promise<string> {
    let view = await s.settle();
    if (view.note?.id !== 'lista-prima-nota') {
      throw new Fermata('Apri la lista: Prima Nota → Gestione Prima Nota → azienda → Registro IVA, mese, Vendite → Applica. Poi dimmi "continua".');
    }
    const head = s.need(view, 'Descrizione aggiuntiva');
    await s.clickAt(head.cx, head.cy + 40);
    await s.keys(['ctrl', 'home']);
    const rows = new Map<number, { numero: number; protocollo: number }>();
    for (let page = 0, last = ''; page < 400; page++) {
      await s.sleep(200);
      view = await s.settle();
      const text = toRows(view.words, { x: head.x - 10, y: head.y + head.h, w: 420, h: view.height }).map((r) => r.text).join('\n');
      if (text === last) break;
      last = text;
      for (const m of text.matchAll(/\d{8}\s*\S(\d{1,15})\s*P\w\.?\s*(\d+)/g)) rows.set(Number(m[2]), { numero: Number(m[1]), protocollo: Number(m[2]) });
      await s.keys(['pagedown']);
    }
    if (rows.size < 2) throw new Fermata('Non leggo i numeri delle fatture in questa lista.');
    const holes = findHoles([...rows.values()]);
    return holes.length
      ? `Lette ${rows.size} fatture. Mancano: ${holes.join(', ')}. Guarda in AdE se sono state inviate.`
      : `Lette ${rows.size} fatture: nessun buco.`;
  }

  try {
    if (opts.order === 'buchi') return { status: 'completed', message: await checkHoles() };
    const companies = await io.readCompanies();
    if (!companies.length) throw new Fermata(`Metti il file ${EXCEL_AZIENDE} sul Desktop, con le colonne Codice, Ragione sociale e Partita IVA.`);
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
    return { status, message: e.message, target: e.target };
  }
}
