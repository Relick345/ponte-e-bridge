// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.29.0';
export const APP_RELEASE_DATE = '2026-12-22';
export const APP_RELEASE_NOTES =
  'Nuovo: automazione e-Bridge per le fatture di vendita, senza AI. Di’ “fai la scaletta”: richieste ad AdE, poi causali, date, codici IVA, conti e registrazione, una azienda alla volta. Serve il file Ponte_Aziende.xlsx sul Desktop. Chiede conferma prima di ogni pulsante che registra e si ferma sui casi dubbi. Legge lo schermo con il lettore di Windows: niente esce dal PC.';

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}
