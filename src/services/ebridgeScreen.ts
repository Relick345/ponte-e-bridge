// Hands and eyes of the e-Bridge automation: reads the window as text on the PC itself (no AI), clicks a text it
// has just read, types, and waits for the next known screen. The known screens are in utils/ebridgeMap.ts.
import { MAPPA, type MapNote } from '../utils/ebridgeMap';
import { findText, toRows, type Rect, type ScreenWord, type TextHit } from '../utils/screenText';

type BridgeReply = { ok: boolean; status?: number; error?: string; [key: string]: unknown };

export interface ScreenIo {
  postBridgeAction: (path: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<BridgeReply>;
  sleep: (ms: number) => Promise<void>;
  shouldStop: () => boolean;
  /** Clock, replaceable in tests. */
  now?: () => number;
}

export interface ScreenView { words: ScreenWord[]; width: number; height: number; note?: MapNote }
export interface CheckBox { x: number; y: number; on: boolean; c: number[] }

/** Why the automation handed over: 'azienda' = skip to the next company, 'conferma' = needs an OK, 'stop' = the user stopped it. */
export class Fermata extends Error {
  constructor(message: string, readonly tipo: 'azienda' | 'tutto' | 'conferma' | 'stop' = 'tutto', readonly target?: TextHit, readonly nextCheck?: string) { super(message); }
}

const WINDOW = 'e-Bridge';
const LONG_WAIT_MS = 12 * 60_000;

export function createScreenDriver(io: ScreenIo, log: (message: string, ok?: boolean) => void, speed: string) {
  const now = io.now || Date.now;
  let inputTarget: unknown;
  let size = { width: 1920, height: 1080 };
  /** Messages answered since the last clear, so the caller knows what happened on the way. */
  const answered = new Set<string>();

  const checkStop = () => { if (io.shouldStop()) throw new Fermata('Fermato. Dimmi "continua" per ripartire da qui.', 'stop'); };
  const act = async (path: string, payload: Record<string, unknown>) => {
    checkStop();
    if (!inputTarget) throw new Fermata('Aggiorna il ponte Windows per verificare la finestra prima di inviare comandi.');
    const res = await io.postBridgeAction(path, { speed, ...payload, inputTarget }, 8000);
    checkStop(); // a command cut by Stop is a pause, not an error
    if (!res.ok) throw new Fermata(`Comando non riuscito: ${res.error || path}`);
  };

  /** The bridge reads again only what changed. fresh = the whole window, when a text does not come out. */
  async function look(fresh = false): Promise<ScreenView> {
    for (let attempt = 0; ; attempt++) {
      checkStop();
      const res = await io.postBridgeAction('/screen/text', { title: WINDOW, fresh }, 25_000);
      if (res.ok && Array.isArray(res.words)) {
        inputTarget = res.inputTarget;
        const words = res.words as ScreenWord[];
        size = { width: Number(res.width) || size.width, height: Number(res.height) || size.height };
        const note = MAPPA.find((n) => n.vedi?.every((v) => findText(words, v)));
        return { words, ...size, note };
      }
      if (res.status === 404) throw new Fermata('Aggiorna l’app Windows: a questa versione manca il lettore dello schermo.');
      if (attempt >= 2) throw new Fermata(res.error || 'Non riesco a leggere la finestra di e-Bridge.');
      if (res.notForeground) await io.postBridgeAction('/windows/manage', { action: 'focus', target: WINDOW, includeMinimized: true }, 2500);
      await io.sleep(400);
    }
  }

  const clickAt = async (x: number, y: number, doubleClick = false) => {
    await act('/action/click', { x: (x / size.width) * 1000, y: (y / size.height) * 1000, doubleClick });
    await io.sleep(180);
  };
  const scroll = (direction: string, amount: number, x: number, y: number) =>
    act('/action/scroll', { direction, amount, x: (x / size.width) * 1000, y: (y / size.height) * 1000 });
  const keys = async (k: string[], repeat = 1) => {
    for (let left = repeat; left > 0; left -= 10) await act('/action/keys', { keys: k, repeat: Math.min(10, left) });
  };
  /** Types into the field that has the focus, then Tab. */
  const typeTab = async (text: string) => { await act('/action/key-sequence', { steps: [{ text }, { keys: ['tab'] }] }); await io.sleep(150); };

  /** Known messages are answered as the map says. Returns the first normal screen. */
  async function settle(fresh = false): Promise<ScreenView> {
    const deadline = now() + LONG_WAIT_MS;
    const tries = new Map<string, number>();
    for (;;) {
      const view = await look(fresh);
      const note = view.note;
      if (note?.tipo !== 'messaggio') return view;
      if (now() > deadline) throw new Fermata(`"${note.titolo}" è fermo da troppo tempo.`);
      if (note.rispondi === 'aspetta') { await io.sleep(600); continue; }
      if (note.rispondi === 'ferma') {
        const area = findText(view.words, note.vedi![0])!;
        const near = toRows(view.words, { x: area.x - 400, y: area.y - 260, w: 1000, h: 280 }).map((r) => r.text).join(' ').slice(0, 220);
        throw new Fermata(`${note.titolo}. Leggo: "${near}". Rispondi tu, poi dimmi "continua".`);
      }
      const n = (tries.get(note.id) || 0) + 1;
      tries.set(note.id, n);
      if (n > 3) throw new Fermata(`Il messaggio "${note.titolo}" non si chiude.`);
      answered.add(note.id);
      if (note.rispondi === 'chiudi') {
        const button = findText(view.words, 'Chiudi');
        if (!button) throw new Fermata('Il pulsante Chiudi non è leggibile.');
        await clickAt(button.cx, button.cy);
      } else {
        const ask = findText(view.words, 'Si vuole proseguire')!;
        const row = view.words.filter((w) => Math.abs(w.y + w.h / 2 - ask.cy) < 14 && w.x > ask.x + ask.w);
        const yes = row.find((w) => /^s[iìíl1]$/i.test(w.t));
        if (!yes) throw new Fermata(`Il pulsante Sì in «${note.titolo}» non è leggibile. Verifica la finestra.`);
        await clickAt(yes.x + yes.w / 2, yes.y + yes.h / 2);
      }
      log(`${note.titolo}: rispondo ${note.rispondi === 'si' ? 'Sì' : 'Chiudi'}`);
      await io.sleep(350);
    }
  }

  async function waitFor(test: (v: ScreenView) => boolean, what: string, ms = 12_000): Promise<ScreenView> {
    const end = now() + ms;
    for (;;) {
      const late = now() > end;
      const view = await settle(late);
      if (test(view)) return view;
      if (late) throw new Fermata(`Aspettavo: ${what}. Vedo: ${view.note?.titolo || 'una schermata che non conosco'}.`);
      await io.sleep(250);
    }
  }
  const waitScreen = (id: string, ms?: number) => waitFor((v) => v.note?.id === id, MAPPA.find((n) => n.id === id)!.titolo, ms);

  function need(view: ScreenView, phrase: string, opts?: { near?: TextHit; below?: TextHit }): TextHit {
    // On a screen already recognised, a badly read label is still better than stopping.
    const hit = findText(view.words, phrase, opts) || findText(view.words, phrase, { ...opts, loose: true });
    if (!hit) throw new Fermata(`Non trovo "${phrase}" in ${view.note?.titolo || 'questa schermata'}.`);
    return hit;
  }

  async function boxes(area: Rect, colorX: number): Promise<CheckBox[]> {
    checkStop();
    const r = (n: number) => Math.round(n);
    const res = await io.postBridgeAction('/screen/boxes', { x: r(area.x), y: r(area.y), w: r(area.w), h: r(area.h), colorX: r(colorX) }, 5000);
    if (!res.ok || !Array.isArray(res.boxes)) throw new Fermata(`Non leggo le caselle: ${res.error || ''}`);
    return res.boxes as CheckBox[];
  }

  async function reviewFrame(): Promise<string | undefined> {
    if (!inputTarget || io.shouldStop()) return;
    const res = await io.postBridgeAction('/screen/ebridge-review', { inputTarget }, 4500);
    if (res.ok && typeof res.dataUrl === 'string' && !io.shouldStop()) return res.dataUrl;
  }

  return { look, settle, reviewFrame, waitFor, waitScreen, need, clickAt, scroll, keys, typeTab, boxes, answered, sleep: io.sleep, now };
}

export type ScreenDriver = ReturnType<typeof createScreenDriver>;

/** Text of the box under a label, e.g. "Differenza" -> "0,00". */
export function valueBelow(view: ScreenView, label: TextHit, depth = 34, left = 12, right = 40): string {
  return toRows(view.words, { x: label.x - left, y: label.y + label.h + 1, w: label.w + left + right, h: depth - 6 })[0]?.text || '';
}
