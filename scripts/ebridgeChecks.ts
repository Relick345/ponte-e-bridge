// Drives the e-Bridge automation against a small fake e-Bridge: same windows and same layout as the real one, invented companies.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { companiesFromCells, extraCosts, findHoles, runEbridgeOrder, sameCompany, type Company, type RunnerOptions } from '../src/services/ebridgeRunner.ts';
import { runAutonomousDesktopLoop, type AutonomousTaskCheckpoint } from '../src/services/autonomousDesktopAgent.ts';
import { buildSheetScript, readCompanySheet, savedSheetLink, saveSheetLink, sheetLink, writeCompanySheet } from '../src/services/companySheet.ts';
import { holesCompany, MAPPA, mapFiles, parseEbridgeOrder } from '../src/utils/ebridgeMap.ts';
import { isInvoiceBatchOrder } from '../src/utils/invoiceWorkflow.ts';
import { findText, semaphore, type ScreenWord } from '../src/utils/screenText.ts';

type Invoice = { n: string; doc: string; reg: string; causale: number; nota?: boolean; vendita?: boolean; testo?: string; filiale?: string; righe?: Line[] };
type Line = { al: string; c: number | null; conto: string };
type Ditta = { codice: string; nome: string; fatture: Invoice[]; iva: string; cassa: string; conto: string; contoCassa: string; filiali?: Record<string, string> };
const ACCOUNTS: Record<string, string> = { '44/15/1': 'Prestazioni di servizi Italia', '44/15/5001': 'Spese anticipate', '23/125/8': 'Debiti verso cassa previdenza', '47/5/9': 'Rimborso spese bolli', '44/20/3': 'Rimborso spese trasporto' };
const euro = (c: number) => (c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.');
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const BLUE = [173, 223, 255], WHITE = [255, 255, 255], RED = [255, 170, 160], YELLOW = [255, 255, 178], GREEN = [170, 255, 200];

class FakeEbridge {
  words: ScreenWord[] = []; hot: Array<{ x: number; y: number; w: number; h: number; go: (double: boolean) => void }> = [];
  boxes: Array<{ x: number; y: number; on: boolean; c: number[] }> = [];
  screen = 'contabilita'; menu = 0; popup: null | { text: string; yes?: () => void } = null;
  focus = ''; field: Record<string, string> = {}; clock = 0; log: string[] = []; typedOver = '';
  list = Array.from({ length: 40 }, (_, i) => ({ codice: String(300 + i * 7), nome: `DITTA PROVA ${String.fromCharCode(65 + (i % 26))}${i}`, piva: String(10000000000 + i * 1234567), on: false }));
  cur = -1; top = 0; busy = 0;
  open?: Ditta; bulk = false; ticks: boolean[] = []; mod = { causale: false, data: false, scelta: '' }; row = -1; pick = ''; k = 0; filter = '';
  done: string[] = []; sent = 0;
  /** Registered sales invoices, month by month, the last one first: [document number, protocol]. */
  registro: Array<Array<[number, number]>> = MESI.map(() => []); mese = -1; azienda = ''; cell = { row: 0, col: '' }; scroll = 0;
  reads = { count: 0, before: 0, now: 0 }; seen = new Set<string>();
  constructor(readonly ditte: Ditta[]) {}

  /** Invoice rows as e-Bridge prepares them: the amounts, then suggestions without amount. */
  lines(f: Invoice): Line[] {
    return f.righe ||= [{ al: '22', c: 75000, conto: '44/15/1' }, { al: '22', c: 3000, conto: '23/125/8' }, { al: '97', c: null, conto: '44/15/1' }, { al: '92', c: null, conto: '44/15/5001' }, { al: '308', c: null, conto: '23/125/8' }];
  }

  put(text: string, x: number, y: number, go?: (double: boolean) => void, c = WHITE, grow = 6) {
    let at = x;
    for (const t of text.split(' ')) { this.words.push({ t, x: at, y: y - 6, w: t.length * 7, h: 12, c }); at += t.length * 7 + 6; }
    if (go) this.hot.push({ x: x - grow, y: y - 11, w: at - x + grow, h: 22, go });
  }
  spot(x: number, y: number, w: number, h: number, go: (double: boolean) => void) { this.hot.push({ x, y, w, h, go }); }

  invoices() {
    const list = this.open!.fatture;
    return this.field.sort ? [...list].sort((a, b) => Number(!!b.nota) - Number(!!a.nota)) : list;
  }
  light(d: Ditta) {
    if (d.fatture.some((f) => f.nota && f.causale !== 8) || d.iva !== '22' || (d.cassa && d.cassa !== '22')) return RED;
    return d.conto && (!d.cassa || d.contoCassa) ? GREEN : YELLOW;
  }

  render() {
    this.words = []; this.hot = []; this.boxes = [];
    if (this.busy > 0) { this.busy--; this.put('ATTENDERE PREGO !!', 800, 500); return; }
    const s = this.screen;
    if (s === 'lista-aziende') {
      this.put('Lista Aziende Contabilità', 19, 92); this.put('Ricerca', 19, 122); this.spot(19, 134, 180, 20, () => { this.focus = 'cerca'; });
      this.put('Codice', 14, 280); this.put('Ragione sociale', 80, 280); this.put('Conferma', 1739, 1022);
      this.ditte.filter((d) => d.codice.startsWith(this.field.cerca || '')).forEach((d, i) => { this.put(d.codice, 14, 305 + i * 25, (double) => { if (double) { this.azienda = d.codice; this.screen = 'filtri'; this.focus = 'filtra'; } }); this.put(d.nome, 80, 305 + i * 25); });
    } else if (s === 'registro') {
      const rows = this.registro[this.mese], from = this.scroll;
      this.put(`Contabilità - AZIENDA: (0${this.azienda}) PROVA - [Variazione Prima Nota]`, 20, 15); this.put(`Periodo IVA 2026 ${MESI[this.mese]} - Registro Vendite`, 102, 110);
      MESI.forEach((m, i) => { if (i % 4 !== 2) this.put(`${m.slice(0, 3)}.`, Math.round(242 + i * 37.45), 170); this.spot(Math.round(239 + i * 37.45), 160, 34, 20, () => { this.mese = i; this.scroll = 0; this.busy = 2; }); });
      this.put('Aggiorna visualizzazione', 960, 170); this.put('Data', 15, 200); this.put('Descrizione aggiuntiva', 1342, 200); this.spot(0, 212, 1900, 800, () => {});
      rows.slice(from, from + 9).forEach(([n, p], i) => { this.put(`Del 15${pad2(this.mese + 1)}2026 n${n} Pr${String(p).slice(0, 2)}...`, 1342, 225 + i * 75); this.put(`Prot. ${p} CLIENTE PROVA`, 1342, 250 + i * 75); this.put(`Prot. ${p} CLIENTE PROVA`, 1342, 275 + i * 75); });
    } else if (s === 'contabilita' || s === 'gestione' || s === 'filtri') {
      this.put(this.azienda ? `Contabilità - AZIENDA: (0${this.azienda}) PROVA` : 'Contabilità', 20, 15); this.put('Prima Nota', 200, 40, () => this.log.push('SBAGLIATO menu')); this.put('Attività periodiche', 300, 40);
      if (this.menu === -1) this.put('Gestione Prima Nota', 520, 300, () => { this.screen = this.azienda ? 'filtri' : 'lista-aziende'; this.focus = this.azienda ? 'filtra' : 'cerca'; this.menu = 0; });
      else if (s === 'contabilita') { this.put('Prima Nota', 390, 130, () => { this.menu = -1; }); this.put('Imm. / Gest. Prima Nota', 390, 150); }
      if (s === 'filtri') {
        this.put('Selezione filtri - Prima nota', 510, 400); this.put('Filtra per', 507, 439); this.put(this.field.filtra === 'R' ? 'R - Registro IVA' : 'D - Data Registrazione', 509, 461);
        if (this.field.anno) this.put(this.field.anno, 520, 522); if (this.field.mese) this.put(`${this.field.mese} - ${MESI[Number(this.field.mese) - 1]}`, 578, 522); if (this.field.tipo === '2') this.put('2 - Registro IVA Vendite/Onorari', 708, 522);
        this.put('Azzera filtri', 1150, 668); this.put('Applica', 1263, 668, () => { this.mese = Number(this.field.mese) - 1; this.screen = 'registro'; this.busy = 3; });
      } this.put('Gestione Contabile', 480, 40); this.put('Collegamenti', 760, 40, () => { this.menu = 1; });
      if (this.menu) this.put('Acquisizione da file XML', 760, 70, () => { this.menu = 2; });
      if (this.menu > 1) {
        this.put('Censimenti massivi FE/COR', 1000, 70);
        this.put('Richieste massive FE/COR', 1000, 92, () => { this.menu = 0; this.screen = 'gestione'; });
        this.put('Acquisizione Fatture Attive', 1000, 114, () => { this.menu = 0; this.screen = 'acquisizione'; });
        this.put('Acquisizione Fatture Passive', 1000, 136, () => this.log.push('SBAGLIATO passive'));
      }
      if (s === 'gestione') { this.put('Gestione richieste massive', 30, 110); this.put('Inserimento richieste', 57, 159, () => { this.screen = 'pianificazione'; }); }
    } else if (s === 'pianificazione' || s === 'selezione') {
      this.put('Pianificazione richieste', 392, 169);
      if (s === 'pianificazione') {
        this.put('Dati Intermediario', 584, 229); this.put('Intermediario', 583, 258);
        this.spot(590, 268, 60, 22, () => { this.focus = 'intermediario'; });
        this.put('Manuale', 394, 292, () => { this.field.manuale = '1'; });
        this.put('Fatture attive', 398, 330, () => { this.field.attive = '1'; }); this.put('Fatture messe a disposizione', 950, 330);
        for (const [i, x] of [385, 661, 936].entries()) { this.put('Dal', x, 392); this.put('Al', x + 121, 392); if (!i) { this.spot(x, 404, 90, 24, () => { this.focus = 'dal'; }); this.spot(x + 121, 404, 90, 24, () => { this.focus = 'al'; }); } }
        if (this.field.dal) this.put(this.field.dal.replace(/^(..)(..)/, '$1/$2/'), 391, 415);
        if (this.field.al) this.put(this.field.al, 510, 415);
        this.put('Data Documento', 409, 460); this.put('Aggiungi aziende', 376, 613, () => { this.screen = 'selezione'; });
        this.put('Conferma', 1396, 890, () => { this.sent = this.list.filter((r) => r.on).length; this.screen = 'gestione'; this.busy = 6; }); this.put('Annulla', 1491, 890);
      } else {
        this.put('Selezione aziende', 382, 218); this.put('Seleziona tutte', 373, 414, () => this.log.push('SBAGLIATO seleziona tutte')); this.put('Deseleziona tutte', 490, 414);
        this.put('Codi...', 400, 446); this.put('Ragione sociale', 454, 446); this.put('Nome', 815, 446); this.put('Partita IVA', 980, 446);
        this.list.slice(this.top, this.top + 13).forEach((r, i) => {
          const y = 476 + i * 25, c = this.top + i === this.cur ? BLUE : WHITE;
          this.put(r.codice, 396, y); this.put(r.nome, 446, y); this.put(r.piva, 976, y); this.boxes.push({ x: 375, y, on: r.on, c });
          this.spot(390, y - 11, 800, 22, () => { this.cur = this.top + i; }); this.spot(368, y - 8, 14, 16, () => { r.on = !r.on; });
        });
        this.put(`Num. aziende : ${this.list.length}`, 358, 825); this.put(`Numero aziende selezionate : ${this.list.filter((r) => r.on).length}`, 519, 825);
        this.put('Conferma', 1050, 825, () => { this.screen = 'pianificazione'; }); this.put('Conferma', 1396, 890, () => this.log.push('SBAGLIATO conferma di sotto'));
      }
    } else if (s === 'prima-nota') {
      const f = this.open!.fatture[this.k];
      this.put('Immissione prima nota', 312, 101); this.put(`Elenco XML Fatture attive azienda : ${this.open!.codice} - ${this.open!.nome}`, 567, 46);
      this.put('Data registrazione', 286, 175); this.put(f.reg.replace(/\//g, ''), 294, 195); this.put('Data documento', 286, 242); this.put(f.doc, 290, 264);
      this.put('N° documento', 737, 242); this.put(f.n, 739, 264); this.put('Protocollo', 946, 242); this.put(String(this.k + 1), 1031, 264);
      this.put('Totale documento', 1204, 314); this.put('Differenza', 1202, 360); const lines = this.lines(f), off = Math.round((78000 - lines.reduce((t, l) => t + (l.c || 0), 0)) * 1.22);
      this.put(`${off < 0 ? '-' : ''}${euro(Math.abs(off))}`, 1309, 381);
      for (const [t, x] of [['N.', 21], ['Imponibile', 119], ['IVA', 255], ['Con', 414], ['Sott', 462], ['Descrizione', 537], ['Tipo', 1020], ['Descrizione aggiuntiva', 1071]] as const) this.put(t, x, 370);
      lines.forEach((l, i) => {
        const y = 395 + i * 25, right = (t: string, x: number) => this.put(t, x - t.length * 7, y);
        this.put(String(i + 1), 21, y); this.put(l.al, 55, y); if (l.c !== null) { right(euro(l.c), 257); right(euro(Math.round(l.c * 0.22)), 371); }
        l.conto.split('/').forEach((p, j) => this.put(p, [381, 414, 462][j], y)); this.put(ACCOUNTS[l.conto] || 'ALTRI RICAVI', 537, y);
        for (const [col, x, w] of [['al', 50, 60], ['c', 112, 146], ['gr', 376, 32], ['con', 410, 48], ['sott', 460, 70]] as const) this.spot(x, y - 11, w, 22, () => { this.cell = { row: i, col }; });
      }); this.put('Registrazione contabile', 300, 660); this.put('Documento XML', 520, 660);
      this.put(`Descrizione: ${f.testo || 'Prestazione professionale resa nel mese di ottobre come da accordi'}`, 300, 720); this.put('Imposta bollo', 900, 800);
      this.put('Saldo conto', 760, 938);
      this.put('Conferma', 1240, 938, () => { this.done.push(`${this.open!.codice}/${f.n}`); if (++this.k >= this.open!.fatture.length) { this.open!.fatture = []; this.screen = 'acquisizione'; } }, YELLOW);
    } else {
      this.put('Acquisizione fatture attive da file XML', 12, 14); this.spot(1870, 2, 48, 26, () => { this.screen = 'contabilita'; }); this.put('Elenca per denominazione', 28, 180); this.put('Elenco aziende', 36, 209); this.put('Nascondi selezione aziende', 374, 47);
      this.ditte.forEach((d, i) => this.put(`${d.codice} - ${d.nome}`, 36, 229 + i * 20, (double) => { if (!double) return; if (d.fatture.length || !d.iva) { this.open = d; this.bulk = false; this.ticks = d.fatture.map(() => false); this.field.sort = ''; } else this.popup = { text: 'Messaggi di controllo contabilizzati' }; }));
      const d = this.open, dx = this.bulk ? 37 : 0;
      if (d) this.put(`Elenco XML Fatture attive azienda : ${d.codice} - ${d.nome}`, 900, 47);
      this.put('Var.multipla XML', 374, 80, () => { this.bulk = !this.bulk; }); this.put('Dati registr.', 394, 110, () => { this.screen = 'dati'; this.mod = { causale: false, data: false, scelta: '' }; this.field.codice = ''; });
      this.put('Cod.IVA/Conti', 652, 110, () => { this.screen = 'iva'; });
      this.put('Ripristina dati', 786, 110, () => { this.popup = { text: 'Attenzione verranno ripristinate tutte le associazioni', yes: () => { this.invoices().forEach((f, i) => { if (this.ticks[i]) f.causale = f.nota ? 8 : 1; }); this.ticks.fill(false); } }; });
      this.put('Seleziona', 345, 140, () => { this.ticks.fill(true); }); this.put('Deseleziona', 411, 140, () => { this.ticks.fill(false); }); this.put(`N. File : ${d?.fatture.length || 0}`, 1700, 140);
      this.put('Incluso', 348 + dx, 165); this.put('Data Invio', 534 + dx, 165); this.put('Data Registrazione', 636 + dx, 165); this.put('Causale', 952 + dx, 165, () => { this.field.sort = '1'; });
      this.put('Tipo documento', 1230 + dx, 165); this.put('Data Docum...', 1362 + dx, 165); this.put('Num. Documento', 1464 + dx, 165); this.put('Tot. Docu', 1600 + dx, 165);
      if (d) this.invoices().forEach((f, i) => {
        const y = 193 + i * 25;
        if (this.bulk) { this.boxes.push({ x: 355, y, on: this.ticks[i], c: WHITE }); this.spot(348, y - 8, 14, 16, () => { this.ticks[i] = !this.ticks[i]; }); }
        this.put(f.doc, 531 + dx, y); this.put(f.reg, 728 + dx, y);
        this.put({ 1: '0001 - EMESSA PARCELLA', 2: '0002 - PARCELLA CON INCASSO', 8: '0008 - NOTA CREDITO A CLIENTE', 5: '0005 - FATTURA DI VENDITA' }[f.causale]!, 970 + dx, y);
        this.put(f.nota ? 'TD04-Nota di credito' : f.vendita ? 'TD01-Fattura' : 'TD06-Parcella', 1224 + dx, y); this.put(f.doc, 1382 + dx, y); this.put(f.n, 1500 + dx, y);
      });
      this.put('Dettaglio', 370, 590);
      if (d) this.put('Acquisisci XML >>', 1744, 590, () => { this.log.push(`acquisisci ${d.codice}`); this.popup = { text: 'La progressione dei documenti non è sequenziale', yes: () => { this.screen = 'prima-nota'; this.k = 0; } }; }, this.light(d));
      if (s === 'dati') this.renderDati(d!); else if (s !== 'acquisizione') this.renderIva(d!);
    }
    if (this.popup) {
      this.hot = []; const p = this.popup;
      this.put(p.text, 700, 480);
      if (p.yes) { this.put('Si vuole proseguire?', 700, 510); this.put('Sì', 900, 510, () => { this.popup = null; p.yes!(); }); this.put('No', 960, 510, () => { this.log.push('risposto No'); this.popup = null; }); }
      else this.put('Chiudi', 900, 600, () => { this.popup = null; });
    }
  }

  renderDati(d: Ditta) {
    this.words = this.words.filter((w) => w.y > 700 || w.x < 340); this.hot = [];
    this.put('Impostazione dati registrazioni', 524, 277); this.put('Modifica data registrazione', 564, 352, () => { this.mod.data = true; }); this.put('Impostazione data registrazione', 552, 376);
    this.put(this.mod.scelta || 'Uguale alla data invio', 560, 399); this.put('Data di registrazione', 956, 376); this.spot(925, 388, 20, 22, () => { this.field.combo = '1'; });
    if (this.field.combo) { this.put('Uguale alla data del documento', 560, 420, () => { this.mod.scelta = 'Uguale alla data del documento'; this.field.combo = ''; }); }
    this.put('Modifica causale', 775, 443, () => { this.mod.causale = true; }); this.put('Codice', 754, 469); this.put('Causale', 822, 469); this.spot(750, 482, 60, 22, () => { this.focus = 'codice'; });
    this.put('Modifica attività e filiale', 543, 537, () => { this.field.sposta = '1'; }); this.put('Att', 551, 558); this.put('Descrizione', 589, 558); this.put('Filiale', 552, 611); this.put('Descrizione', 595, 611);
    this.spot(548, 570, 30, 22, () => { this.focus = 'att'; }); this.spot(548, 624, 34, 22, () => { this.focus = 'filiale'; });
    if (this.field.sposta && this.field.att) this.put('Servizi forniti', 595, 580);
    if (this.field.sposta && this.field.filiale) { this.put(this.field.filiale, 560, 634); this.put(d.filiali?.[this.field.filiale] || '', 595, 634); }
    if (this.field.codice) { this.put(this.field.codice, 760, 493); this.put('PARCELLA CON INCASSO', 825, 493); }
    this.put('Annulla', 1338, 775, () => { this.field.sposta = ''; this.screen = 'acquisizione'; });
    this.put('Conferma', 1253, 775, () => {
      this.invoices().forEach((f, i) => { if (!this.ticks[i]) return; if (this.mod.causale && this.field.codice) f.causale = Number(this.field.codice); if (this.mod.data && /documento/.test(this.mod.scelta)) f.reg = f.doc; if (this.field.sposta) f.filiale = this.field.filiale; });
      this.field.sposta = '';
      this.ticks.fill(false); this.screen = 'acquisizione'; this.busy = 1; void d;
    });
  }

  renderIva(d: Ditta) {
    this.words = this.words.filter((w) => w.y > 780 || w.x < 340); this.hot = [];
    this.put('Associazione massiva codici IVA e Conti', 366, 167);
    for (const [t, x] of [['Aliquota', 356], ['Descrizione/Rif.Norm..', 421], ['Natura', 578], ['Cod. IVA', 760], ['Descrizione codice IVA', 836], ['Conto', 1016], ['Descrizione conto', 1130]] as const) this.put(t, x, 256);
    const rows = [{ cassa: false, iva: d.iva, conto: d.conto }, ...(d.cassa ? [{ cassa: true, iva: d.cassa, conto: d.contoCassa }] : [])];
    rows.forEach((r, i) => {
      const y = 280 + i * 25;
      this.put('22,00', 376, y); if (r.cassa) this.put('Cassa previdenza', 416, y); this.put(r.iva, 806, y); this.put('ALIQUOTA 22%', 836, y);
      if (r.conto) { const [n, name] = r.conto.split('|'); this.put(n.replace(/\//g, ' / '), 1035, y); this.put(name.slice(0, 18) + '...', 1130, y); }
      this.spot(736, y - 10, 16, 20, () => { this.row = i; this.screen = 'lista-iva'; this.filter = ''; this.focus = 'ricerca'; }); this.spot(992, y - 10, 16, 20, () => { this.row = i; this.screen = 'lista-conti'; this.filter = ''; });
    });
    this.put('Conferma', 1253, 700, () => { this.screen = 'acquisizione'; this.ticks.fill(false); });
    if (this.screen === 'iva') return;
    this.words = this.words.filter((w) => w.y > 780 || w.x < 340); this.hot = [];
    const iva = this.screen === 'lista-iva';
    this.put(iva ? 'Lista analitica codici IVA' : 'Lista analitica conti', 368, 238); this.put('Preferiti', 350, 420); this.put('Preferiti', 1100, 420);
    if (!iva) this.put('Passivo', 403, 387, () => { this.filter = 'passivo'; });
    const items = iva ? ['10 ALIQUOTA 10%', '22 ALIQUOTA 22%'].filter((t) => t.startsWith(this.filter)) : this.filter ? ['23/125/ 8 Debiti verso cassa previdenza'] : ['44/15/ 1 Prestazioni di servizi Italia', '44/15/ 7 Conto speciale prova'];
    items.forEach((t, i) => this.put(t, 430, 450 + i * 22, () => { this.pick = t; }, this.pick === t ? BLUE : WHITE));
    this.put(iva ? 'Num. codici IVA : 2' : 'Num. conti : 2', 360, 690);
    this.put('Conferma', 900, 690, () => {
      const value = iva ? this.pick.split(' ')[0] : this.pick.replace(/\/ /g, '/').replace(/ /, '|');
      if (iva) { if (this.row) { this.popup = { text: 'Il codice non concorre al calcolo della cassa previdenza', yes: () => { d.cassa = value; } }; } else d.iva = value; }
      else if (this.row) d.contoCassa = value; else d.conto = value;
      this.pick = ''; this.screen = 'iva';
    });
  }

  type(text: string) {
    if (this.screen === 'prima-nota' && this.cell.col) {
      const line = this.lines(this.open!.fatture[this.k])[this.cell.row], at = ['gr', 'con', 'sott'].indexOf(this.cell.col);
      if (this.cell.col === 'al') line.al = text; else if (at < 0) line.c = Math.round(Number(text.replace(',', '.')) * 100);
      else line.conto = line.conto.split('/').map((p, i) => (i === at ? text : p)).join('/');
      return;
    }
    if (this.focus === 'ricerca') this.filter = text; else this.field[this.focus] = text;
    if (this.focus === 'dal') this.field.al = this.field.al || '21122026';
  }
  key(keys: string[], repeat = 1) {
    const k = keys.join('+');
    if (k === 'tab') {
      const f = this.open?.fatture[this.k], col = this.cell.col;
      if (this.screen === 'filtri') this.focus = ({ filtra: 'anno', anno: 'mese', mese: 'tipo' } as Record<string, string>)[this.focus] || '';
      if (this.screen === 'prima-nota' && f) this.cell.col = { al: 'c', gr: 'con', con: 'sott' }[col] || '';
    }
    if (this.screen === 'registro') {
      const last = Math.max(0, this.registro[this.mese].length - 9);
      this.scroll = k === 'ctrl+home' ? 0 : k === 'ctrl+end' ? last : k === 'pagedown' ? Math.min(last, this.scroll + 9 * repeat) : this.scroll;
    }
    for (let i = 0; i < repeat; i++) {
      if (this.screen !== 'selezione') continue;
      if (k === 'down') this.cur++; else if (k === 'up') this.cur--; else if (k === 'space') this.list[this.cur].on = !this.list[this.cur].on;
      else if (k === 'pagedown') { this.top = Math.min(this.top + 13, this.list.length - 13); this.cur = Math.min(this.cur + 13, this.list.length - 1); }
      this.cur = Math.max(0, Math.min(this.list.length - 1, this.cur));
    }
  }

  io(companies: Company[], stop = () => false) {
    return {
      now: () => this.clock, sleep: async (ms: number) => { this.clock += ms; }, shouldStop: stop, readCompanies: async () => companies,
      postBridgeAction: async (path: string, b: any) => {
        this.clock += 60;
        if (path === '/screen/ebridge-review') {
          return { ok: true, dataUrl: 'data:image/jpeg;base64,FAKE' };
        }
        if (path === '/files/tabellone-draft') {
          this.log.push('copia ' + [b.codice,b.numero,b.data,b.controllo,b.buchi].join('|'));
          return { ok:true, path:'Download/prospetto.xlsx' };
        }
        if (path === '/screen/text') {
          this.render();
          // Measured on real frames: a full read costs the whole window, the new one only the texts that changed.
          const words = this.words.map((w) => `${w.t}|${w.x}|${w.y}|${w.c}`);
          this.reads.count++; this.reads.before++; this.reads.now += words.filter((w) => !this.seen.has(w)).length / Math.max(1, words.length);
          this.seen = new Set(words); return { ok: true, words: this.words, width: 1918, height: 1078, inputTarget: { hwnd: 1 } }; }
        if (path === '/screen/boxes') { this.render(); return { ok: true, boxes: this.boxes.filter((x) => x.x >= b.x && x.x <= b.x + b.w && x.y >= b.y && x.y <= b.y + b.h) }; }
        if (path === '/action/click') {
          this.render();
          const x = (b.x / 1000) * 1918, y = (b.y / 1000) * 1078;
          const hit = [...this.hot].reverse().find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
          if (hit) hit.go(!!b.doubleClick); else this.log.push(`clic a vuoto ${Math.round(x)},${Math.round(y)} in ${this.screen}`);
        } else if (path === '/action/keys') this.key(b.keys, b.repeat);
        else if (path === '/action/key-sequence') for (const st of b.steps) if (st.text) this.type(st.text); else this.key(st.keys);
        return { ok: true };
      },
    };
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const inv = (n: string, more: Partial<Invoice> = {}): Invoice => ({ n, doc: '15/10/2026', reg: '20/11/2026', causale: 1, ...more });
const ditta = (codice: string, nome: string, fatture: Invoice[], more: Partial<Ditta> = {}): Ditta => ({ codice, nome, fatture, iva: '308', cassa: '', conto: '', contoCassa: '', ...more });

export async function checkEbridge(check: (name: string, ok: boolean, detail?: string) => void): Promise<void> {
  const run = async (fake: FakeEbridge, order: RunnerOptions['order'], companies: Company[], more: Partial<RunnerOptions> = {}) => {
    const queue: { v: RunnerOptions['queue'] } = { v: more.queue || [] };
    const res = await runEbridgeOrder(fake.io(companies), { order, speed: 'fast', confirm: () => false, approvedOnce: false, today: new Date(2026, 11, 21), log: () => {}, ...more, queue: queue.v, onQueue: (q) => { queue.v = q; } });
    return { ...res, queue: queue.v };
  };

  // ---- step 1: requests
  const fake = new FakeEbridge([]);
  const wanted = [2, 5, 13, 26, 39].map((i) => ({ codice: fake.list[i].codice, nome: fake.list[i].nome, piva: fake.list[i].piva }));
  fake.list[5].on = true; // already ticked by a person
  const asked = await run(fake, 'richieste', [...wanted, { codice: '9999', nome: 'NON ESISTE', piva: '' }], { confirm: () => true });
  check('e-Bridge richieste: si ferma prima di Conferma', asked.status === 'awaiting_confirm' && !fake.sent && !!asked.target, asked.message);
  check('e-Bridge richieste: spunta solo le aziende dell’elenco', fake.list.filter((r) => r.on).map((r) => r.codice).join() === wanted.map((w) => w.codice).join() && !fake.log.some((l) => /SBAGLIATO/.test(l)), fake.log.join('; '));
  check('e-Bridge richieste: manuale, attive, intermediario e date', fake.field.manuale + fake.field.attive + fake.field.intermediario === '111' && fake.field.dal === '01102026' && fake.field.al === '21122026');
  const incomplete = new FakeEbridge([]);
  const active = { attiva: true, numero: '', data: '', controllo: '', note: '', annotazioni: '', trimestri: [] };
  const subset = await run(incomplete, 'richieste', [...wanted, { codice: '9999', nome: 'NON ESISTE', piva: '' }].map(c => ({ ...c, tabellone: active })));
  check('Tabellone: una ditta mancante blocca l’invio massivo', subset.status === 'blocked' && !incomplete.sent && subset.message.includes('9999'), subset.message);
  const full = new FakeEbridge([]);
  full.list = Array.from({ length: 519 }, (_, index) => ({
    codice: String(1000 + index), nome: 'DITTA PROVA ' + index, piva: String(12345678000 + index), on: false,
  }));
  const roster = full.list.filter((_,index) => index % 3 === 1).slice(0,149).map(c => ({ ...c, tabellone: active }));
  const bulkRun = await run(full, 'richieste', roster);
  const selected = full.list.filter(c => c.on).map(c => c.codice);
  check('Tabellone: invia per tutte e sole le 149 ditte abilitate',
    bulkRun.status === 'completed' && full.sent === 149 && selected.join() === roster.map(c => c.codice).join(),
    bulkRun.message + ' selezionate: ' + selected.length);
  const sent = await run(fake, 'richieste', wanted, { confirm: () => true, approvedOnce: true, queue: asked.queue });
  check('e-Bridge richieste: dopo l’OK invia una volta sola', sent.status === 'completed' && fake.sent === 5, sent.message);

  // ---- step 2: fix and register
  const shop = () => new FakeEbridge([
    ditta('601', 'ALFA PROVA SRL', [inv('1'), inv('2'), inv('4')], { cassa: '308' }),
    ditta('602', 'BETA PROVA SRL', [inv('7', { causale: 5, vendita: true })], { conto: '44/571/5|Vendite prodotti finiti' }),
    ditta('603', 'GAMMA PROVA SRL', [inv('1'), inv('1A', { nota: true, causale: 8 })], { filiali: { 2: 'SEDE DUE', 3: 'NOTE DI CREDITO' } }),
    ditta('604', 'AZIENDA DI UN COLLEGA', [inv('1')]),
    ditta('605', 'DELTA PROVA SRL', []),
    ditta('606', 'EPSILON PROVA SRL', [inv('3')]),
  ]);
  const excel = companiesFromCells({ A1: 'Codice', B1: 'Ragione sociale', C1: 'Partita IVA', D1: 'Conto', E1: 'Nome conto', F1: 'Fermati',
    A2: '601', B2: 'ALFA PROVA SRL', C2: '1234567890', A3: '602', B3: 'BETA PROVA SRL', A4: '603', B4: 'GAMMA PROVA SRL', A5: '605', B5: 'DELTA PROVA SRL', A6: '606', B6: 'EPSILON PROVA SRL', D6: '44/15/7', E6: 'Conto speciale prova' });
  check('Excel aziende: zero iniziale della P.IVA ed eccezioni', excel.length === 5 && excel[0].piva === '01234567890' && excel[4].conto?.numero === '44/15/7' && !excel[0].conto);
  const work = shop();
  const [alfa, beta, gamma, collega, , epsilon] = work.ditte;
  const [plain, credit] = gamma.fatture;
  const all = [...alfa.fatture, ...beta.fatture, ...epsilon.fatture];
  const res = await run(work, 'acquisizione', excel);
  check('e-Bridge acquisizione: registra tutto quello che è a posto', res.status === 'completed' && work.done.join() === '601/1,601/2,601/4,602/7,603/1,603/1A,606/3', `${res.message} | ${work.done.join()} | ${work.log.join('; ')}`);
  check('e-Bridge acquisizione: causale, date, codici e conti', all.every((f) => f.reg === f.doc) && all.every((f) => f.causale === (f.vendita ? 5 : 2))
    && alfa.iva + alfa.cassa === '2222' && alfa.conto.startsWith('44/15/1|') && alfa.contoCassa.startsWith('23/125/8') && beta.conto.startsWith('44/571/5') && epsilon.conto.startsWith('44/15/7'), JSON.stringify([alfa, beta, epsilon]));
  check('e-Bridge acquisizione: nota di credito nella sua filiale, la fattura no', credit.causale === 8 && credit.filiale === '3' && !plain.filiale && plain.causale === 2, JSON.stringify([plain, credit]));
  const noBranch = shop(); noBranch.ditte[2].filiali = { 2: 'SEDE DUE' };
  const alone = await run(noBranch, 'acquisizione', excel.slice(2, 3));
  check('e-Bridge acquisizione: senza filiale per le note non registra e dice cosa fare', !noBranch.done.length && !noBranch.ditte[2].fatture[1].filiale && /filiale/.test(alone.queue[0]?.note || ''), alone.message);
  check('e-Bridge acquisizione: non tocca le aziende fuori elenco', collega.fatture[0].causale === 1 && !work.log.includes('acquisisci 604'));

  const gate = shop();
  const first = await run(gate, 'acquisizione', excel.slice(0, 1), { confirm: () => true });
  check('e-Bridge conferma: non acquisisce senza OK', first.status === 'awaiting_confirm' && !gate.log.includes('acquisisci 601'), first.message);
  const second = await run(gate, 'acquisizione', excel.slice(0, 1), { confirm: () => true, approvedOnce: true, queue: first.queue });
  check('e-Bridge conferma: un OK vale per un solo pulsante', second.status === 'awaiting_confirm' && gate.log.includes('acquisisci 601') && !gate.done.length, second.message);

  // The spoken order inside the real agent: Excel read through the bridge, no AI call, resumes with the green button.
  const live = shop();
  const bridge = live.io([]);
  let aiCalls = 0;
  const order = (cp: Partial<AutonomousTaskCheckpoint>, ok = false) => runAutonomousDesktopLoop(
    { taskId: 't', goal: 'registra le fatture di vendita', details: '', speedMode: 'fast', controlMode: 'full', requireSaveConfirm: true, stepCount: 0, maxSteps: 60, scratchpad: '', recentHistory: [], lastStepFeedback: '', progressSummary: '', status: 'running', pauseReason: '', updatedAt: '', ...cp } as unknown as AutonomousTaskCheckpoint,
    { approvedSaveOnce: ok, shouldStopOrPause: () => 'none', onCheckpointUpdate: () => {}, onActionLog: () => {} } as unknown as Parameters<typeof runAutonomousDesktopLoop>[1], '',
    { sleep: async () => {}, saveCheckpoint: () => {}, requestAgentStep: async () => { aiCalls++; return { ok: false }; },
      postBridgeAction: async (path, body) => path === '/files/read' ? { ok: true, cells: { A1: 'Codice', B1: 'Ragione sociale', A2: '602', B2: 'BETA PROVA SRL' } } : path === '/windows/lower-self' ? { ok: true } : bridge.postBridgeAction(path, body) });
  const step1 = await order({});
  const step2 = await order(step1.checkpoint, true);
  const step3 = await order(step2.checkpoint, true);
  check('e-Bridge nell’agente: ordine a voce, zero AI, due OK e finisce', step1.status === 'awaiting_confirm' && !!step1.checkpoint.pendingSaveTarget && step2.status === 'awaiting_confirm' && step3.status === 'completed' && live.done.join() === '602/7' && aiCalls === 0, `${step1.summary} | ${step2.summary} | ${step3.summary}`);

  // Pause cuts the command in flight; a quick "continua" clears the signal, but the old run must still end.
  const cut = new AbortController();
  const cutShop = shop();
  const cutBridge = cutShop.io([]);
  let sentAfter = 0;
  const cutRun = await runAutonomousDesktopLoop(
    { ...step1.checkpoint, pendingSaveTarget: null, queueState: [], status: 'running' }, { shouldStopOrPause: () => 'none', abortSignal: cut.signal, getRequireSaveConfirm: () => false, onCheckpointUpdate: () => {}, onActionLog: () => {} } as unknown as Parameters<typeof runAutonomousDesktopLoop>[1], '',
    { sleep: async () => {}, saveCheckpoint: () => {}, postBridgeAction: async (path, body) => {
      if (cut.signal.aborted) sentAfter++;
      if (path === '/files/read') return { ok: true, cells: { A1: 'Codice', B1: 'Ragione sociale', A2: '602', B2: 'BETA PROVA SRL' } };
      if (path === '/action/click') { cut.abort(); return { ok: false, error: 'Operazione interrotta dall’utente.' }; }
      return path === '/windows/lower-self' ? { ok: true } : cutBridge.postBridgeAction(path, body);
    } });
  check('e-Bridge: pausa a metà comando, si ferma e non manda altro', cutRun.status === 'paused' && sentAfter === 0 && !cutShop.done.length, `${cutRun.status} ${sentAfter} ${cutRun.summary}`);

  // ---- extra costs: one more row, the same amount off the first one
  const withText = async (testo: string, companies = excel.slice(0, 1), righe?: Line[]) => {
    const fake = shop(); fake.ditte[0].fatture = [inv('1', { testo, righe })];
    const only = fake.ditte[0].fatture[0];
    const res = await run(fake, 'acquisizione', companies);
    return { res, done: fake.done.length, righe: (only.righe || []).filter((r) => r.c !== null).map((r) => `${r.al}:${r.c}:${r.conto}`).join(' ') };
  };
  const stamp = await withText('Prestazione professionale del mese di ottobre Bollo 2,00');
  check('e-Bridge: bollo, riga da 2,00 su 47/5/9 e prima riga 748,00', stamp.done === 1 && stamp.righe === '22:74800:44/15/1 22:3000:23/125/8 22:200:47/5/9', stamp.righe + stamp.res.message);
  const twice = await withText('Prestazione professionale del mese di ottobre Bollo 2,00', undefined, [{ al: '22', c: 74800, conto: '44/15/1' }, { al: '22', c: 3000, conto: '23/125/8' }, { al: '22', c: 200, conto: '47/5/9' }]);
  check('e-Bridge: bollo già messo, non lo mette due volte', twice.done === 1 && twice.righe.split(' ').length === 3 && twice.righe.startsWith('22:74800'), twice.righe);
  const wrongAccount = await withText('Prestazione professionale del mese di ottobre Bollo 2,00', undefined, [{ al: '22', c: 74800, conto: '44/15/1' }, { al: '22', c: 3000, conto: '23/125/8' }, { al: '92', c: 200, conto: '44/15/1' }]);
  check('e-Bridge: 2,00 già su un altro conto, si ferma', !wrongAccount.done && wrongAccount.res.status === 'blocked' && /altro conto/.test(wrongAccount.res.message), wrongAccount.res.message);
  const trip = await withText('Consulenza tecnica del mese di ottobre Trasporto 1,00 15,50 15,50 22,00');
  check('e-Bridge: trasporto senza conto nel foglio, si ferma e lo chiede', !trip.done && /Conto trasporto/.test(trip.res.nextCheck || '') && !trip.res.reviewFrame, trip.res.message);
  const tripOk = await withText('Consulenza tecnica del mese di ottobre Trasporto 1,00 15,50 15,50 22,00', [{ ...excel[0], contoTrasporto: { numero: '44/20/3', nome: '' } }]);
  check('e-Bridge: trasporto con il conto del foglio', tripOk.done === 1 && tripOk.righe === '22:73450:44/15/1 22:3000:23/125/8 22:1550:44/20/3', tripOk.righe + tripOk.res.message);
  const vague = await withText('Prestazione professionale di ottobre con bollo a carico del cliente');
  check('e-Bridge: bollo senza importo, si ferma su quella fattura', vague.res.status === 'blocked' && !vague.done && /bollo/.test(vague.res.message) && !!vague.res.reviewFrame && !vague.res.nextCheck, vague.res.message);
  check('Spese nel testo: pagine sovrapposte, doppioni e parole miste', extraCosts(['a\nBollo 2,00', 'Bollo 2.00 €\nb']).bollo && !extraCosts(['Bollo 2,00', 'Bollo 2.00']).why
    && !!extraCosts(['Bollo 2,00\nBollo 2,00']).why && !!extraCosts(['Bollo e trasporto 2,00']).why && !!extraCosts(['Spese anticipate 30,00']).why && !!extraCosts(['Trasporto 15,00 18,00']).why
    && extraCosts(['Spedizione 1.234,56']).trasporto === 123456 && !extraCosts(['Imposta bollo\nSpese accessorie']).why);

  // ---- step 3: holes, from the invoices window to the answer
  const months = () => { const all = shop(); let p = 0, n = 0;
    for (let m = 0; m < 12; m++) { for (let i = 0; i < 30; i++) { p++; n++; if (m === 9 && i === 14) n += 2; all.registro[m].unshift([n, p]); } }
    return all; };
  const book = months(); book.screen = 'acquisizione';
  const found = await run(book, 'buchi', excel, { about: 'beta prova' });
  check('e-Bridge buchi: apre da solo l’azienda, gira i mesi e trova i numeri', found.status === 'completed' && book.azienda === '602' && /Mancano: 285, 286\./.test(found.message) && !book.log.some((l) => /SBAGLIATO/.test(l)), `${found.message} | ${book.log.join('; ')}`);
  check('e-Bridge buchi: si ferma al mese da cui i numeri tornano', book.mese === 9 && book.reads.count < 40, `mese ${book.mese}, letture ${book.reads.count}`);
  const other = months(); other.azienda = '601';
  const mixed = await run(other, 'buchi', excel, { about: '602' });
  check('e-Bridge buchi: aperta un’altra azienda, non mischia', mixed.status === 'blocked' && /601/.test(mixed.message), mixed.message);
  check('e-Bridge buchi: nome non chiaro, chiede', /Non trovo/.test((await run(months(), 'buchi', excel, { about: 'nessuno mai' })).message) && /Di quale azienda/.test((await run(months(), 'buchi', excel)).message));
  check('Ordine buchi: prende il nome dell’azienda', holesCompany('Controlla i buchi dell’azienda Beta Prova') === 'beta prova' && holesCompany('controlla i buchi di 602') === '602' && !holesCompany('controlla i buchi di oggi') && parseEbridgeOrder('controlla i buchi di 602') === 'buchi' && !parseEbridgeOrder('come controllo i buchi di 602'));
  const board = companiesFromCells({
    A2:'NOMINATIVI', B2:'Codice', F2:'3° trim.', H2:'Automatizza', I2:'N. ultima FATTURA', J2:'DATA ULTIMA FT', L2:'NOTE',
    A3:'Beta Prova', B3:'00602', F3:'MENSILE', I3:'582/360A', J3:'46022', L3:'Manca delega',
  });
  const consulted = await run(months(), 'tabellone', board, { about: '00602' });
  check('Tabellone: numero composto, trimestre e note si leggono senza azioni desktop',
    consulted.status === 'completed' && ['582/360A','MENSILE','Manca delega','31/12/2025'].every(v => consulted.message.includes(v)), consulted.message);
  check('Tabellone: righe senza Sì escluse dalle richieste', (await run(months(), 'richieste', board)).status === 'blocked');
  check('Tabellone: comando specifico per la copia',
    parseEbridgeOrder('prepara il tabellone di 602') === 'prepara-tabellone' && !parseEbridgeOrder('non prepara il tabellone di 602'));
  const ledger = months();
  const proposal = await run(ledger, 'prepara-tabellone', board, { about: '602' });
  check('Tabellone: dal registro alla copia per il codice richiesto', proposal.status === 'completed' &&
    ledger.log.includes('copia 602|362|15122026|21122026|285,286') && proposal.message.includes('prospetto.xlsx'), proposal.message + ' ' + ledger.log.slice(-3).join());
  const saving = work.reads.before / work.reads.now;
  check('e-Bridge velocità: legge molto meno schermo di prima', saving > 2.5, `${work.reads.count} letture, schermo letto ${saving.toFixed(1)} volte meno`);
  if (process.env.TEMPI) console.log(`acquisizione: ${work.reads.count} letture per ${work.done.length} fatture, equivalenti a ${work.reads.now.toFixed(1)} finestre intere (prima ${work.reads.before}); altre attese ${(work.clock / 1000).toFixed(0)} s | buchi: ${book.reads.count} letture = ${book.reads.now.toFixed(1)} finestre; attese ${(book.clock / 1000).toFixed(0)} s`);

  const strange = shop(); strange.popup = { text: 'Domanda mai vista', yes: () => {} };
  check('e-Bridge: domanda sconosciuta, non risponde', (await run(strange, 'acquisizione', excel)).status === 'blocked' && !!strange.popup);
  const halted = await runEbridgeOrder(shop().io(excel, () => true), { order: 'acquisizione', speed: 'fast', confirm: () => false, approvedOnce: false, today: new Date(), queue: [], onQueue: () => {}, log: () => {} });
  check('e-Bridge: Stop ferma subito', halted.status === 'paused');

  // ---- Google Sheet: the real script text runs on a fake Google, and the app reads its answer
  const journal: unknown[][] = [];
  let controlValues: unknown[] = ['', '', ''];
  const script = new Function('SpreadsheetApp', 'ContentService', 'PropertiesService', 'LockService', 'Utilities',
    `${buildSheetScript('segreta')}; return { doGet, doPost };`);
  const exec = 'https://script.google.com/macros/s/AKfy_1-2/exec';
  const table = [['Codice', 'Ragione sociale', 'Partita IVA', 'Conto', 'Nome conto', 'Automatizza', 'N. ultima fattura','Data ultima FT','Ultimo controllo'], ['601', 'ALFA PROVA SRL', '01234567890', '', '', 'Sì']];
  const google = ((async (url: string, init?: RequestInit) => {
    const tabs = {
      Aziende: {
        getDataRange: () => ({ getDisplayValues: () => table }),
        getRange: () => ({
          getValues: () => [controlValues], getFormulas: () => [['','','']],
          setNumberFormats: () => {}, setValues: ([row]: unknown[][]) => { controlValues = row; },
        }),
      },
      'Memoria Ponte': {
        getLastRow: () => journal.length + 1,
        getRange: () => ({ getDisplayValues: () => journal.map(r => r.map(v => String(v).replace(/^'/,''))) }),
        appendRow: (row: unknown[]) => journal.push(row),
      },
    };
    const handler = script(
      { flush: () => {}, openById: () => ({
        getUrl: () => 'https://docs.google.com/spreadsheets/d/x/edit', getSpreadsheetTimeZone: () => 'Europe/Rome',
        getSheetByName: (name: keyof typeof tabs) => tabs[name],
      }) },
      { MimeType: { JSON: 1 }, createTextOutput: (t: string) => ({ setMimeType: () => t }) },
      { getScriptProperties: () => ({ getProperty: () => 'spreadsheet-test' }) },
      { getScriptLock: () => ({ waitLock: () => {}, hasLock: () => true, releaseLock: () => {} }) },
      { parseDate: (date: string) => new Date(date), formatDate: (date: Date) => date.toISOString().slice(0,10) },
    );
    return new Response(init?.method === 'POST'
      ? handler.doPost({postData: {contents: init.body}})
      : handler.doGet({parameter: {k: new URL(url).searchParams.get('k')}}));
  }) as unknown) as typeof fetch;
  const before = await readCompanySheet(sheetLink(exec, 'segreta'), google);
  table[1][3] = '44/15/7';
  const after = await readCompanySheet(sheetLink(exec, 'segreta'), google);
  check('Foglio Google: la modifica si vede alla lettura dopo', before.companies[0].piva === '01234567890' && !before.companies[0].conto && after.companies[0].conto?.numero === '44/15/7' && after.url.startsWith('https://docs.google.com/'));
  const note = { code:'00601', note:'=Verifica reparto', kind:'Appunto' as const, id:'appunto-prova' };
  const authorized = sheetLink(exec, 'segreta');
  await writeCompanySheet(authorized, note, google);
  await writeCompanySheet(authorized, note, google);
  const noted = await readCompanySheet(authorized, google);
  check('Memoria Google: appunto letterale, codice con zeri e invio ripetuto', journal.length === 1 &&
    journal[0][3] === "'=Verifica reparto" && noted.memoryWritable &&
    noted.companies[0].memoria?.[0] === 'Appunto: =Verifica reparto');
  const denied = await writeCompanySheet(sheetLink(exec, 'sbagliata'), note, google).then(() => false, () => true);
  const unknown = await writeCompanySheet(authorized, { ...note, code:'999', id:'altra-ditta' }, google).then(() => false, () => true);
  check('Memoria Google: blocca chiave o ditta errata', denied && unknown && journal.length === 1);
  const control = {
    code:'601', name:'ALFA PROVA SRL', number:'106', date:'15122026', checked:'21122026',
    id:'controllo-prova', kind:'Controllo' as const, note:'Da verificare in AdE: 105',
  };
  await writeCompanySheet(authorized, control, google);
  await writeCompanySheet(authorized, control, google);
  const old = await writeCompanySheet(authorized, { ...control, id:'controllo-vecchio', checked:'14122026' }, google)
    .then(() => false, () => true);
  check('Tabellone Google: aggiorna controllo e registra i salti una volta', controlValues[0] === '106' &&
    journal.length === 2 && String(journal[1][3]).includes('Da verificare in AdE: 105') && old);
  const refused = await readCompanySheet(sheetLink(exec, 'sbagliata'), google).catch((e) => String(e.message));
  const login = await readCompanySheet(exec, (async () => new Response('<html>Accedi</html>')) as unknown as typeof fetch).catch((e) => String(e.message));
  check('Foglio Google: senza chiave o senza permesso non legge e dice perché', /chiave/.test(String(refused)) && /Chiunque/.test(String(login)));
  check('Foglio Google: accetta solo link di Apps Script', sheetLink(`${exec}?k=altra`, 'segreta') === `${exec}?k=altra` && sheetLink('https://script.google.com/a/macros/studio.it/s/AK1/exec', 'x').endsWith('exec?k=x')
    && !sheetLink('https://esempio.it/macros/s/AK1/exec', 'x') && !sheetLink('https://script.google.com/macros/s/AK1/dev', 'x') && !sheetLink('ciao', 'x'));

  const saved = new Map<string, string>();
  const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) } });
  const newPc = savedSheetLink();
  buildSheetScript(); // "Copia script" makes the key
  const own = savedSheetLink();
  const oldDeployment = 'https://script.google.com/macros/s/AKfycbwD6a_8IIIOaMVGw5MglIt17ZZOejuG-NdTndAJr_2flGL0kfaru_tapQS7vzU4wrBP/exec?k=esistente';
  saveSheetLink(oldDeployment);
  const migrated = savedSheetLink();
  saveSheetLink(exec + '?k=personalizzato');
  const custom = savedSheetLink();
  saveSheetLink('');
  const unlinked = savedSheetLink();
  if (realStorage) Object.defineProperty(globalThis, 'localStorage', realStorage); else delete (globalThis as { localStorage?: unknown }).localStorage;
  check('Foglio Google: collegato da solo dove c’è la chiave, "Scollega" resta scollegato', newPc === '' && /\/exec\?k=[\w-]{36}$/.test(own) && unlinked === '', `${newPc}|${unlinked}`);

  check('Foglio Google: migra solo il vecchio deployment predefinito e conserva la chiave', !!migrated && migrated !== oldDeployment &&
    migrated.split('?')[0] === own.split('?')[0] && new URL(migrated).searchParams.get('k') === 'esistente' && custom === exec + '?k=personalizzato');

  // ---- pure rules
  check('Buchi nei numeri', findHoles([[101, 1], [102, 2], [104, 3], [105, 4], [108, 5]].map(([numero, protocollo]) => ({ numero, protocollo }))).join() === '103,106,107');
  check('Aziende: due codici con la stessa P.IVA restano distinte', !sameCompany({ codice: '7001', nome: 'PROVA SRL', piva: '12345678901' }, { codice: '7002', nome: 'PROVA SRL', piva: '12345678901' }) && sameCompany({ codice: '7103', nome: 'PROVA SRL', piva: '12345678901' }, { codice: '1103', nome: 'PROVA SRL', piva: '12345678901' }));
  const w = (t: string, x: number) => ({ t, x, y: 10, w: t.length * 7, h: 12 });
  check('Testo: "Seleziona" non è "Deseleziona"', !findText([w('Deseleziona', 10)], 'Seleziona') && !!findText([w('Se1eziona', 10)], 'Seleziona'));
  check('Semaforo dei pulsanti', semaphore(RED) === 'rosso' && semaphore(YELLOW) === 'giallo' && semaphore(GREEN) === 'verde' && semaphore([240, 240, 240]) === 'altro');
  check('Ordini e-Bridge a voce', parseEbridgeOrder('Fai la scaletta di oggi') === 'scaletta' && parseEbridgeOrder('fai le richieste') === 'richieste' && parseEbridgeOrder('registra le fatture di vendita') === 'acquisizione'
    && parseEbridgeOrder('controlla i buchi') === 'buchi' && !parseEbridgeOrder('non fare le richieste') && !parseEbridgeOrder('come faccio le richieste?') && !parseEbridgeOrder('fai tutte le fatture') && isInvoiceBatchOrder('fai tutte le fatture'));

  // ---- the map
  const files = mapFiles();
  const broken = MAPPA.flatMap((n) => [...n.link, ...[...n.testo.join(' ').matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1])].filter((l) => l !== 'indice' && !MAPPA.some((x) => x.id === l)).map((l) => `${n.id}->${l}`));
  check('Mappa: nessun collegamento rotto', !broken.length, broken.join());
  const onDisk = existsSync('mappa') ? readdirSync('mappa').filter((f) => f.endsWith('.md')) : [];
  check('Mappa: le note in /mappa sono aggiornate (npm run mappa)', onDisk.length === Object.keys(files).length && onDisk.every((f) => readFileSync(`mappa/${f}`, 'utf8').replace(/\r\n/g, '\n') === files[f]));
}
