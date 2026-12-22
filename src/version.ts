// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.28.0';
export const APP_RELEASE_DATE = '2026-12-22';
export const APP_RELEASE_NOTES =
  'Corretto: la pagina diventava tutta selezionata e i clic finivano nel punto sbagliato. Una scheda Chrome con “Ponte FatturaPA” nel titolo non è più scambiata per l’app. Ctrl+A solo dentro un campo attivo. I clic si agganciano ai campi veri di Windows; in Remote Desktop il punto è ricontrollato da vicino. Se il campo è mancato non scrive.';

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
