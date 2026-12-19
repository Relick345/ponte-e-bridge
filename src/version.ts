export const APP_VERSION = '2.5.8';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Nuovo motore autonomo Full HD Dual-Brain: legge e modifica senza mai rifiutarsi fogli Excel, sessioni Remote Desktop e file contabili molto grandi (con inserimento sicuro per cella Excel e digitazione hardware Unicode di riserva su RDP). Tutte e 3 le modalità (Sicura 100%, Normale, Veloce) calibrate e selezionabili al volo, più memoria automatica con Pausa e Riprendi.';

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
