// Closed loops that need no planner step in the middle: read a form once, write every correction in one
// go, read again once, check in code. Used by the autonomous loop and by the live voice tools.
// Nothing here ever saves, sends or deletes.
import { findFieldByLabel, sameFieldIn, valuesMatch, type WindowField, type WindowFieldMap } from '../utils/fieldMap';
import {
  describeExpected,
  describeReconciliation,
  expectedFromFattura,
  invoiceNumbersCompare,
  reconcileInvoice,
  unexpectedChanges,
} from '../utils/reconcile';

type BridgeReply = { ok: boolean; status?: number; error?: string; [key: string]: unknown };

export interface FormIo {
  getBridgeJson: (path: string, timeoutMs?: number) => Promise<BridgeReply>;
  postBridgeAction: (path: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<BridgeReply>;
  /** One vision call on the window crop (Remote Desktop only). */
  readVision: (map: WindowFieldMap, hint?: string) => Promise<WindowFieldMap>;
  sleep: (ms: number) => Promise<void>;
  /** ESC / pause between two fields. */
  shouldStop?: () => boolean;
}

export interface FormRunResult {
  ok: boolean;
  /** One line for the log. */
  detail: string;
  /** Full text for the model. */
  text: string;
  map?: WindowFieldMap;
  written?: number;
}

export interface FieldWrite {
  field: WindowField;
  value: string;
}

/** Brings the window to the front, checks it really is there, reads its fields. */
export async function readFormInFront(io: FormIo, target: string, hint = ''): Promise<WindowFieldMap> {
  const fail = (error: string): WindowFieldMap => ({ ok: false, error, fields: [], texts: [], buttons: [] });
  if (target) {
    const focus = await io.postBridgeAction('/windows/manage', { action: 'focus', target, includeMinimized: true }, 2500);
    if (!focus.ok) return fail(`Finestra "${target}" non trovata: ${focus.error || ''}`);
    // A covered Remote Desktop window would be read (and clicked) through whatever covers it.
    if (focus.verifiedForeground === false) return fail(`Windows non ha portato "${target}" in primo piano: clicca sulla sua barra del titolo e riprova.`);
    await io.sleep(140);
  }
  const res = await io.getBridgeJson(`/windows/fields${target ? `?title=${encodeURIComponent(target)}` : ''}`, 5000);
  if (!Array.isArray(res.fields)) return fail(res.error || 'aggiorna App Windows');
  const map = res as unknown as WindowFieldMap;
  return map.remote && map.ok ? io.readVision(map, hint) : map;
}

/** Clicks and types each value. Second attempts switch between key events and clipboard. */
async function writeFields(io: FormIo, writes: FieldWrite[], speed: string, attempt: number): Promise<{ done: number; error?: string }> {
  let done = 0;
  for (const w of writes) {
    if (io.shouldStop?.()) return { done, error: 'fermato dall utente' };
    const click = await io.postBridgeAction('/action/click', { x: w.field.x, y: w.field.y, speed });
    if (!click.ok) return { done, error: `click su "${w.field.label}": ${click.error || ''}` };
    await io.sleep(speed === 'safe' ? 130 : 70);
    const type = await io.postBridgeAction('/action/type', {
      text: w.value,
      replaceExisting: true,
      pressTabAfter: true,
      pressEnter: false,
      speed,
      useUnicode: attempt === 0,
      forcePaste: attempt > 0,
      excelSafe: true,
    });
    if (!type.ok) return { done, error: `scrittura in "${w.field.label}": ${type.error || ''}` };
    done++;
    await io.sleep(speed === 'safe' ? 120 : 60);
  }
  return { done };
}

/** Writes any list of fields in one go, then verifies them all with one read. One retry for the ones that did not take. */
export async function fillFields(
  io: FormIo,
  opts: { target: string; items: Array<{ fieldId?: string; label?: string; value: string }>; known?: WindowFieldMap; speed: string }
): Promise<FormRunResult> {
  if (!opts.items.length) return { ok: false, detail: 'Nessun campo da scrivere.', text: 'Nessun campo da scrivere.' };
  // Ids belong to the read the model has seen: with a known map we check positions against it below.
  let map = await readFormInFront(io, opts.target);
  if (!map.ok) return { ok: false, detail: `Modulo non leggibile: ${map.error || ''}`, text: map.error || '' };
  const writes: FieldWrite[] = [];
  const problems: string[] = [];
  for (const it of opts.items.slice(0, 40)) {
    const old = it.fieldId ? opts.known?.fields.find((f) => f.id === it.fieldId) : undefined;
    let field: WindowField | undefined;
    if (old) field = sameFieldIn(map.fields, old);
    if (!field && (it.label || old?.label)) {
      // Strict: exact or prefix. A loose match would write a real value in the wrong box.
      const hit = findFieldByLabel(map.fields, it.label || old!.label, true);
      field = hit.field;
      if (!field) problems.push(`${hit.error}${hit.candidates ? ` Possibili: ${hit.candidates.slice(0, 6).join('; ')}` : ''}`);
    } else if (!field) problems.push(`Campo ${it.fieldId || '?'} non trovato: rileggi il modulo.`);
    if (field && !field.enabled) problems.push(`"${field.label}" è disattivato.`);
    else if (field) writes.push({ field, value: String(it.value ?? '') });
  }
  // All or nothing: a half-written record is worse than an untouched one.
  if (problems.length) return { ok: false, detail: `Niente scritto: ${problems[0]}`, text: `NIENTE SCRITTO.\n${problems.join('\n')}`, map };

  const before = map;
  let todo = writes.filter((w) => !valuesMatch(w.value, w.field.value));
  let written = 0;
  let error = '';
  for (let attempt = 0; attempt < 2 && todo.length && !error; attempt++) {
    const res = await writeFields(io, todo, opts.speed, attempt);
    written += res.done;
    error = res.error || '';
    map = await readFormInFront(io, opts.target);
    if (!map.ok) return { ok: false, detail: `Scritti ${written} campi ma verifica fallita: ${map.error || ''}`, text: map.error || '', map: before, written };
    todo = todo.filter((w) => {
      const now = sameFieldIn(map.fields, w.field);
      return !now || !valuesMatch(w.value, now.value);
    });
  }
  const side = unexpectedChanges(before.fields, map.fields, writes.map((w) => w.field));
  const ok = !todo.length && !error;
  const text = [
    ok ? `SCRITTI E RILETTI: ${writes.map((w) => `${w.field.label}="${w.value}"`).join(', ')}` : `NON RIUSCITI: ${todo.map((w) => w.field.label || w.field.id).join(', ')}${error ? ` (${error})` : ''}`,
    side.length ? `ALTRI CAMPI CAMBIATI (ricalcolo del programma o errore, controlla): ${side.map((c) => `${c.label}: "${c.before}" -> "${c.after}"`).join('; ')}` : '',
  ].filter(Boolean).join('\n');
  return { ok, detail: ok ? `Scritti e verificati ${writes.length} campi` : text.split('\n')[0], text, map, written };
}

export interface CompareOptions {
  /** e-Bridge window. */
  target: string;
  /** Path or file name; "ultimo" = newest invoice in Downloads. */
  filePath?: string;
  /** Values the model read on the AdE page, when there is no file. */
  expected?: Record<string, unknown>;
  /** Picks one invoice of a multi-invoice file, and rejects the wrong file. */
  numero?: string;
  direction?: 'passiva' | 'attiva';
  /** VAT number of the active client company: the invoice must be theirs. */
  companyVat?: string;
  /** Type the safe corrections and verify them. Never saves. */
  fix: boolean;
  speed: string;
}

async function loadInvoice(io: FormIo, opts: CompareOptions): Promise<{ raw?: Record<string, unknown>; note?: string; error?: string }> {
  let filePath = String(opts.filePath || '').trim();
  if (!filePath) {
    return opts.expected && Object.keys(opts.expected).length ? { raw: opts.expected } : { error: 'Manca la fattura AdE: indica filePath (o "ultimo") oppure expected.' };
  }
  let note = '';
  if (/^(ultimo|ultima|latest)$/i.test(filePath)) {
    // The download may still be landing: wait for a fresh file instead of taking yesterday's.
    let newest: { path?: string; name?: string; ageSeconds?: number } | undefined;
    for (let i = 0; i < 12; i++) {
      const list = await io.postBridgeAction('/files/list', { folder: 'downloads', pattern: '', maxItems: 40 }, 5000);
      const files = Array.isArray(list.files) ? (list.files as Array<{ path?: string; name?: string; ext?: string; ageSeconds?: number }>) : [];
      newest = files.find((f) => /\.(xml|p7m)$/i.test(String(f.name || '')) && !/metadat/i.test(String(f.name || '')));
      if (newest && (newest.ageSeconds === undefined || newest.ageSeconds <= 90)) break;
      if (io.shouldStop?.()) return { error: 'fermato dall utente' };
      await io.sleep(500);
    }
    if (!newest?.path) return { error: 'Nessun file .xml/.p7m nei Download.' };
    if (typeof newest.ageSeconds === 'number' && newest.ageSeconds > 90) {
      return { error: `L ultimo file nei Download ("${newest.name}") è vecchio di ${Math.round(newest.ageSeconds / 60)} min: il download non è arrivato. Riscarica o indica filePath.` };
    }
    filePath = newest.path;
    note = `file ${newest.name}`;
  }
  const res = await io.postBridgeAction('/files/read', { filePath, sheetName: '', maxRows: 120 }, 7000);
  const all = (Array.isArray(res.fatture) && res.fatture.length ? res.fatture : [res.fattura]).filter(Boolean) as Array<Record<string, unknown>>;
  if (!all.length) return { error: `File "${filePath}" non leggibile come FatturaPA: ${res.error || ''}` };
  if (opts.numero) {
    const hit = all.find((f) => invoiceNumbersCompare(String(opts.numero), String(f.numero || '')) !== 'diverso');
    if (!hit) return { error: `Nel file c è la fattura ${all.map((f) => f.numero).join(', ')}, non la ${opts.numero}: file sbagliato.` };
    return { raw: hit, note };
  }
  if (all.length > 1) return { error: `Il file contiene ${all.length} fatture (${all.map((f) => f.numero).slice(0, 12).join(', ')}): indica numero.` };
  return { raw: all[0], note };
}

/** AdE invoice vs e-Bridge form: read, diff in code, optionally correct, verify. */
export async function compareInvoice(io: FormIo, opts: CompareOptions): Promise<FormRunResult> {
  const loaded = await loadInvoice(io, opts);
  if (!loaded.raw) return { ok: false, detail: loaded.error || 'Fattura non leggibile', text: loaded.error || '' };
  const inv = expectedFromFattura(loaded.raw);
  if (opts.companyVat && ![inv.cedente.piva, inv.cessionario.piva].includes(opts.companyVat)) {
    const error = 'La partita IVA della ditta attiva non è né del cedente né del cessionario: fattura di un altra ditta, niente scritto.';
    return { ok: false, detail: error, text: error };
  }
  let map = await readFormInFront(io, opts.target);
  if (!map.ok) return { ok: false, detail: `e-Bridge non leggibile: ${map.error || ''}`, text: map.error || '' };
  if (!map.fields.length) return { ok: false, detail: 'Nessun campo visibile nella maschera e-Bridge.', text: 'Apri la maschera della fattura e riprova.', map };

  const first = map;
  let diff = reconcileInvoice(inv, map.fields, opts.direction);
  const writtenFields = new Map<string, WindowField>();
  const log: string[] = [];
  let written = 0;
  let error = '';
  for (let attempt = 0; opts.fix && attempt < 2 && diff.fixes.length && !error; attempt++) {
    for (const f of diff.fixes) {
      writtenFields.set(f.key, f.field);
      log.push(`${f.key}: "${f.before}" -> "${f.value}"`);
    }
    const res = await writeFields(io, diff.fixes.map((f) => ({ field: f.field, value: f.value })), opts.speed, attempt);
    written += res.done;
    error = res.error || '';
    const again = await readFormInFront(io, opts.target);
    if (!again.ok) return { ok: false, detail: `Scritti ${written} campi ma verifica fallita: ${again.error || ''}`, text: `NON VERIFICATO, non salvare.\n${log.join('\n')}`, map, written };
    map = again;
    diff = reconcileInvoice(inv, map.fields, opts.direction);
  }

  const side = written ? unexpectedChanges(first.fields, map.fields, [...writtenFields.values()]) : [];
  const same = diff.sameInvoice === 'si';
  // Reviewed = a person or the model must look; missing fields only mean they are on another tab.
  const amountsSeen = diff.matched.some((k) => /^(totale|imponibile|imposta)/.test(k));
  const clean = same && amountsSeen && !diff.fixes.length && !diff.review.length && !side.length && !error;
  const verdict = !same && written
    ? 'LA MASCHERA È CAMBIATA MENTRE SCRIVEVO: alcuni valori possono essere nel campo sbagliato. NON SALVARE: annulla con ESC, riapri la fattura e ripeti.'
    : !same
    ? diff.sameInvoice === 'no'
      ? 'IN E-BRIDGE C È UN ALTRA FATTURA: apri quella giusta, niente è stato scritto.'
      : 'NON SO SE È LA STESSA FATTURA (pochi dati visibili): apri la testata con numero, data e P.IVA. Niente è stato scritto.'
    : clean
    ? written
      ? 'CORRETTA E RIVERIFICATA: tutto combacia. Si può salvare secondo la modalità.'
      : 'TUTTO UGUALE: niente da correggere nei campi visibili.'
    : diff.fixes.length
    ? opts.fix
      ? 'ALCUNI CAMPI NON HANNO PRESO IL VALORE: non salvare.'
      : 'CI SONO DIFFERENZE.'
    : !amountsSeen
    ? 'GLI IMPORTI NON SI VEDONO in questa maschera: apri la scheda con il castelletto e ripeti.'
    : 'CONTROLLA I PUNTI SOTTO PRIMA DI SALVARE.';
  const text = [
    `CONFRONTO FATTO DAL CODICE (valori esatti). ${verdict}`,
    `${describeExpected(inv)}${loaded.note ? ` [${loaded.note}]` : ''}`,
    log.length ? `SCRITTI:\n${log.map((l) => `- ${l}`).join('\n')}` : '',
    error ? `ERRORE: ${error}` : '',
    side.length ? `CAMBIATI SENZA SCRIVERLI (ricalcolo o errore, controlla): ${side.map((c) => `${c.label}: "${c.before}" -> "${c.after}"`).join('; ')}` : '',
    describeReconciliation(diff),
  ].filter(Boolean).join('\n');
  return {
    // ok = safe to go on (e.g. a Save queued after this one): any doubt stops the batch.
    ok: clean,
    detail: `Fattura ${inv.numero || '?'}: ${verdict.split(':')[0].toLowerCase()} (${diff.matched.length} uguali, ${written} corretti, ${diff.review.length} da verificare)`,
    text,
    map,
    written,
  };
}
