import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderArchive,
  History,
} from 'lucide-react';
import { DittaProfile, ExportOptions, ParsedInvoice, RegistryContact } from '../types/invoice';
import {
  downloadAuditLogCsv,
  downloadPrimaNotaCsv,
  exportEBridgeZipPackage,
} from '../utils/eBridgeExporter';

interface ExportBridgeViewProps {
  ditta: DittaProfile;
  invoices: ParsedInvoice[];
  registry: RegistryContact[];
}

function fmtEuro(n: number): string {
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
  }).format(n);
}

export const ExportBridgeView: React.FC<ExportBridgeViewProps> = ({
  ditta,
  invoices,
  registry,
}) => {
  const [options, setOptions] = useState<ExportOptions>({
    stripP7M: true,
    normalizeDates: true,
    applyCanonicalNames: true,
    sdiFileNaming: true,
    includePrimaNotaCsv: true,
    includeAuditLogCsv: true,
    onlyVerified: false,
  });

  const [exporting, setExporting] = useState(false);
  const [lastExportResult, setLastExportResult] = useState<{
    count: number;
    fileName: string;
    time: string;
  } | null>(null);

  const stats = useMemo(() => {
    const excluded = invoices.filter((i) => i.esclusaDaExport);
    const active = invoices.filter((i) => !i.esclusaDaExport);
    const eligible = options.onlyVerified ? active.filter((i) => i.verificata) : active;
    const withOpenIssues = eligible.filter(
      (i) => i.anomalie.some((a) => !a.resolved && a.severity !== 'info')
    );
    const imponibile = eligible.reduce((s, i) => s + i.totaleImponibile, 0);
    const imposta = eligible.reduce((s, i) => s + i.totaleImposta, 0);
    const totale = eligible.reduce((s, i) => s + i.importoTotaleDocumento, 0);
    const passiveCount = eligible.filter((i) => i.direction === 'passiva').length;
    const activeCount = eligible.filter((i) => i.direction === 'attiva').length;

    return {
      excludedCount: excluded.length,
      eligible,
      withOpenIssuesCount: withOpenIssues.length,
      imponibile,
      imposta,
      totale,
      passiveCount,
      activeCount,
    };
  }, [invoices, options.onlyVerified]);

  const handleExportZip = async () => {
    if (stats.eligible.length === 0) return;
    setExporting(true);
    try {
      const res = await exportEBridgeZipPackage(invoices, ditta, registry, options);
      setLastExportResult({
        count: res.exportedCount,
        fileName: res.fileName,
        time: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
          Esportazione Pacchetto Compatibile Buffetti e-Bridge
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
          Genera un pacchetto pulito pronto per l’acquisizione massiva in e-Bridge Contabilità. Una volta importato nella cartella di studio, tutte le postazioni con e-Bridge originale vedono le fatture già corrette senza errori di nome o data.
        </p>
      </div>

      {/* Pre-flight metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Documenti nel pacchetto</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {stats.eligible.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {stats.passiveCount} passive · {stats.activeCount} attive
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Totale Imponibile</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {fmtEuro(stats.imponibile)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            IVA {fmtEuro(stats.imposta)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Totale Complessivo</div>
          <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {fmtEuro(stats.totale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ditta e-Bridge <span className="font-mono text-slate-700 dark:text-slate-300">{ditta.codiceDittaEBridge}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Escluse / Anomalie residue</div>
          <div
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              stats.withOpenIssuesCount > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {stats.withOpenIssuesCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {stats.excludedCount} escluse (es. duplicati)
          </div>
        </div>
      </div>

      {stats.withOpenIssuesCount > 0 && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
          <div>
            Sono presenti <strong className="font-mono">{stats.withOpenIssuesCount}</strong> fatture con anomalie ancora aperte nel pacchetto. Puoi correggerle prima in <em>Acquisizione Fatture</em> oppure attivare l’opzione <em>Esporta solo fatture verificate</em> qui sotto.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Options & Actions */}
        <div className="lg:col-span-7 space-y-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Regole di Pulizia per Acquisizione e-Bridge
          </h2>

          <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.stripP7M}
                onChange={(e) => setOptions({ ...options, stripP7M: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Esporta solo XML UTF-8 puro (senza firma .p7m)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Elimina gli involucri binari CAdES che spesso causano errori di lettura nell’importatore locale.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.normalizeDates}
                onChange={(e) => setOptions({ ...options, normalizeDates: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Blocca formato data ISO AAAA-MM-GG (senza fuso/orario)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Impedisce a e-Bridge di slittare la data al giorno precedente o successivo durante l’import.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.applyCanonicalNames}
                onChange={(e) => setOptions({ ...options, applyCanonicalNames: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Applica Ragioni Sociali Canoniche dalla Rubrica di Studio
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Sostituisce automaticamente nomi storpiati o caratteri corrotti in base alla Partita IVA.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.sdiFileNaming}
                onChange={(e) => setOptions({ ...options, sdiFileNaming: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Rinomina i file secondo convenzione SdI (IT&#123;PIVA&#125;_&#123;Prog&#125;.xml)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Garantisce compatibilità immediata con la cartella di acquisizione massiva Buffetti e-Bridge.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.includePrimaNotaCsv}
                onChange={(e) => setOptions({ ...options, includePrimaNotaCsv: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Includi tracciato Prima Nota CSV per quadratura e-Bridge
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Separatore punto e virgola e decimali italiani, apribile subito in Excel per il controllo IVA.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.onlyVerified}
                onChange={(e) => setOptions({ ...options, onlyVerified: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Esporta solo fatture contrassegnate come Verificate
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Lascia fuori dal pacchetto i documenti con anomalie non ancora risolte.
                </div>
              </div>
            </label>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={stats.eligible.length === 0 || exporting}
              onClick={handleExportZip}
              className="flex items-center gap-2 rounded-md bg-[#0F2942] dark:bg-sky-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <FolderArchive className="h-4 w-4" />
              {exporting
                ? 'Generazione pacchetto ZIP...'
                : `Scarica Pacchetto ZIP per e-Bridge (${stats.eligible.length} file)`}
            </button>

            <button
              type="button"
              disabled={stats.eligible.length === 0}
              onClick={() => downloadPrimaNotaCsv(stats.eligible, ditta)}
              className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Solo Prima Nota CSV
            </button>

            <button
              type="button"
              disabled={stats.eligible.length === 0}
              onClick={() => downloadAuditLogCsv(stats.eligible, ditta)}
              className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <History className="h-4 w-4" />
              Registro Modifiche CSV
            </button>
          </div>

          {lastExportResult && (
            <div className="flex items-center gap-2.5 rounded-md border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                Pacchetto <strong className="font-mono">{lastExportResult.fileName}</strong> scaricato alle{' '}
                <span className="font-mono">{lastExportResult.time}</span> ({lastExportResult.count} fatture pronte per e-Bridge).
              </span>
            </div>
          )}
        </div>

        {/* Studio Compatibility Guide */}
        <div className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-[#0F2942] dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Condivisione con chi usa l’e-Bridge originale in Studio
            </h2>
          </div>

          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Questo workspace non sostituisce il database proprietario Buffetti, ma prepara file FatturaPA 1.2.2 puliti al 100% così che vengano acquisiti senza errori dal gestionale dello studio e risultino immediatamente visibili a tutti gli altri colleghi collegati a e-Bridge.
          </p>

          <ol className="space-y-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-[#0F2942] dark:text-sky-400">01.</span>
              <span>
                Estrai lo ZIP scaricato nella cartella di rete dello studio dedicata all’importazione (separata in <strong className="text-slate-900 dark:text-slate-100">XML_Fatture_Passive_eBridge</strong> e <strong className="text-slate-900 dark:text-slate-100">XML_Fatture_Attive_eBridge</strong>).
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-[#0F2942] dark:text-sky-400">02.</span>
              <span>
                In <strong className="text-slate-900 dark:text-slate-100">Buffetti e-Bridge Contabilità</strong> apri la ditta <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{ditta.codiceDittaEBridge}</span> e vai su <strong className="text-slate-900 dark:text-slate-100">Collegamenti → Acquisizione Fatture Elettroniche da file XML</strong>.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-[#0F2942] dark:text-sky-400">03.</span>
              <span>
                Seleziona la cartella pulita e avvia l’acquisizione massiva: date, ore, codici Natura IVA e ragioni sociali vengono già letti correttamente senza sospensioni.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-[#0F2942] dark:text-sky-400">04.</span>
              <span>
                Una volta confermata la Prima Nota, qualsiasi collega o postazione connessa allo stesso archivio e-Bridge vede esattamente le stesse fatture e registrazioni IVA.
              </span>
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
};
