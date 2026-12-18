import React, { useMemo } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, FileSearch, Upload } from 'lucide-react';
import { DittaProfile, ParsedInvoice } from '../types/invoice';
import { analyzeContinuity } from '../utils/anomalyEngine';

interface ContinuityViewProps {
  ditta: DittaProfile;
  invoices: ParsedInvoice[];
  onTriggerImport: () => void;
}

function fmtDateIt(iso: string): string {
  const [y, m, d] = iso.split('-');
  return d ? `${d}/${m}/${y}` : iso;
}

export const ContinuityView: React.FC<ContinuityViewProps> = ({
  ditta,
  invoices,
  onTriggerImport,
}) => {
  const { dateGaps, numberingGaps } = useMemo(() => analyzeContinuity(invoices), [invoices]);

  // Group counts per day for chronological timeline
  const dailyTimeline = useMemo(() => {
    const valid = invoices
      .filter((i) => !i.esclusaDaExport && /^\d{4}-\d{2}-\d{2}$/.test(i.dataDocumento))
      .sort((a, b) => a.dataDocumento.localeCompare(b.dataDocumento));

    if (valid.length === 0) return [];

    const first = new Date(`${valid[0].dataDocumento}T00:00:00`);
    const last = new Date(`${valid[valid.length - 1].dataDocumento}T00:00:00`);

    // Cap timeline window to 45 days so calendar stays crisp
    const diffTotal = Math.round((last.getTime() - first.getTime()) / (1000 * 60 * 60 * 24));
    const startDate =
      diffTotal > 45 ? new Date(last.getTime() - 45 * 24 * 60 * 60 * 1000) : first;

    const counts = new Map<string, { passive: number; active: number }>();
    for (const inv of valid) {
      const entry = counts.get(inv.dataDocumento) || { passive: 0, active: 0 };
      if (inv.direction === 'passiva') entry.passive += 1;
      else entry.active += 1;
      counts.set(inv.dataDocumento, entry);
    }

    const days: { date: string; dayNum: string; weekday: string; passive: number; active: number }[] =
      [];
    const cursor = new Date(startDate);
    while (cursor <= last) {
      const iso = cursor.toISOString().slice(0, 10);
      const count = counts.get(iso) || { passive: 0, active: 0 };
      days.push({
        date: iso,
        dayNum: iso.slice(8, 10),
        weekday: cursor.toLocaleDateString('it-IT', { weekday: 'short' }),
        passive: count.passive,
        active: count.active,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }, [invoices]);

  const totalAlerts = dateGaps.length + numberingGaps.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Controllo Continuità e Copertura Agenzia delle Entrate
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Individua automaticamente i giorni scoperti (buchi di 3 o più giorni senza ricezione fatture) e i salti nella numerazione progressiva prima di importare il periodo in e-Bridge.
          </p>
        </div>

        <button
          type="button"
          onClick={onTriggerImport}
          className="flex items-center gap-2 rounded-md bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 whitespace-nowrap transition-colors"
        >
          <Upload className="h-3.5 w-3.5" />
          Importa Pacchetto Integrativo AdE
        </button>
      </div>

      {invoices.length === 0 ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <Calendar className="mx-auto h-8 w-8 text-slate-400 dark:text-slate-500" />
          <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
            Nessun periodo caricato per {ditta.ragioneSociale}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Importa i file XML o lo ZIP scaricato da Fatture e Corrispettivi per verificare eventuali buchi temporali o fatture saltate.
          </p>
        </div>
      ) : (
        <>
          {/* Summary strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Intervallo analizzato</div>
              <div className="mt-1.5 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {dailyTimeline.length > 0
                  ? `${fmtDateIt(dailyTimeline[0].date)} — ${fmtDateIt(dailyTimeline[dailyTimeline.length - 1].date)}`
                  : 'N.D.'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {dailyTimeline.length} giorni di calendario controllati
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Buchi temporali (≥ 3 giorni)</div>
              <div
                className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                  dateGaps.length > 0
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {dateGaps.length}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {dateGaps.length > 0
                  ? 'Possibile mancata sincronizzazione da SdI'
                  : 'Copertura giornaliera regolare'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Salti numerazione Fatture Attive</div>
              <div
                className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                  numberingGaps.length > 0
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {numberingGaps.length}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {numberingGaps.length > 0
                  ? 'Numeri progressivi mancanti nel lotto'
                  : 'Sequenza numerica continua'}
              </div>
            </div>
          </div>

          {/* Alerts list */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Segnalazioni di Continuità ({totalAlerts})
              </h2>
            </div>

            {totalAlerts === 0 ? (
              <div className="flex items-center gap-3 px-5 py-6 text-sm text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  Nessun buco di sincronizzazione né salto di numerazione rilevato nel lotto corrente.
                </span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {dateGaps.map((gap, idx) => (
                  <div
                    key={`gap_${idx}`}
                    className="flex items-start gap-3 px-5 py-4 bg-amber-50/40 dark:bg-amber-950/25"
                  >
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        Buco di {gap.missingDays} giorni consecutivi senza fatture
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        Nessun documento registrato tra il{' '}
                        <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {fmtDateIt(gap.fromDate)}
                        </span>{' '}
                        e il{' '}
                        <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {fmtDateIt(gap.toDate)}
                        </span>
                        . Verificare sul portale Fatture e Corrispettivi se esistono fatture messe a disposizione non ancora scaricate.
                      </p>
                    </div>
                  </div>
                ))}

                {numberingGaps.map((ng, idx) => (
                  <div
                    key={`num_${idx}`}
                    className="flex items-start gap-3 px-5 py-4 bg-red-50/40 dark:bg-red-950/25"
                  >
                    <FileSearch className="h-4 w-4 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        Salto numerazione Fatture Emesse: manca il n.{' '}
                        <span className="font-mono">{ng.missingNumbers.join(', ')}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        Trovata sequenza interrotta tra la fattura{' '}
                        <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {ng.fromInvoice}
                        </span>{' '}
                        e{' '}
                        <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {ng.toInvoice}
                        </span>
                        . Scaricare il documento mancante prima della liquidazione IVA in e-Bridge.
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Day-by-day visual calendar strip */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Mappa Giornaliera Documenti Acquisiti
              </h2>
              <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span>Casella attiva: giorno con documenti</span>
                <span aria-hidden="true">·</span>
                <span>Casella neutra: 0 documenti</span>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-2 sm:grid-cols-10 md:grid-cols-15">
              {dailyTimeline.map((day) => {
                const total = day.passive + day.active;
                return (
                  <div
                    key={day.date}
                    title={`${fmtDateIt(day.date)}: ${day.passive} passive, ${day.active} attive`}
                    className={`rounded-md border px-2 py-2 text-center transition-colors ${
                      total > 0
                        ? 'border-[#0F2942]/30 dark:border-sky-500/40 bg-[#0F2942] dark:bg-sky-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    <div className="text-[10px] opacity-75">{day.weekday}</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
                      {day.dayNum}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] tabular-nums">
                      {total > 0 ? `${total} doc` : '—'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Practical Agenzia delle Entrate retrieval checklist */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Come recuperare subito i giorni mancanti da Agenzia delle Entrate
            </h2>
            <ol className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400 list-decimal pl-4">
              <li>
                Accedi al portale{' '}
                <strong className="text-slate-900 dark:text-slate-100">Fatture e Corrispettivi</strong> (con credenziali Fisconline / Entratel per la ditta{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">{ditta.partitaIva}</span>).
              </li>
              <li>
                Apri{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  Consultazione → Dati rilevanti ai fini IVA → Le tue fatture
                </strong>{' '}
                (oppure <em>Richiesta massiva file XML</em> per scaricare l’intero periodo in un unico archivio{' '}
                <span className="font-mono">.zip</span>).
              </li>
              <li>
                Imposta esattamente le date dei giorni scoperti rilevati sopra (controllando anche la sezione{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  Fatture messe a disposizione
                </strong>
                , spesso causa dei buchi di 3 giorni).
              </li>
              <li>
                Trascina l’archivio <span className="font-mono">.zip</span> o i file{' '}
                <span className="font-mono">.xml.p7m</span> qui dentro: i duplicati vengono riconosciuti automaticamente e solo le fatture mancanti vengono preparate per e-Bridge.
              </li>
            </ol>
          </div>
        </>
      )}
    </div>
  );
};
