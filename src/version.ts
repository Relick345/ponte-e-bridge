export const APP_VERSION = '2.5.6';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Avvio immediato e affidabile su Windows (risolto blocco/schermata ferma WebView2, eliminate dipendenze pythonnet/clr_loader mancanti nel .exe), icona ufficiale istantanea nella barra applicazioni fin dal primo frame senza flash generico e comandi finestra presenti anche nella schermata di accesso.';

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
