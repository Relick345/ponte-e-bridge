export const APP_VERSION = '2.11.0';
export const APP_RELEASE_DATE = '2026-12-19';
export const APP_RELEASE_NOTES =
  'Motore AI più affidabile: fallback automatico su Claude se Gemini fallisce o va in timeout due volte di seguito (opzionale, configurabile). Ispezione reale UI Automation per le app moderne di Windows 11 (Gestione attività, Impostazioni) che prima causavano clic sbagliati, con ritorno automatico a EnumChildWindows per le app classiche. Guardia anti-Ctrl+A estesa anche a Esplora File e Impostazioni (prima copriva solo Gestione attività). Estrazione reale del payload XML dalle buste firmate .xml.p7m anche nel runtime desktop Python (prima solo lato browser). Disambiguazione del codice Natura IVA mancante basata su righe analoghe o riferimento normativo invece di un default fisso N2.2, con richiesta di verifica manuale quando nessun indizio è disponibile. Nuovo pannello di avanzamento coda multi-fattura nella vista Live. Rimossa duplicazione di codice morto nel router delle azioni desktop e corretti due avvisi di sintassi nel Python generato.';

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
