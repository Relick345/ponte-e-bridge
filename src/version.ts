export const APP_VERSION = '2.12.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Nuova azione "affianca finestre" (snap_left/snap_right): l\'IA può ora mettere Agenzia delle Entrate ed e-Bridge una accanto all\'altra a metà schermo per confrontarle campo per campo, invece di passare dall\'una all\'altra alla cieca. Nuova libreria permanente delle posizioni UI: ogni volta che l\'IA trova con successo un campo o un pulsante ricorrente (es. "Salva fattura" in e-Bridge), lo salva su disco con remember_location e lo riusa direttamente nelle sessioni successive invece di dover rifare vision da zero ogni volta — si costruisce da sola lavorando, non è precompilata con posizioni mai verificate. Il fallback Claude ora supporta anche un proxy/router locale compatibile con l\'API Messages di Anthropic (variabile ANTHROPIC_BASE_URL), per chi vuole instradare le chiamate su un gateway multi-modello self-hosted invece che su api.anthropic.com — nessuna chiave viene mai salvata nel repository. Ampliata la guida testuale della skill Agenzia Entrate/e-Bridge con il flusso tipico (login, ricerca fattura, confronto affiancato, verifica campo per campo) senza inventare dettagli di interfaccia mai verificati.';

/** Changelog precedente (v2.11.0): fallback automatico su Claude, UI Automation reale per Windows 11, guardia Ctrl+A estesa a Esplora File/Impostazioni, estrazione .p7m nel runtime desktop, disambiguazione Natura IVA, pannello coda multi-fattura, pulizia codice morto. */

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
