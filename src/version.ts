export const APP_VERSION = '2.10.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Precisione 1:1 al singolo pixel su monitor 2K/4K con DPI scaling (SetCursorPos + SendInput Win32 Per-Monitor V2), bordo blu invisibile negli screenshot AI (WDA_EXCLUDEFROMCAPTURE), cursore reale del mouse sempre visibile all AI, griglia pulita solo sui bordi esterni, protezione Ctrl+A in Gestione attività, lettura nativa di file reali (.xlsx, .xml FatturaPA, .csv), scrittura diretta COM su Excel Desktop e navigazione logica a TAB per Buffetti e-Bridge.';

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
