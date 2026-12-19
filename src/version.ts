export const APP_VERSION = '2.8.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Nuovo cervello autonomo enterprise con architettura modulare a Skill/Plugin, Micro-Zoom 4x sub-pixel per clic chirurgici, lettura nativa controlli Win32, verifica programmatica Read-Back dei testi inseriti, trascinamento/spostamento file (drag & drop), attesa intelligente dei caricamenti con ripartenza automatica, coda autonoma multi-file/multi-fattura (finisce il primo file e inizia subito il successivo da sola) e sistema Reflexion anti-blocco.';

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
