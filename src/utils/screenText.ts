// Finds texts among the words read on screen. Pure: no bridge, no AI. All positions are screen pixels.
export interface ScreenWord { t: string; x: number; y: number; w: number; h: number; c?: number[] }
export interface Rect { x: number; y: number; w: number; h: number }
export interface TextHit extends Rect { cx: number; cy: number; c?: number[]; exact?: boolean }
export interface TextRow { y: number; words: ScreenWord[]; text: string }

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9|]/g, '');
/** Letters the reader swaps in small fonts count as the same. */
const fold = (s: string) => plain(s).replace(/0/g, 'o').replace(/[1i|]/g, 'l').replace(/5/g, 's').replace(/8/g, 'b');
/** A word that should be a number. */
export const digits = (s: string) => s.replace(/[oO]/g, '0').replace(/[lI|]/g, '1').replace(/\D/g, '');

export function toRows(words: ScreenWord[], area?: Rect): TextRow[] {
  const inside = area
    ? words.filter((w) => w.x + w.w / 2 >= area.x && w.x + w.w / 2 <= area.x + area.w && w.y + w.h / 2 >= area.y && w.y + w.h / 2 <= area.y + area.h)
    : words;
  const rows: Array<{ y: number; h: number; words: ScreenWord[] }> = [];
  for (const w of [...inside].sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)) {
    const cy = w.y + w.h / 2;
    const row = rows.at(-1);
    if (row && Math.abs(cy - row.y) < Math.max(6, Math.min(row.h, w.h) * 0.5)) row.words.push(w);
    else rows.push({ y: cy, h: w.h, words: [w] });
  }
  return rows.map((r) => {
    const sorted = r.words.sort((a, b) => a.x - b.x);
    return { y: r.y, words: sorted, text: sorted.map((w) => w.t).join(' ') };
  });
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** 0..1, 1 = same letters. */
export function similarity(a: string, b: string): number {
  const x = fold(a), y = fold(b);
  return x || y ? 1 - distance(x, y) / Math.max(x.length, y.length) : 0;
}

/** Length of the shortest text from s that is the phrase with at most `slack` wrong letters; 0 = none. */
function looseLength(text: string, s: number, want: string, slack: number): number {
  const width = Math.min(want.length + slack, text.length - s);
  let row = Array.from({ length: width + 1 }, (_, j) => j);
  for (let i = 1; i <= want.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= width; j++) {
      cur[j] = Math.min(row[j] + 1, cur[j - 1] + 1, row[j - 1] + (want[i - 1] === text[s + j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > slack) return 0;
    row = cur;
  }
  for (let len = want.length - slack; len <= width; len++) if (row[len] <= slack) return len;
  return 0;
}

interface Line { text: string; chars: Array<{ w: ScreenWord; i: number; n: number }> }
/** One screen is searched for dozens of phrases: its lines are prepared once. */
const prepared = new WeakMap<ScreenWord[], Line[]>();
function linesOf(words: ScreenWord[]): Line[] {
  let lines = prepared.get(words);
  if (!lines) {
    lines = toRows(words).map((row) => {
      const chars: Line['chars'] = [];
      let text = '';
      for (const w of row.words) {
        const f = fold(w.t);
        for (let i = 0; i < f.length; i++) chars.push({ w, i, n: f.length });
        text += f;
      }
      return { text, chars };
    });
    prepared.set(words, lines);
  }
  return lines;
}

/** Every place where the phrase starts at the beginning of a word, top to bottom. The reader glues and splits words: that is fine. */
export function findAll(words: ScreenWord[], phrase: string, loose = false): TextHit[] {
  const want = fold(phrase);
  const slack = want.length < 7 ? 0 : Math.max(1, Math.floor(want.length / (loose ? 4 : 9)));
  const hits: TextHit[] = [];
  for (const { text, chars } of linesOf(words)) {
    for (let s = 0; s + want.length - slack <= text.length; s++) {
      if (chars[s].i !== 0) continue;
      const exact = text.startsWith(want, s);
      const len = exact ? want.length : slack ? looseLength(text, s, want, slack) : 0;
      if (!len) continue;
      const span = chars.slice(s, s + len);
      // Two texts far apart on the same line are not one phrase.
      if (span.some((c, k) => k > 0 && c.w !== span[k - 1].w && c.w.x - (span[k - 1].w.x + span[k - 1].w.w) > c.w.h * 2.5)) continue;
      const a = span[0], b = span.at(-1)!;
      const x0 = a.w.x + (a.w.w * a.i) / a.n, x1 = b.w.x + (b.w.w * (b.i + 1)) / b.n;
      const y0 = Math.min(...span.map((c) => c.w.y)), y1 = Math.max(...span.map((c) => c.w.y + c.w.h));
      hits.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, c: a.w.c, exact });
      s += len - 1;
    }
  }
  return hits;
}

/** below = only under that point, closest first; near = closest first; otherwise the first in reading order. A misread text loses against a clean one. */
export function findText(words: ScreenWord[], phrase: string, opts: { near?: TextHit; below?: TextHit; loose?: boolean } = {}): TextHit | undefined {
  const ref = opts.below || opts.near;
  let hits = findAll(words, phrase, opts.loose);
  if (opts.below) hits = hits.filter((h) => h.cy > opts.below!.cy + opts.below!.h * 0.6);
  const cost = (h: TextHit) => (h.exact ? 0 : 150) + (ref ? Math.hypot(h.cx - ref.cx, h.cy - ref.cy) : 0);
  return hits.sort((a, b) => cost(a) - cost(b))[0];
}

/** Traffic light of a button, from the colour behind its text. */
export function semaphore(c?: number[]): 'rosso' | 'giallo' | 'verde' | 'altro' {
  if (!c) return 'altro';
  const [r, g, b] = c;
  if (r > 200 && r - g > 30 && r - b > 30) return 'rosso';
  if (r > 200 && g > 200 && Math.min(r, g) - b > 35) return 'giallo';
  if (g > 150 && g - r > 35) return 'verde';
  return 'altro';
}
