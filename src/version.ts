// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.18.0';
export const APP_RELEASE_DATE = '2026-12-20';
export const APP_RELEASE_NOTES =
  'Postazione AdE in Chrome + e-Bridge in Remote Desktop: lettura della maschera e-Bridge in RDP con un solo ritaglio ad alta risoluzione e correzioni senza rileggere, sostituzione corretta dei campi dentro RDP, login AdE con le credenziali dell app senza mai mostrare password e PIN all AI, memoria che si corregge da sola (fix/forget) e non perde regole e percorsi.';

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
