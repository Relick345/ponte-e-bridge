// The user's Google Sheet of companies, reached through an Apps Script the user pastes in that sheet.
// Read again at every start, so an edit in the sheet is enough. Link and key stay on this PC.
import { companiesFromCells, type Company } from './ebridgeRunner';

const LINK_KEY = 'ponte_foglio_aziende';
const SECRET_KEY = 'ponte_foglio_chiave';
/** The owner's script. Public address, useless alone: it answers only to the key, which stays on the PC. */
const OWNER_SCRIPT = 'https://script.google.com/macros/s/AKfycbwD6a_8IIIOaMVGw5MglIt17ZZOejuG-NdTndAJr_2flGL0kfaru_tapQS7vzU4wrBP/exec';
const EXEC_URL = /^https:\/\/script\.google\.com\/(?:a\/(?:macros\/)?[\w.-]+\/)?(?:macros\/)?s\/[\w-]+\/exec$/;

export interface CompanySheet { companies: Company[]; url: string }

/** Made once per PC and written inside the script: without it the script answers nothing. */
function sheetSecret(): string {
  let secret = localStorage.getItem(SECRET_KEY);
  if (!secret) {
    secret = crypto.randomUUID();
    localStorage.setItem(SECRET_KEY, secret);
  }
  return secret;
}

export function buildSheetScript(secret = sheetSecret()): string {
  return `// Ponte e-Bridge: l'app legge questo foglio a ogni avvio. Sola lettura.
var CHIAVE = '${secret}';

function doGet(e) {
  var risposta = { ok: false, error: 'chiave' };
  if (e && e.parameter && e.parameter.k === CHIAVE) {
    var file = SpreadsheetApp.getActiveSpreadsheet();
    var foglio = file.getSheetByName('Aziende') || file.getSheetByName('TABELLONE') || file.getSheets()[0];
    risposta = { ok: true, url: file.getUrl(), rows: foglio.getDataRange().getDisplayValues() };
  }
  return ContentService.createTextOutput(JSON.stringify(risposta)).setMimeType(ContentService.MimeType.JSON);
}
`;
}

/** Accepts the plain /exec address, or the complete link (with the key) copied from another PC. */
export function sheetLink(pasted: string, secret = sheetSecret()): string {
  let url: URL;
  try { url = new URL(pasted.trim()); } catch { return ''; }
  if (!EXEC_URL.test(url.origin + url.pathname)) return '';
  return `${url.origin}${url.pathname}?k=${encodeURIComponent(url.searchParams.get('k') || secret)}`;
}

/** Nothing saved yet: on the PC where the script was copied the key is already here, so the owner's script is linked by itself. */
export function savedSheetLink(): string {
  try {
    const secret = localStorage.getItem(SECRET_KEY);
    return localStorage.getItem(LINK_KEY) ?? (secret ? sheetLink(OWNER_SCRIPT, secret) : '');
  } catch { return ''; }
}
/** '' = unlinked on purpose. */
export const saveSheetLink = (link: string) => localStorage.setItem(LINK_KEY, link);

/** Throws a plain sentence: never falls back to old data in silence. */
export async function readCompanySheet(link: string, get: typeof fetch = fetch): Promise<CompanySheet> {
  let text: string;
  try {
    text = await (await get(link, { cache: 'no-store', signal: AbortSignal.timeout(25_000) })).text();
  } catch {
    throw new Error('Il foglio Google non risponde: controlla internet, poi riprova.');
  }
  let data: { ok?: boolean; url?: string; rows?: unknown };
  try { data = JSON.parse(text); } catch {
    throw new Error('Google chiede il login: nella distribuzione dello script, "Chi può accedere" deve essere "Chiunque".');
  }
  if (!data.ok || !Array.isArray(data.rows)) throw new Error('La chiave non torna. Sul PC dove funziona premi "Copia link per un altro PC". Qui premi "Scollega" e incollalo.');
  const cells = Object.fromEntries((data.rows as unknown[][]).flatMap((row, r) => row.slice(0, 26).map((v, c) => [`${String.fromCharCode(65 + c)}${r + 1}`, String(v ?? '')])));
  const companies = companiesFromCells(cells);
  if (!companies.length) throw new Error('Il foglio "Aziende" è vuoto o manca la colonna "Codice".');
  return { companies, url: /^https:\/\/docs\.google\.com\//.test(data.url || '') ? data.url! : '' };
}
