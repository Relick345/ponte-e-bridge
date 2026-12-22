// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.20.0';
export const APP_RELEASE_DATE = '2026-12-22';
export const APP_RELEASE_NOTES =
  'Confronto fattura AdE ed e-Bridge fatto dal codice, al centesimo: legge il file scaricato (.xml e .p7m), corregge i campi sicuri, rilegge e verifica in una sola azione. Se in e-Bridge è aperta un’altra fattura non scrive niente. Non salva mai da solo se resta un dubbio. In Remote Desktop scrive a tasti e non con gli appunti, controlla che la finestra sia davvero davanti. Credenziali AdE bloccate se il browser mostra un altro sito.';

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
