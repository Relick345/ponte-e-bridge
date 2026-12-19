export const APP_VERSION = '2.6.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Risolto definitivamente l’errore istantaneo di sistema dei comandi vocali AI in modalità Normale e Sicura (protocollo NON_BLOCKING Live), aggiunta Enciclopedia Operativa modulare di Playbook Computer & Contabilità (Excel Online/Desktop, Remote Desktop, Buffetti e-Bridge, Agenzia delle Entrate, file grandi e auto-adattamento), griglia HD potenziata ogni 25/50 unità e barra Comando Autonomo Rapido.';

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
