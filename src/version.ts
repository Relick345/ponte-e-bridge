// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.19.0';
export const APP_RELEASE_DATE = '2026-12-20';
export const APP_RELEASE_NOTES =
  'Più veloce: istruzioni AI dimezzate sulla postazione AdE + e-Bridge (solo la libreria della finestra attiva), lettura controlli Windows in una sola chiamata, niente scansione inutile dentro Remote Desktop, click vocali sui pulsanti che Windows conosce senza attendere la visione, mouse più rapido e allineato al pixel esatto, valori dei campi password mai letti.';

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
