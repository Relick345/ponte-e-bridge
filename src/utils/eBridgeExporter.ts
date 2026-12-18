import JSZip from 'jszip';
import { DittaProfile, ExportOptions, ParsedInvoice, RegistryContact } from '../types/invoice';
import { buildCleanSdiFileName, generateCleanFatturaXml, round2 } from './fatturaParser';
import { fixMojibake } from './anomalyEngine';

function fmtItalianNumber(n: number): string {
  return round2(n).toFixed(2).replace('.', ',');
}

function fmtItalianDate(isoDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
  }
  return isoDate;
}

function csvCell(val: string | number | undefined): string {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

export function buildPrimaNotaCsv(invoices: ParsedInvoice[], ditta: DittaProfile): string {
  const headers = [
    'Codice_Ditta_eBridge',
    'Tipo_Flusso',
    'Registro_IVA',
    'Causale_Contabile',
    'Tipo_Documento',
    'Data_Documento',
    'Numero_Documento',
    'Partita_IVA_Controparte',
    'Codice_Fiscale_Controparte',
    'Denominazione_Controparte',
    'Conto_Contabile',
    'Imponibile_EUR',
    'Imposta_IVA_EUR',
    'Totale_Documento_EUR',
    'Aliquote_Natura',
    'Modalita_Pagamento',
    'Scadenza_Pagamento',
    'Nome_File_XML_Pulito',
    'Stato_Verifica',
  ];

  const rows = invoices.map((inv) => {
    const party = inv.direction === 'passiva' ? inv.cedente : inv.cessionario;
    const vatSummary = inv.riepilogoIva
      .map((r) => `${r.aliquotaIVA}%${r.natura ? ` (${r.natura})` : ''}`)
      .join(' + ');

    return [
      ditta.codiceDittaEBridge,
      inv.direction === 'passiva' ? 'PASSIVA' : 'ATTIVA',
      inv.registroIva,
      inv.causaleContabile,
      inv.tipoDocumento,
      fmtItalianDate(inv.dataDocumento),
      inv.numero,
      party.partitaIva,
      party.codiceFiscale,
      party.denominazione,
      inv.contoContabile,
      fmtItalianNumber(inv.totaleImponibile),
      fmtItalianNumber(inv.totaleImposta),
      fmtItalianNumber(inv.importoTotaleDocumento),
      vatSummary,
      inv.modalitaPagamento,
      inv.dataScadenzaPagamento ? fmtItalianDate(inv.dataScadenzaPagamento) : '',
      inv.cleanFileName,
      inv.verificata ? 'VERIFICATA' : 'CON_ANOMALIE',
    ]
      .map(csvCell)
      .join(';');
  });

  // Add UTF-8 BOM so Microsoft Excel on Windows opens Italian accents cleanly
  return '\uFEFF' + [headers.map(csvCell).join(';'), ...rows].join('\r\n');
}

export function buildAuditLogCsv(invoices: ParsedInvoice[]): string {
  const headers = [
    'File_Originale',
    'File_Pulito_eBridge',
    'Numero_Fattura',
    'Data_Documento',
    'Campo_Modificato',
    'Valore_Originale_AdE',
    'Valore_Corretto',
    'Motivo_Correzione',
    'Data_Ora_Correzione',
  ];

  const rows: string[] = [];
  for (const inv of invoices) {
    if (inv.changeLog.length === 0) {
      rows.push(
        [
          inv.fileName,
          inv.cleanFileName,
          inv.numero,
          fmtItalianDate(inv.dataDocumento),
          'Nessuna modifica',
          '-',
          '-',
          inv.wasP7M ? 'Estrazione da P7M in XML puro' : 'Documento conforme all’origine',
          inv.importedAt.slice(0, 19).replace('T', ' '),
        ]
          .map(csvCell)
          .join(';')
      );
    } else {
      for (const entry of inv.changeLog) {
        rows.push(
          [
            inv.fileName,
            inv.cleanFileName,
            inv.numero,
            fmtItalianDate(inv.dataDocumento),
            entry.field,
            entry.before,
            entry.after,
            entry.reason,
            entry.timestamp.slice(0, 19).replace('T', ' '),
          ]
            .map(csvCell)
            .join(';')
        );
      }
    }
  }

  return '\uFEFF' + [headers.map(csvCell).join(';'), ...rows].join('\r\n');
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSingleCleanXml(invoice: ParsedInvoice): void {
  const xml = generateCleanFatturaXml(invoice);
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  triggerBlobDownload(blob, invoice.cleanFileName);
}

export function downloadPrimaNotaCsv(invoices: ParsedInvoice[], ditta: DittaProfile): void {
  const csv = buildPrimaNotaCsv(invoices, ditta);
  const dateTag = new Date().toISOString().slice(0, 10);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, `PrimaNota_eBridge_${ditta.codiceDittaEBridge}_${dateTag}.csv`);
}

export function downloadAuditLogCsv(invoices: ParsedInvoice[], ditta: DittaProfile): void {
  const csv = buildAuditLogCsv(invoices);
  const dateTag = new Date().toISOString().slice(0, 10);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, `Registro_Verifiche_${ditta.codiceDittaEBridge}_${dateTag}.csv`);
}

/**
 * Exports a real ZIP package ready to import into Buffetti e-Bridge
 * ("Collegamenti -> Acquisizione Fatture Elettroniche XML").
 */
export async function exportEBridgeZipPackage(
  invoices: ParsedInvoice[],
  ditta: DittaProfile,
  registry: RegistryContact[],
  options: ExportOptions
): Promise<{ exportedCount: number; fileName: string }> {
  const eligible = invoices.filter((inv) => {
    if (inv.esclusaDaExport) return false;
    if (options.onlyVerified && !inv.verificata) return false;
    return true;
  });

  const zip = new JSZip();
  const passiveFolder = zip.folder('XML_Fatture_Passive_eBridge');
  const activeFolder = zip.folder('XML_Fatture_Attive_eBridge');

  const usedNames = new Set<string>();

  for (const inv of eligible) {
    // Prepare copy with export options applied
    const copy: ParsedInvoice = {
      ...inv,
      cedente: { ...inv.cedente },
      cessionario: { ...inv.cessionario },
    };

    if (options.applyCanonicalNames) {
      const party = copy.direction === 'passiva' ? copy.cedente : copy.cessionario;
      const reg = registry.find(
        (c) => c.partitaIva.replace(/^IT/i, '') === party.partitaIva.replace(/^IT/i, '')
      );
      if (reg) {
        party.denominazione = reg.denominazioneCanonica;
      } else {
        party.denominazione = fixMojibake(party.denominazione);
      }
    }

    if (options.normalizeDates && copy.dataDocumento.length > 10) {
      copy.dataDocumento = copy.dataDocumento.slice(0, 10);
    }

    let xmlName = options.sdiFileNaming
      ? buildCleanSdiFileName(copy.cedente.partitaIva, copy.progressivoInvio, copy.fileName)
      : copy.fileName.replace(/\.p7m$/i, '');

    if (!xmlName.toLowerCase().endsWith('.xml')) {
      xmlName += '.xml';
    }

    // Avoid filename collisions inside the ZIP
    let finalName = xmlName;
    let counter = 2;
    while (usedNames.has(finalName.toLowerCase())) {
      finalName = xmlName.replace(/\.xml$/i, `_${counter}.xml`);
      counter++;
    }
    usedNames.add(finalName.toLowerCase());

    const cleanXml = generateCleanFatturaXml(copy);
    if (copy.direction === 'passiva') {
      passiveFolder?.file(finalName, cleanXml);
    } else {
      activeFolder?.file(finalName, cleanXml);
    }
  }

  if (options.includePrimaNotaCsv) {
    zip.file(`PrimaNota_eBridge_${ditta.codiceDittaEBridge}.csv`, buildPrimaNotaCsv(eligible, ditta));
  }

  if (options.includeAuditLogCsv) {
    zip.file(`Registro_Verifiche_Modifiche.csv`, buildAuditLogCsv(eligible));
  }

  const readmeTxt = [
    `PACCHETTO FATTURAPA VERIFICATO PER BUFFETTI e-BRIDGE`,
    `====================================================`,
    `Ditta: ${ditta.ragioneSociale} (P.IVA ${ditta.partitaIva})`,
    `Codice Ditta e-Bridge: ${ditta.codiceDittaEBridge}`,
    `Data esportazione: ${new Date().toLocaleString('it-IT')}`,
    `Fatture incluse: ${eligible.length}`,
    ``,
    `ISTRUZIONI DI IMPORTAZIONE IN e-BRIDGE (CONDISIVIBILE IN STUDIO):`,
    `1. Estrai le cartelle XML_Fatture_Passive_eBridge e XML_Fatture_Attive_eBridge nella cartella di rete condivisa dello studio.`,
    `2. Apri e-Bridge Contabilità -> Collegamenti -> Acquisizione Fatture Elettroniche da file XML.`,
    `3. Seleziona la cartella estratta: tutti i file sono già depurati da firma .p7m, con codifica UTF-8 pulita, date ISO AAAA-MM-GG e denominazioni allineate.`,
    `4. Una volta acquisite nella ditta ${ditta.codiceDittaEBridge}, le registrazioni risultano visibili a tutti gli utenti dello studio su e-Bridge.`,
  ].join('\r\n');

  zip.file('LEGGIMI_Importazione_eBridge.txt', readmeTxt);

  const blob = await zip.generateAsync({ type: 'blob' });
  const dateTag = new Date().toISOString().slice(0, 10);
  const zipFileName = `Pacchetto_eBridge_${ditta.codiceDittaEBridge}_${dateTag}.zip`;
  triggerBlobDownload(blob, zipFileName);

  return { exportedCount: eligible.length, fileName: zipFileName };
}
