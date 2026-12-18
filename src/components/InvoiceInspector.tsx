import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookMarked,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Info,
  Printer,
  RotateCcw,
  Wrench,
  X,
} from 'lucide-react';
import { ParsedInvoice } from '../types/invoice';
import { generateCleanFatturaXml, round2 } from '../utils/fatturaParser';
import { downloadSingleCleanXml } from '../utils/eBridgeExporter';

interface InvoiceInspectorProps {
  invoice: ParsedInvoice;
  onClose: () => void;
  onUpdate: (updated: ParsedInvoice) => void;
  onAutoFix: (invoiceId: string) => void;
  onSaveToRegistry: (invoice: ParsedInvoice) => void;
}

const DOC_TYPES: Record<string, string> = {
  TD01: 'TD01 — Fattura',
  TD02: 'TD02 — Acconto/Anticipo',
  TD04: 'TD04 — Nota di Credito',
  TD05: 'TD05 — Nota di Debito',
  TD06: 'TD06 — Parcella',
  TD16: 'TD16 — Integrazione Reverse Charge interno',
  TD17: 'TD17 — Integrazione servizi estero',
  TD18: 'TD18 — Integrazione beni intra-UE',
  TD24: 'TD24 — Fattura differita',
};

const NATURA_OPTIONS = ['', 'N1', 'N2.1', 'N2.2', 'N3.1', 'N3.2', 'N4', 'N5', 'N6.1', 'N6.7', 'N6.9', 'N7'];

const CAUSALI_EBRIDGE = ['FA', 'FV', 'NA', 'NV', 'RC', 'FT'];

const CONTI_SUGGERITI = [
  '601010 - Acquisto Materie Prime',
  '601020 - Acquisto Merci c/Rivendita',
  '605010 - Utenze Elettriche e Gas',
  '605020 - Consulenze e Servizi Professionali',
  '605030 - Spese di Trasporto',
  '605040 - Manutenzioni e Riparazioni',
  '605090 - Spese Generali di Gestione',
  '401010 - Ricavi Vendite Prodotti',
  '401020 - Ricavi Prestazioni di Servizi',
];

function fmtEuro(n: number): string {
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
  }).format(n);
}

export const InvoiceInspector: React.FC<InvoiceInspectorProps> = ({
  invoice,
  onClose,
  onUpdate,
  onAutoFix,
  onSaveToRegistry,
}) => {
  const [activeTab, setActiveTab] = useState<'edit' | 'preview' | 'xml'>('edit');
  const [xmlViewMode, setXmlViewMode] = useState<'clean' | 'original'>('clean');
  const [copiedXml, setCopiedXml] = useState(false);
  const [savedRegistryNotice, setSavedRegistryNotice] = useState(false);

  const party = invoice.direction === 'passiva' ? invoice.cedente : invoice.cessionario;
  const partyRoleLabel = invoice.direction === 'passiva' ? 'Fornitore (Cedente)' : 'Cliente (Cessionario)';

  const cleanXml = useMemo(() => generateCleanFatturaXml(invoice), [invoice]);

  const openAnomalies = invoice.anomalie.filter((a) => !a.resolved && a.severity !== 'info');
  const hasAutoFixable = openAnomalies.some((a) => a.autoFixable);

  const recordFieldEdit = (
    fieldLabel: string,
    before: string,
    after: string,
    mutator: (draft: ParsedInvoice) => void
  ) => {
    if (before === after) return;
    const draft: ParsedInvoice = {
      ...invoice,
      cedente: { ...invoice.cedente },
      cessionario: { ...invoice.cessionario },
      riepilogoIva: invoice.riepilogoIva.map((r) => ({ ...r })),
      anomalie: invoice.anomalie.map((a) => ({ ...a })),
      changeLog: [
        ...invoice.changeLog,
        {
          timestamp: new Date().toISOString(),
          field: fieldLabel,
          before,
          after,
          reason: 'Modifica manuale operatore',
        },
      ],
    };
    mutator(draft);
    onUpdate(draft);
  };

  const applySingleAnomaly = (anomalyId: string) => {
    const target = invoice.anomalie.find((a) => a.id === anomalyId);
    if (!target || !target.suggestedValue) return;
    const now = new Date().toISOString();

    const draft: ParsedInvoice = {
      ...invoice,
      cedente: { ...invoice.cedente },
      cessionario: { ...invoice.cessionario },
      riepilogoIva: invoice.riepilogoIva.map((r) => ({ ...r })),
      anomalie: invoice.anomalie.map((a) =>
        a.id === anomalyId ? { ...a, resolved: true, resolvedAt: now } : { ...a }
      ),
      changeLog: [...invoice.changeLog],
    };

    const targetParty = draft.direction === 'passiva' ? draft.cedente : draft.cessionario;

    if (
      target.code === 'MOJIBAKE_NAME' ||
      target.code === 'REGISTRY_NAME_MISMATCH' ||
      target.code === 'NAME_TOO_LONG'
    ) {
      const prev = targetParty.denominazione;
      targetParty.denominazione = target.suggestedValue;
      draft.changeLog.push({
        timestamp: now,
        field: partyRoleLabel,
        before: prev,
        after: target.suggestedValue,
        reason: target.title,
      });
    } else if (target.code === 'DATE_TIME_SHIFT') {
      const prev = draft.originalDataRaw || draft.dataDocumento;
      draft.dataDocumento = target.suggestedValue;
      draft.changeLog.push({
        timestamp: now,
        field: 'Data Documento',
        before: prev,
        after: target.suggestedValue,
        reason: target.title,
      });
    } else if (target.code === 'TOTAL_MISMATCH') {
      const prev = draft.importoTotaleDocumento.toFixed(2);
      const next = Number(target.suggestedValue);
      if (Number.isFinite(next)) {
        draft.importoTotaleDocumento = next;
        draft.changeLog.push({
          timestamp: now,
          field: 'Importo Totale Documento',
          before: `€ ${prev}`,
          after: `€ ${next.toFixed(2)}`,
          reason: target.title,
        });
      }
    } else if (target.code === 'MISSING_NATURA_IVA') {
      draft.riepilogoIva = draft.riepilogoIva.map((r) =>
        r.aliquotaIVA === 0 && !r.natura ? { ...r, natura: target.suggestedValue } : r
      );
      draft.changeLog.push({
        timestamp: now,
        field: 'Natura IVA (0%)',
        before: 'Mancante',
        after: target.suggestedValue,
        reason: target.title,
      });
    }

    const stillOpen = draft.anomalie.some((a) => !a.resolved && a.severity !== 'info');
    draft.verificata = !stillOpen;
    onUpdate(draft);
  };

  const handleCopyXml = async () => {
    try {
      await navigator.clipboard.writeText(xmlViewMode === 'clean' ? cleanXml : invoice.rawXmlOriginal);
      setCopiedXml(true);
      setTimeout(() => setCopiedXml(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveRegistry = () => {
    onSaveToRegistry(invoice);
    setSavedRegistryNotice(true);
    setTimeout(() => setSavedRegistryNotice(false), 2400);
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40 dark:bg-black/60 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-xl">
        {/* Inspector Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-6 py-4 no-print">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono">{invoice.tipoDocumento}</span>
              <span aria-hidden="true">·</span>
              <span>{invoice.direction === 'passiva' ? 'Fattura Passiva' : 'Fattura Attiva'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono truncate">{invoice.fileName}</span>
            </div>
            <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
              {party.denominazione}
            </h2>
            <div className="mt-0.5 flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>N. {invoice.numero}</span>
              <span aria-hidden="true">·</span>
              <span>Data {invoice.dataDocumento}</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {fmtEuro(invoice.importoTotaleDocumento)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi pannello ispettore"
            className="rounded-md p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-6 py-2.5 no-print">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('edit')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'edit'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
              Verifica e Correzione
              {openAnomalies.length > 0 && (
                <span className="font-mono text-red-700 dark:text-red-400">({openAnomalies.length})</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'preview'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Foglio di Stile
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('xml')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'xml'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Confronto XML
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadSingleCleanXml(invoice)}
              className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Scarica XML Pulito
            </button>
          </div>
        </div>

        {/* Content Scroll Area */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {activeTab === 'edit' && (
            <div className="space-y-6">
              {/* Anomalies Section */}
              <div>
                <div className="flex items-center justify-between gap-4 mb-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Diagnostica Lettura e-Bridge ({invoice.anomalie.length})
                  </h3>
                  {hasAutoFixable && (
                    <button
                      type="button"
                      onClick={() => onAutoFix(invoice.id)}
                      className="flex items-center gap-1.5 rounded-md bg-[#0F2942] dark:bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 whitespace-nowrap transition-colors"
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      Correggi Anomalie Automatiche
                    </button>
                  )}
                </div>

                {invoice.anomalie.length === 0 ? (
                  <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Nessuna anomalia rilevata: il file è pulito e pronto per l’importazione in e-Bridge.</span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {invoice.anomalie.map((a) => {
                      const isErr = a.severity === 'error';
                      const isWarn = a.severity === 'warning';
                      const boxTone = a.resolved
                        ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
                        : isErr
                        ? 'border-red-200 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/30'
                        : isWarn
                        ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/30'
                        : 'border-sky-200 dark:border-sky-900/70 bg-sky-50/50 dark:bg-sky-950/30';

                      return (
                        <div key={a.id} className={`rounded-lg border p-3.5 ${boxTone}`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              {a.resolved ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                              ) : isErr ? (
                                <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                              ) : isWarn ? (
                                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                              ) : (
                                <Info className="h-4 w-4 text-sky-600 dark:text-sky-400 mt-0.5 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {a.title}
                                  {a.resolved && (
                                    <span className="ml-2 text-xs font-normal text-emerald-700 dark:text-emerald-400">
                                      · Risolta
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                  {a.description}
                                </p>
                                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono">
                                  <span className="text-slate-500 dark:text-slate-400">
                                    Letto: <strong className="text-slate-800 dark:text-slate-200">{a.originalValue}</strong>
                                  </span>
                                  {a.suggestedValue && (
                                    <>
                                      <span className="text-slate-400 dark:text-slate-500">→</span>
                                      <span className="text-emerald-800 dark:text-emerald-300">
                                        Proposto: <strong>{a.suggestedValue}</strong>
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            {!a.resolved && a.autoFixable && a.suggestedValue && (
                              <button
                                type="button"
                                onClick={() => applySingleAnomaly(a.id)}
                                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                              >
                                Applica
                              </button>
                            )}
                            {!a.resolved && a.code === 'DUPLICATE_INVOICE' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdate({
                                    ...invoice,
                                    esclusaDaExport: !invoice.esclusaDaExport,
                                  })
                                }
                                className="rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 whitespace-nowrap shrink-0 transition-colors"
                              >
                                {invoice.esclusaDaExport ? 'Ripristina in Export' : 'Escludi Duplicato'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Editable Core Fiscal Fields */}
              <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Dati Documento e Anagrafica Controparte
                  </h3>
                  <button
                    type="button"
                    onClick={handleSaveRegistry}
                    className="flex items-center gap-1.5 text-xs font-medium text-[#0F2942] dark:text-sky-400 hover:underline whitespace-nowrap"
                  >
                    {savedRegistryNotice ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span className="text-emerald-700 dark:text-emerald-400">Salvato in Rubrica di Studio</span>
                      </>
                    ) : (
                      <>
                        <BookMarked className="h-3.5 w-3.5" />
                        Fissa nome in Rubrica di Studio
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Ragione Sociale {partyRoleLabel} (max 80 caratteri per e-Bridge)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={party.denominazione}
                      onChange={(e) => {
                        const val = e.target.value;
                        recordFieldEdit(`Denominazione ${partyRoleLabel}`, party.denominazione, val, (d) => {
                          if (d.direction === 'passiva') d.cedente.denominazione = val;
                          else d.cessionario.denominazione = val;
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    />
                    {party.originalDenominazione !== party.denominazione && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Originale XML: <span className="font-mono">{party.originalDenominazione}</span>
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Partita IVA ({party.idPaese})
                    </label>
                    <input
                      type="text"
                      value={party.partitaIva}
                      onChange={(e) => {
                        const val = e.target.value.trim();
                        recordFieldEdit('Partita IVA', party.partitaIva, val, (d) => {
                          if (d.direction === 'passiva') d.cedente.partitaIva = val;
                          else d.cessionario.partitaIva = val;
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Codice Fiscale
                    </label>
                    <input
                      type="text"
                      value={party.codiceFiscale}
                      onChange={(e) => {
                        const val = e.target.value.trim().toUpperCase();
                        recordFieldEdit('Codice Fiscale', party.codiceFiscale, val, (d) => {
                          if (d.direction === 'passiva') d.cedente.codiceFiscale = val;
                          else d.cessionario.codiceFiscale = val;
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Data Documento (ISO AAAA-MM-GG)
                    </label>
                    <input
                      type="date"
                      value={invoice.dataDocumento}
                      onChange={(e) => {
                        const val = e.target.value;
                        recordFieldEdit('Data Documento', invoice.dataDocumento, val, (d) => {
                          d.dataDocumento = val;
                          d.anomalie = d.anomalie.map((a) =>
                            a.code === 'DATE_TIME_SHIFT' ? { ...a, resolved: true } : a
                          );
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    />
                    {invoice.originalDataRaw !== invoice.dataDocumento && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-400 font-mono">
                        Valore grezzo nell’XML: {invoice.originalDataRaw}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Numero Documento
                    </label>
                    <input
                      type="text"
                      value={invoice.numero}
                      onChange={(e) => {
                        const val = e.target.value;
                        recordFieldEdit('Numero Documento', invoice.numero, val, (d) => {
                          d.numero = val;
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Tipo Documento SdI
                    </label>
                    <select
                      value={invoice.tipoDocumento}
                      onChange={(e) => {
                        const val = e.target.value;
                        recordFieldEdit('Tipo Documento', invoice.tipoDocumento, val, (d) => {
                          d.tipoDocumento = val;
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    >
                      {Object.entries(DOC_TYPES).map(([code, label]) => (
                        <option key={code} value={code}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Importo Totale Documento (EUR)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={invoice.importoTotaleDocumento}
                      onChange={(e) => {
                        const num = round2(Number(e.target.value) || 0);
                        recordFieldEdit(
                          'Importo Totale Documento',
                          invoice.importoTotaleDocumento.toFixed(2),
                          num.toFixed(2),
                          (d) => {
                            d.importoTotaleDocumento = num;
                          }
                        );
                      }}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-[#0F2942] dark:focus:ring-sky-500"
                    />
                  </div>
                </div>
              </div>

              {/* e-Bridge Prima Nota Mapping */}
              <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                  Parametri Contabilizzazione Prima Nota (e-Bridge)
                </h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Causale Contabile
                    </label>
                    <select
                      value={invoice.causaleContabile}
                      onChange={(e) =>
                        onUpdate({ ...invoice, causaleContabile: e.target.value })
                      }
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
                    >
                      {CAUSALI_EBRIDGE.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Conto Costo / Ricavo
                    </label>
                    <input
                      type="text"
                      list="ebridge-conti-list"
                      value={invoice.contoContabile}
                      onChange={(e) =>
                        onUpdate({ ...invoice, contoContabile: e.target.value })
                      }
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
                    />
                    <datalist id="ebridge-conti-list">
                      {CONTI_SUGGERITI.map((conto) => (
                        <option key={conto} value={conto} />
                      ))}
                    </datalist>
                  </div>
                </div>

                {/* Riepilogo IVA Editable Natura */}
                <div className="mt-4">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Riepilogo Aliquote e Natura IVA
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="px-3 py-2 font-medium">Aliquota</th>
                          <th className="px-3 py-2 font-medium">Natura IVA</th>
                          <th className="px-3 py-2 font-medium text-right">Imponibile</th>
                          <th className="px-3 py-2 font-medium text-right">Imposta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                        {invoice.riepilogoIva.map((r, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 text-slate-800 dark:text-slate-200">
                              {r.aliquotaIVA.toFixed(2)}%
                            </td>
                            <td className="px-3 py-2">
                              {r.aliquotaIVA === 0 ? (
                                <select
                                  value={r.natura || ''}
                                  onChange={(e) => {
                                    const nextNatura = e.target.value || undefined;
                                    recordFieldEdit(
                                      'Natura IVA',
                                      r.natura || 'Mancante',
                                      nextNatura || 'Mancante',
                                      (d) => {
                                        d.riepilogoIva[idx].natura = nextNatura;
                                        if (nextNatura) {
                                          d.anomalie = d.anomalie.map((a) =>
                                            a.code === 'MISSING_NATURA_IVA' ? { ...a, resolved: true } : a
                                          );
                                        }
                                      }
                                    );
                                  }}
                                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                                >
                                  {NATURA_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt || '— Seleziona —'}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-800 dark:text-slate-200">
                              {fmtEuro(r.imponibile)}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-800 dark:text-slate-200">
                              {fmtEuro(r.imposta)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Change Log */}
              {invoice.changeLog.length > 0 && (
                <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
                    Registro Correzioni Applicate ({invoice.changeLog.length})
                  </h3>
                  <div className="space-y-2">
                    {invoice.changeLog.map((log, i) => (
                      <div
                        key={i}
                        className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-3 py-2 text-xs text-slate-700 dark:text-slate-300"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-900 dark:text-slate-100">{log.field}</span>
                          <span className="font-mono text-slate-400 dark:text-slate-500">
                            {log.timestamp.slice(11, 19)}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[11px]">
                          <span className="line-through text-red-700 dark:text-red-400">{log.before}</span>
                          <span className="mx-2 text-slate-400 dark:text-slate-500">→</span>
                          <span className="text-emerald-800 dark:text-emerald-400 font-medium">{log.after}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'preview' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between no-print">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Anteprima leggibile conforme al Foglio di Stile Agenzia delle Entrate / Assosoftware.
                </p>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Stampa / Salva PDF
                </button>
              </div>

              <div className="print-only-sheet rounded-lg border border-slate-300 dark:border-slate-700 bg-white p-6 text-slate-900">
                <div className="flex items-start justify-between border-b border-slate-200 pb-4">
                  <div>
                    <div className="text-xs font-medium text-slate-500">
                      {DOC_TYPES[invoice.tipoDocumento] || invoice.tipoDocumento}
                    </div>
                    <h4 className="mt-1 text-lg font-bold text-slate-900 font-mono">
                      Documento n. {invoice.numero}
                    </h4>
                    <div className="mt-0.5 text-xs text-slate-600 font-mono">
                      Data: {invoice.dataDocumento} · Valuta: {invoice.divisa}
                    </div>
                  </div>
                  <div className="text-right text-xs text-slate-500 font-mono">
                    <div>Formato: {invoice.formatoTrasmissione}</div>
                    <div>Codice Dest.: {invoice.codiceDestinatario}</div>
                    <div>Progressivo: {invoice.progressivoInvio}</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6 border-b border-slate-200 py-4 sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-500 mb-1">
                      Cedente / Prestatore
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{invoice.cedente.denominazione}</div>
                    <div className="mt-1 text-xs text-slate-600 font-mono">
                      P.IVA: {invoice.cedente.idPaese}
                      {invoice.cedente.partitaIva}
                    </div>
                    <div className="text-xs text-slate-600 font-mono">
                      C.F.: {invoice.cedente.codiceFiscale}
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      {invoice.cedente.indirizzo} — {invoice.cedente.cap} {invoice.cedente.comune}{' '}
                      {invoice.cedente.provincia ? `(${invoice.cedente.provincia})` : ''}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-slate-500 mb-1">
                      Cessionario / Committente
                    </div>
                    <div className="text-sm font-semibold text-slate-900">
                      {invoice.cessionario.denominazione}
                    </div>
                    <div className="mt-1 text-xs text-slate-600 font-mono">
                      P.IVA: {invoice.cessionario.idPaese}
                      {invoice.cessionario.partitaIva}
                    </div>
                    <div className="text-xs text-slate-600 font-mono">
                      C.F.: {invoice.cessionario.codiceFiscale}
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      {invoice.cessionario.indirizzo} — {invoice.cessionario.cap}{' '}
                      {invoice.cessionario.comune}{' '}
                      {invoice.cessionario.provincia ? `(${invoice.cessionario.provincia})` : ''}
                    </div>
                  </div>
                </div>

                <div className="py-4">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-2 font-medium">#</th>
                        <th className="py-2 pr-2 font-medium">Descrizione beni / servizi</th>
                        <th className="py-2 px-2 font-medium text-right">Q.tà</th>
                        <th className="py-2 px-2 font-medium text-right">Prezzo Unit.</th>
                        <th className="py-2 px-2 font-medium text-right">IVA</th>
                        <th className="py-2 pl-2 font-medium text-right">Totale</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invoice.linee.map((line) => (
                        <tr key={line.numeroLinea}>
                          <td className="py-2.5 pr-2 font-mono text-slate-500">{line.numeroLinea}</td>
                          <td className="py-2.5 pr-2 text-slate-900">{line.descrizione}</td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                            {line.quantita.toFixed(2)} {line.unitaMisura}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                            {fmtEuro(line.prezzoUnitario)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                            {line.aliquotaIVA.toFixed(0)}% {line.natura ? `(${line.natura})` : ''}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-medium">
                            {fmtEuro(line.prezzoTotale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-col items-end border-t border-slate-200 pt-4 font-mono tabular-nums text-xs space-y-1.5">
                  <div className="flex w-64 justify-between text-slate-600">
                    <span>Totale Imponibile</span>
                    <span>{fmtEuro(invoice.totaleImponibile)}</span>
                  </div>
                  <div className="flex w-64 justify-between text-slate-600">
                    <span>Totale Imposta (IVA)</span>
                    <span>{fmtEuro(invoice.totaleImposta)}</span>
                  </div>
                  <div className="flex w-64 justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                    <span>Totale Documento</span>
                    <span>{fmtEuro(invoice.importoTotaleDocumento)}</span>
                  </div>
                </div>

                {(invoice.iban || invoice.causaleDocumento) && (
                  <div className="mt-5 border-t border-slate-200 pt-3 text-xs text-slate-600 space-y-1">
                    {invoice.causaleDocumento && (
                      <div>
                        <span className="font-medium text-slate-800">Causale:</span>{' '}
                        {invoice.causaleDocumento}
                      </div>
                    )}
                    {invoice.iban && (
                      <div className="font-mono">
                        <span className="font-sans font-medium text-slate-800">Pagamento ({invoice.modalitaPagamento}):</span>{' '}
                        {invoice.iban}
                        {invoice.dataScadenzaPagamento ? ` · Scadenza ${invoice.dataScadenzaPagamento}` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'xml' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                  <button
                    type="button"
                    onClick={() => setXmlViewMode('clean')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      xmlViewMode === 'clean'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    XML Pulito per e-Bridge ({invoice.cleanFileName})
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlViewMode('original')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      xmlViewMode === 'original'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    XML Originale Importato
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyXml}
                  className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  {copiedXml ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedXml ? 'Copiato' : 'Copia XML'}
                </button>
              </div>

              <pre className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-200">
                {xmlViewMode === 'clean' ? cleanXml : invoice.rawXmlOriginal}
              </pre>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-6 py-3.5 no-print">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={invoice.esclusaDaExport}
                onChange={(e) => onUpdate({ ...invoice, esclusaDaExport: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-[#0F2942] dark:text-sky-500 focus:ring-[#0F2942]"
              />
              Escludi dall’esportazione e-Bridge
            </label>
          </div>

          <div className="flex items-center gap-2.5">
            {invoice.verificata ? (
              <button
                type="button"
                onClick={() => onUpdate({ ...invoice, verificata: false })}
                className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Riapri Verifica
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onUpdate({ ...invoice, verificata: true })}
                className="flex items-center gap-1.5 rounded-md bg-emerald-700 dark:bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 dark:hover:bg-emerald-500 whitespace-nowrap transition-colors"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Segna come Verificata
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
