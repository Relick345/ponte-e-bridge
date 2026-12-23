// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.32.0';
export const APP_RELEASE_DATE = '2026-12-23';
export const APP_RELEASE_NOTES =
  'Stop immediato: con Ferma, Pausa o Esc il PC smette anche a metà di una scritta. Non preme Invio e non clicca più. Quando riprendi, riparte normale.';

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
