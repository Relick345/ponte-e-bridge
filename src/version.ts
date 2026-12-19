export const APP_VERSION = '2.9.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Motore AI Autonomo fino a 5x più veloce (risposta in 2-5 secondi per passo invece di 40s), eliminazione definitiva del timeout pianificatore grazie al paracadute istantaneo lato server, compressione ultra-efficiente delle Skill Enterprise, immagini HD ottimizzate con Micro-Zoom 4x e massima reattività su Excel, Remote Desktop e Buffetti e-Bridge.';

/**
 * Compares two semantic version strings (e.g. "2.5.0" vs "2.4.0").
 * Returns >0 if remote > local, 0 if equal, <0 if remote < local.
 */
export function compareSemver(remoteRaw: string, localRaw: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .slice(0, 3)
      .map((n) => {
        const parsed = parseInt(n, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });

  const a = parse(remoteRaw);
  const b = parse(localRaw);
  for (let i = 0; i < 3; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
