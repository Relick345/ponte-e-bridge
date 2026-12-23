// Field map: the fast, exact way to read and write a form (e-Bridge, AdE page in the browser)
// straight from Win32 / UI Automation text, with no screenshot and no AI call.

export interface WindowField {
  id: string;
  label: string;
  value: string;
  type?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
}

export interface WindowFieldMap {
  ok: boolean;
  remote?: boolean;
  title?: string;
  processName?: string;
  source?: string;
  error?: string;
  note?: string;
  fields: WindowField[];
  texts: Array<{ text: string; x: number; y: number }>;
  buttons: Array<{ text: string; type?: string; x: number; y: number; enabled: boolean }>;
}

export function normalizeLabel(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Finds one field by its label: exact, then prefix, then contains. Ambiguity is an error, never a guess. */
export function findFieldByLabel(
  fields: WindowField[],
  label: string,
  /** strict: exact or prefix only. For a free-text description ("pulsante Salva"), where a loose
   * "contains" match could hit the wrong control ("Annulla salvataggio" contains "salva"). */
  strict = false
): { field?: WindowField; error?: string; candidates?: string[] } {
  const want = normalizeLabel(
    strict ? String(label || '').replace(/\b(il|la|lo|l|sul|sulla|pulsante|tasto|bottone|campo|icona|link|voce)\b/gi, ' ') : label
  );
  if (!want) return { error: 'Etichetta del campo vuota.' };
  const labelled = fields.filter((f) => normalizeLabel(f.label));
  const tiers = [
    labelled.filter((f) => normalizeLabel(f.label) === want),
    labelled.filter((f) => normalizeLabel(f.label).startsWith(want)),
    strict
      ? []
      : labelled.filter((f) => normalizeLabel(f.label).includes(want) || want.includes(normalizeLabel(f.label))),
  ];
  for (const tier of tiers) {
    if (tier.length === 1) return { field: tier[0] };
    if (tier.length > 1) {
      return {
        error: `Più campi corrispondono a "${label}": usa fieldId.`,
        candidates: tier.map((f) => `${f.id}: ${f.label} = "${f.value}"`),
      };
    }
  }
  return {
    error: `Nessun campo con etichetta "${label}".`,
    candidates: labelled.slice(0, 30).map((f) => `${f.id}: ${f.label}`),
  };
}

/** The same field in a later read: vision coordinates move a little, so same label wins, then the nearest. */
export function sameFieldIn(fields: WindowField[], ref: WindowField): WindowField | undefined {
  const near = fields.filter((f) => Math.abs(f.x - ref.x) <= 12 && Math.abs(f.y - ref.y) <= 8);
  const named = near.filter((f) => normalizeLabel(f.label) === normalizeLabel(ref.label));
  const dist = (f: WindowField) => Math.abs(f.x - ref.x) + Math.abs(f.y - ref.y);
  return (named.length ? named : near).sort((a, b) => dist(a) - dist(b))[0];
}

/** Parses "1.250,00", "1250,00", "1,250.00", "1250.00", "€ 12" into a number, or null. */
export function parseLooseNumber(raw: string): number | null {
  let s = String(raw || '').replace(/[€\s\u00a0]/g, '').replace(/eur$/i, '');
  if (!/^[-+]?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    s = s.split(thou).join('').replace(dec, '.');
  } else if (lastComma >= 0) {
    if (s.split(',').length > 2) s = s.split(',').join('');
    else s = s.replace(',', '.');
  } else if (lastDot >= 0 && /^[-+]?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.split('.').join('');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseLooseDate(raw: string): string | null {
  const m = String(raw || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const iso = String(raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/** True when a field shows what we typed, allowing the app's own formatting (thousands, € sign, dates). */
export function valuesMatch(expected: string, actual: string): boolean {
  const a = String(expected ?? '').trim();
  const b = String(actual ?? '').trim();
  if (a.replace(/\s+/g, ' ').toLowerCase() === b.replace(/\s+/g, ' ').toLowerCase()) return true;
  const da = parseLooseDate(a);
  const db = parseLooseDate(b);
  if (da && db) return da === db;
  // Codes (P.IVA, numero documento) keep their leading zeros: compare them as text.
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return a === b;
  const na = parseLooseNumber(a);
  const nb = parseLooseNumber(b);
  if (na !== null && nb !== null) return Math.abs(na - nb) < 0.005;
  return a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();
}

/** Compact text for the model. Fields are never cut by the page text: only the free text is trimmed to fit. */
export function formatFieldMapForModel(map: WindowFieldMap, maxChars = 3900): string {
  const head: string[] = [`FINESTRA: ${map.title || ''} [${map.processName || ''}, ${map.source || ''}]`];
  if (map.fields.length) {
    head.push('CAMPI (id | etichetta = valore):');
    for (const f of map.fields) {
      if (!f.label && !f.value) continue;
      head.push(`${f.id} | ${f.label || '(senza etichetta)'} = "${f.value}"${f.enabled ? '' : ' [disattivato]'} @${f.x},${f.y}`);
    }
  }
  if (map.buttons.length) {
    head.push(`PULSANTI: ${map.buttons.slice(0, 40).map((b) => b.text).join(' | ')}`);
  }
  const top = head.join('\n');
  if (!map.texts.length) return top.slice(0, maxChars);
  const room = maxChars - top.length - 40;
  if (room < 80) return top.slice(0, maxChars);
  const text = map.texts.map((t) => t.text).join(' | ');
  return `${top}\nTESTO (ordine di lettura):\n${text.length > room ? `${text.slice(0, room)}…[tagliato]` : text}`;
}
