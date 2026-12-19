// Single source of truth for Ponte e-Bridge AI app & Windows .exe OTA release version.
// Increment APP_VERSION whenever you publish a new build so installed Windows .exe clients
// detect and apply the 1-click update automatically.
export const APP_VERSION = '2.16.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  '15 librerie AI professionali (Agenzia delle Entrate Pro 2026, Buffetti e-Bridge + F-keys/Squadratura IVA, FatturaPA TD/Nature N1-N7, PEC/Outlook/WhatsApp/Teams, Word/PDF/Firma Digitale/Desktop Telematico, VLC/Spotify/7-Zip), risposte AI fino al 55% più veloci con thinking adattivo e cattura schermo turbo, nuovo mouse fluido veloce con triplo clic selettivo e sequenze tastiera istantanee (key_sequence).';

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
