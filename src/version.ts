export const APP_VERSION = '2.5.9';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Risolto errore bloccante del motore autonomo AI, aggiunto auto-abbassamento automatico di Ponte e-Bridge dietro Excel/Remote Desktop prima di ogni clic (zero clic a vuoto!), playbook dedicato per Excel Online nel browser (Brave/Chrome/Edge) e Excel Desktop con digitazione Unicode pulita, e modalità Veloce fino a 10 celle in un solo passaggio con verifica finale Full HD.';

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
