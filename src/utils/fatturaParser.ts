import JSZip from 'jszip';
import {
  DittaProfile,
  InvoiceDirection,
  InvoiceLine,
  ParsedInvoice,
  PartyInfo,
  RegistryContact,
  VatSummaryLine,
} from '../types/invoice';
import { analyzeInvoiceAnomalies, fixMojibake, normalizeDateString } from './anomalyEngine';

export interface SdiMetadataEntry {
  invoiceFileName: string;
  dataOraRicezione?: string;
  identificativoSdI?: string;
}

/**
 * Extracts raw XML content from a real CAdES-BES signed `.xml.p7m` file (DER or Base64 DER).
 * Removes binary ASN.1 headers/footers and intermediate chunk delimiters (`0x04 0x82 xx xx`).
 */
export function extractXmlFromP7M(bytes: Uint8Array): { xml: string; decodedAsUtf8: boolean } {
  let workingBytes = bytes;

  // Detect Base64-encoded P7M (starts with ASCII "MII" or whitespace + "MII")
  const headAscii = new TextDecoder('latin1').decode(bytes.slice(0, 64)).trim();
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(headAscii) && headAscii.startsWith('MII')) {
    try {
      const fullB64 = new TextDecoder('latin1').decode(bytes).replace(/\s+/g, '');
      const binStr = atob(fullB64);
      const decoded = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) {
        decoded[i] = binStr.charCodeAt(i);
      }
      workingBytes = decoded;
    } catch {
      // Keep original bytes if base64 decode fails
    }
  }

  // Clean embedded ASN.1 indefinite-length OCTET STRING chunk markers (\x04\x82.., \x04\x81..)
  // and stray control bytes at the BYTE level, BEFORE any text decoding. Doing this on raw
  // bytes (not on already-decoded text) matters: bytes 0x80-0x9F round-trip 1:1 through a
  // latin1/binary-string view, but Windows-1252 — the fallback codec used below for files
  // whose payload isn't valid UTF-8 — remaps that exact range to different code points
  // (e.g. 0x82 -> U+201A), which would silently break these literal \x04\x82/\x04\x81
  // marker matches if they ran on the decoded text instead.
  const binaryStr = Array.from(workingBytes, (b) => String.fromCharCode(b)).join('');
  const cleanedBinaryStr = binaryStr
    .replace(/\x04\x82[\s\S]{2}/g, '')
    .replace(/\x04\x81[\s\S]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  workingBytes = Uint8Array.from(cleanedBinaryStr, (c) => c.charCodeAt(0));

  // Try UTF-8 first, fall back to Windows-1252/latin1 if replacement chars appear
  let rawText = new TextDecoder('utf-8', { fatal: false }).decode(workingBytes);
  let decodedAsUtf8 = true;
  if (rawText.includes('\uFFFD')) {
    rawText = new TextDecoder('windows-1252').decode(workingBytes);
    decodedAsUtf8 = false;
  }

  // Locate start of XML declaration or FatturaElettronica root tag
  const startMatch = rawText.match(/(<\?xml[\s\S]*?<([a-zA-Z0-9_-]+:)?FatturaElettronica\b|<([a-zA-Z0-9_-]+:)?FatturaElettronica\b)/i);
  const endRegex = /<\/([a-zA-Z0-9_-]+:)?FatturaElettronica>/gi;
  let lastEndMatch: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = endRegex.exec(rawText)) !== null) {
    lastEndMatch = m;
  }

  if (!startMatch || startMatch.index === undefined || !lastEndMatch) {
    return { xml: rawText.trim(), decodedAsUtf8 };
  }

  const extracted = rawText.slice(startMatch.index, lastEndMatch.index + lastEndMatch[0].length);

  return { xml: extracted.trim(), decodedAsUtf8 };
}

export function decodeXmlBytes(bytes: Uint8Array): string {
  // Strip UTF-8 BOM if present
  let sliced = bytes;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    sliced = bytes.slice(3);
  }
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(sliced);
  if (!utf8.includes('\uFFFD')) {
    return utf8.trim();
  }
  return new TextDecoder('windows-1252').decode(sliced).trim();
}

function getTagText(parent: Element | Document | null, tagName: string): string {
  if (!parent) return '';
  // Namespace-agnostic lookup
  const elements = parent.getElementsByTagName('*');
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const local = el.localName || el.tagName.split(':').pop() || '';
    if (local === tagName) {
      return (el.textContent || '').trim();
    }
  }
  return '';
}

function getDirectChildElement(parent: Element | Document | null, tagName: string): Element | null {
  if (!parent) return null;
  const elements = parent.getElementsByTagName('*');
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const local = el.localName || el.tagName.split(':').pop() || '';
    if (local === tagName) {
      return el;
    }
  }
  return null;
}

function getAllElementsByLocalName(parent: Element | Document | null, tagName: string): Element[] {
  if (!parent) return [];
  const result: Element[] = [];
  const elements = parent.getElementsByTagName('*');
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const local = el.localName || el.tagName.split(':').pop() || '';
    if (local === tagName) {
      result.push(el);
    }
  }
  return result;
}

function parseParty(partyEl: Element | null): PartyInfo {
  const datiAnagrafici = getDirectChildElement(partyEl, 'DatiAnagrafici');
  const idFiscale = getDirectChildElement(datiAnagrafici, 'IdFiscaleIVA');
  const anagrafica = getDirectChildElement(datiAnagrafici, 'Anagrafica');
  const sede = getDirectChildElement(partyEl, 'Sede');

  const denom = getTagText(anagrafica, 'Denominazione');
  const nome = getTagText(anagrafica, 'Nome');
  const cognome = getTagText(anagrafica, 'Cognome');
  const rawName = denom || [cognome, nome].filter(Boolean).join(' ').trim() || 'Soggetto senza denominazione';

  const idPaese = getTagText(idFiscale, 'IdPaese') || 'IT';
  const idCodice = getTagText(idFiscale, 'IdCodice');
  const cf = getTagText(datiAnagrafici, 'CodiceFiscale') || idCodice;

  return {
    denominazione: rawName,
    originalDenominazione: rawName,
    partitaIva: idCodice,
    codiceFiscale: cf,
    idPaese,
    indirizzo: [getTagText(sede, 'Indirizzo'), getTagText(sede, 'NumeroCivico')].filter(Boolean).join(', '),
    cap: getTagText(sede, 'CAP'),
    comune: getTagText(sede, 'Comune'),
    provincia: getTagText(sede, 'Provincia'),
    regimeFiscale: getTagText(datiAnagrafici, 'RegimeFiscale') || undefined,
  };
}

function parseNumber(val: string, fallback = 0): number {
  if (!val) return fallback;
  const cleaned = val.replace(/\s+/g, '').replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export function buildCleanSdiFileName(piva: string, progressivo: string, originalFileName: string): string {
  const cleanPiva = (piva || '').replace(/[^0-9A-Za-z]/g, '');
  const cleanProg = (progressivo || '').replace(/[^0-9A-Za-z]/g, '');
  if (cleanPiva && cleanProg) {
    return `IT${cleanPiva}_${cleanProg}.xml`;
  }
  return originalFileName.replace(/\.p7m$/i, '').replace(/\.xml$/i, '') + '.xml';
}

export function parseFatturaXmlString(
  xmlString: string,
  fileName: string,
  wasP7M: boolean,
  activeDitta: DittaProfile,
  registry: RegistryContact[],
  existingInvoices: ParsedInvoice[],
  sdiMeta?: SdiMetadataEntry
): ParsedInvoice | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    return null;
  }

  const header = getDirectChildElement(doc, 'FatturaElettronicaHeader');
  const body = getDirectChildElement(doc, 'FatturaElettronicaBody');
  if (!header || !body) {
    return null;
  }

  const datiTrasmissione = getDirectChildElement(header, 'DatiTrasmissione');
  const cedenteEl = getDirectChildElement(header, 'CedentePrestatore');
  const cessionarioEl = getDirectChildElement(header, 'CessionarioCommittente');

  const cedente = parseParty(cedenteEl);
  const cessionario = parseParty(cessionarioEl);

  const datiGeneraliDoc = getDirectChildElement(body, 'DatiGeneraliDocumento');
  const tipoDocumento = getTagText(datiGeneraliDoc, 'TipoDocumento') || 'TD01';
  const divisa = getTagText(datiGeneraliDoc, 'Divisa') || 'EUR';
  const originalDataRaw = getTagText(datiGeneraliDoc, 'Data');
  const { normalizedDate, timestampNote } = normalizeDateString(originalDataRaw);
  const numero = getTagText(datiGeneraliDoc, 'Numero') || 'S/N';

  const causaliNodes = getAllElementsByLocalName(datiGeneraliDoc, 'Causale');
  const causaleDocumento = causaliNodes.map((n) => (n.textContent || '').trim()).filter(Boolean).join(' — ');

  // Determine direction based on active Ditta P.IVA
  const dittaPivaClean = activeDitta.partitaIva.replace(/^IT/i, '').trim();
  const cedentePivaClean = cedente.partitaIva.replace(/^IT/i, '').trim();
  const direction: InvoiceDirection = cedentePivaClean === dittaPivaClean ? 'attiva' : 'passiva';

  // Parse lines
  const lineeEls = getAllElementsByLocalName(body, 'DettaglioLinee');
  const linee: InvoiceLine[] = lineeEls.map((el, idx) => ({
    numeroLinea: parseNumber(getTagText(el, 'NumeroLinea'), idx + 1),
    descrizione: getTagText(el, 'Descrizione') || `Voce ${idx + 1}`,
    quantita: parseNumber(getTagText(el, 'Quantita'), 1),
    unitaMisura: getTagText(el, 'UnitaMisura') || 'NR',
    prezzoUnitario: parseNumber(getTagText(el, 'PrezzoUnitario'), 0),
    prezzoTotale: parseNumber(getTagText(el, 'PrezzoTotale'), 0),
    aliquotaIVA: parseNumber(getTagText(el, 'AliquotaIVA'), 22),
    natura: getTagText(el, 'Natura') || undefined,
  }));

  // Parse DatiRiepilogo
  const riepilogoEls = getAllElementsByLocalName(body, 'DatiRiepilogo');
  const riepilogoIva: VatSummaryLine[] = riepilogoEls.map((el) => ({
    aliquotaIVA: parseNumber(getTagText(el, 'AliquotaIVA'), 0),
    natura: getTagText(el, 'Natura') || undefined,
    imponibile: parseNumber(getTagText(el, 'ImponibileImporto'), 0),
    imposta: parseNumber(getTagText(el, 'Imposta'), 0),
    esigibilitaIVA: getTagText(el, 'EsigibilitaIVA') || 'I',
    riferimentoNormativo: getTagText(el, 'RiferimentoNormativo') || undefined,
  }));

  const totaleImponibile = round2(riepilogoIva.reduce((sum, r) => sum + r.imponibile, 0));
  const totaleImposta = round2(riepilogoIva.reduce((sum, r) => sum + r.imposta, 0));
  const calculatedTotal = round2(totaleImponibile + totaleImposta);

  const rawImportoStr = getTagText(datiGeneraliDoc, 'ImportoTotaleDocumento');
  const importoTotaleDocumento = rawImportoStr ? parseNumber(rawImportoStr, calculatedTotal) : calculatedTotal;

  // Payment data
  const dettaglioPag = getDirectChildElement(body, 'DettaglioPagamento');
  const modalitaPagamento = getTagText(dettaglioPag, 'ModalitaPagamento') || 'MP05';
  const dataScadenzaPagamento = getTagText(dettaglioPag, 'DataScadenzaPagamento') || undefined;
  const iban = getTagText(dettaglioPag, 'IBAN') || undefined;

  const progressivoInvio = getTagText(datiTrasmissione, 'ProgressivoInvio') || '00001';
  const formatoTrasmissione = getTagText(datiTrasmissione, 'FormatoTrasmissione') || 'FPR12';
  const codiceDestinatario = getTagText(datiTrasmissione, 'CodiceDestinatario') || '0000000';
  const pecDestinatario = getTagText(datiTrasmissione, 'PECDestinatario') || undefined;

  // Lookup counterparty in registry for default e-Bridge accounting codes
  const counterparty = direction === 'passiva' ? cedente : cessionario;
  const regMatch = registry.find(
    (c) =>
      c.partitaIva.replace(/^IT/i, '') === counterparty.partitaIva.replace(/^IT/i, '') &&
      counterparty.partitaIva.length > 0
  );

  const isCreditNote = tipoDocumento === 'TD04' || tipoDocumento === 'TD08';
  const causaleContabile =
    regMatch?.causaleDefault ||
    (direction === 'passiva' ? (isCreditNote ? 'NA' : 'FA') : isCreditNote ? 'NV' : 'FV');
  const contoContabile =
    regMatch?.contoDefault ||
    (direction === 'passiva' ? '601010 - Acquisto Merci / Servizi' : '401010 - Ricavi Vendite e Prestazioni');
  const registroIva = direction === 'passiva' ? 'IVA Acquisti Sez. 1' : 'IVA Vendite Sez. 1';

  const id = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const baseInvoice: ParsedInvoice = {
    id,
    dittaId: activeDitta.id,
    fileName,
    cleanFileName: buildCleanSdiFileName(cedente.partitaIva, progressivoInvio, fileName),
    wasP7M,
    direction,
    formatoTrasmissione,
    progressivoInvio,
    codiceDestinatario,
    pecDestinatario,
    tipoDocumento,
    divisa,
    dataDocumento: normalizedDate,
    originalDataRaw,
    dataRicezioneSdi: sdiMeta?.dataOraRicezione || timestampNote || undefined,
    numero,
    cedente,
    cessionario,
    linee,
    riepilogoIva,
    totaleImponibile,
    totaleImposta,
    importoTotaleDocumento,
    originalImportoTotale: importoTotaleDocumento,
    causaleDocumento,
    modalitaPagamento,
    dataScadenzaPagamento,
    iban,
    causaleContabile,
    contoContabile,
    registroIva,
    esclusaDaExport: false,
    verificata: false,
    anomalie: [],
    changeLog: [],
    rawXmlOriginal: xmlString,
    importedAt: new Date().toISOString(),
  };

  const anomalie = analyzeInvoiceAnomalies(baseInvoice, registry, existingInvoices);
  baseInvoice.anomalie = anomalie;
  baseInvoice.verificata = anomalie.every((a) => a.severity === 'info' || a.resolved);

  return baseInvoice;
}

function parseSdiMetadataXml(xmlText: string): SdiMetadataEntry | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  const nomeFile = getTagText(doc, 'NomeFile');
  const dataOraRicezione = getTagText(doc, 'DataOraRicezione') || getTagText(doc, 'DataOraConsegna');
  const identificativoSdI = getTagText(doc, 'IdentificativoSdI');
  if (!nomeFile) return null;
  return {
    invoiceFileName: nomeFile,
    dataOraRicezione: dataOraRicezione || undefined,
    identificativoSdI: identificativoSdI || undefined,
  };
}

export async function importInvoiceFiles(
  files: FileList | File[],
  activeDitta: DittaProfile,
  registry: RegistryContact[],
  existingInvoices: ParsedInvoice[]
): Promise<{ imported: ParsedInvoice[]; failed: string[] }> {
  const imported: ParsedInvoice[] = [];
  const failed: string[] = [];
  const runningList = [...existingInvoices];

  const fileArray = Array.from(files);

  for (const file of fileArray) {
    const lowerName = file.name.toLowerCase();

    if (lowerName.endsWith('.zip')) {
      try {
        const zip = await JSZip.loadAsync(file);
        const sdiMetaMap = new Map<string, SdiMetadataEntry>();
        const invoiceEntries: { name: string; entry: JSZip.JSZipObject }[] = [];

        zip.forEach((relativePath, entry) => {
          if (entry.dir) return;
          const baseName = relativePath.split('/').pop() || relativePath;
          const low = baseName.toLowerCase();
          if (low.includes('_mt_') && low.endsWith('.xml')) {
            invoiceEntries.push({ name: `__META__${baseName}`, entry });
          } else if (low.endsWith('.xml') || low.endsWith('.xml.p7m') || low.endsWith('.p7m')) {
            invoiceEntries.push({ name: baseName, entry });
          }
        });

        // Parse metadata files first
        for (const item of invoiceEntries.filter((x) => x.name.startsWith('__META__'))) {
          try {
            const bytes = await item.entry.async('uint8array');
            const xmlText = decodeXmlBytes(bytes);
            const meta = parseSdiMetadataXml(xmlText);
            if (meta) {
              sdiMetaMap.set(meta.invoiceFileName.toLowerCase(), meta);
              sdiMetaMap.set(meta.invoiceFileName.replace(/\.p7m$/i, '').toLowerCase(), meta);
            }
          } catch {
            // ignore broken metadata
          }
        }

        // Parse actual invoices
        for (const item of invoiceEntries.filter((x) => !x.name.startsWith('__META__'))) {
          try {
            const bytes = await item.entry.async('uint8array');
            const isP7M = item.name.toLowerCase().endsWith('.p7m');
            const xmlText = isP7M ? extractXmlFromP7M(bytes).xml : decodeXmlBytes(bytes);
            const meta =
              sdiMetaMap.get(item.name.toLowerCase()) ||
              sdiMetaMap.get(item.name.replace(/\.p7m$/i, '').toLowerCase());
            const parsed = parseFatturaXmlString(xmlText, item.name, isP7M, activeDitta, registry, runningList, meta);
            if (parsed) {
              imported.push(parsed);
              runningList.push(parsed);
            } else {
              failed.push(`${file.name} → ${item.name}`);
            }
          } catch {
            failed.push(`${file.name} → ${item.name}`);
          }
        }
      } catch {
        failed.push(file.name);
      }
    } else if (lowerName.endsWith('.xml') || lowerName.endsWith('.xml.p7m') || lowerName.endsWith('.p7m')) {
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const isP7M = lowerName.endsWith('.p7m');
        const xmlText = isP7M ? extractXmlFromP7M(bytes).xml : decodeXmlBytes(bytes);
        const parsed = parseFatturaXmlString(xmlText, file.name, isP7M, activeDitta, registry, runningList);
        if (parsed) {
          imported.push(parsed);
          runningList.push(parsed);
        } else {
          failed.push(file.name);
        }
      } catch {
        failed.push(file.name);
      }
    } else {
      failed.push(file.name);
    }
  }

  return { imported, failed };
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a clean, XSD-compliant FatturaPA 1.2.2 UTF-8 XML document ready for Buffetti e-Bridge import.
 */
export function generateCleanFatturaXml(invoice: ParsedInvoice): string {
  const fmtMoney = (n: number) => round2(n).toFixed(2);
  const cleanDenom = (s: string) => escapeXml(fixMojibake(s).trim().slice(0, 80));

  const linesXml = invoice.linee
    .map(
      (l) => `      <DettaglioLinee>
        <NumeroLinea>${l.numeroLinea}</NumeroLinea>
        <Descrizione>${escapeXml(fixMojibake(l.descrizione).trim())}</Descrizione>
        <Quantita>${l.quantita.toFixed(2)}</Quantita>
        <UnitaMisura>${escapeXml(l.unitaMisura || 'NR')}</UnitaMisura>
        <PrezzoUnitario>${fmtMoney(l.prezzoUnitario)}</PrezzoUnitario>
        <PrezzoTotale>${fmtMoney(l.prezzoTotale)}</PrezzoTotale>
        <AliquotaIVA>${fmtMoney(l.aliquotaIVA)}</AliquotaIVA>${
          l.natura ? `\n        <Natura>${escapeXml(l.natura)}</Natura>` : ''
        }
      </DettaglioLinee>`
    )
    .join('\n');

  const riepilogoXml = invoice.riepilogoIva
    .map(
      (r) => `      <DatiRiepilogo>
        <AliquotaIVA>${fmtMoney(r.aliquotaIVA)}</AliquotaIVA>${
          r.natura ? `\n        <Natura>${escapeXml(r.natura)}</Natura>` : ''
        }
        <ImponibileImporto>${fmtMoney(r.imponibile)}</ImponibileImporto>
        <Imposta>${fmtMoney(r.imposta)}</Imposta>
        <EsigibilitaIVA>${escapeXml(r.esigibilitaIVA || 'I')}</EsigibilitaIVA>${
          r.riferimentoNormativo
            ? `\n        <RiferimentoNormativo>${escapeXml(r.riferimentoNormativo)}</RiferimentoNormativo>`
            : ''
        }
      </DatiRiepilogo>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="${escapeXml(invoice.formatoTrasmissione || 'FPR12')}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <FatturaElettronicaHeader>
    <DatiTrasmissione>
      <IdTrasmittente>
        <IdPaese>${escapeXml(invoice.cedente.idPaese || 'IT')}</IdPaese>
        <IdCodice>${escapeXml(invoice.cedente.partitaIva)}</IdCodice>
      </IdTrasmittente>
      <ProgressivoInvio>${escapeXml(invoice.progressivoInvio)}</ProgressivoInvio>
      <FormatoTrasmissione>${escapeXml(invoice.formatoTrasmissione || 'FPR12')}</FormatoTrasmissione>
      <CodiceDestinatario>${escapeXml(invoice.codiceDestinatario || '0000000')}</CodiceDestinatario>${
        invoice.pecDestinatario
          ? `\n      <PECDestinatario>${escapeXml(invoice.pecDestinatario)}</PECDestinatario>`
          : ''
      }
    </DatiTrasmissione>
    <CedentePrestatore>
      <DatiAnagrafici>
        <IdFiscaleIVA>
          <IdPaese>${escapeXml(invoice.cedente.idPaese || 'IT')}</IdPaese>
          <IdCodice>${escapeXml(invoice.cedente.partitaIva)}</IdCodice>
        </IdFiscaleIVA>${
          invoice.cedente.codiceFiscale
            ? `\n        <CodiceFiscale>${escapeXml(invoice.cedente.codiceFiscale)}</CodiceFiscale>`
            : ''
        }
        <Anagrafica>
          <Denominazione>${cleanDenom(invoice.cedente.denominazione)}</Denominazione>
        </Anagrafica>
        <RegimeFiscale>${escapeXml(invoice.cedente.regimeFiscale || 'RF01')}</RegimeFiscale>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>${escapeXml(invoice.cedente.indirizzo || 'N.D.')}</Indirizzo>
        <CAP>${escapeXml(invoice.cedente.cap || '00100')}</CAP>
        <Comune>${escapeXml(invoice.cedente.comune || 'ROMA')}</Comune>${
          invoice.cedente.provincia ? `\n        <Provincia>${escapeXml(invoice.cedente.provincia)}</Provincia>` : ''
        }
        <Nazione>${escapeXml(invoice.cedente.idPaese || 'IT')}</Nazione>
      </Sede>
    </CedentePrestatore>
    <CessionarioCommittente>
      <DatiAnagrafici>${
        invoice.cessionario.partitaIva
          ? `\n        <IdFiscaleIVA>\n          <IdPaese>${escapeXml(invoice.cessionario.idPaese || 'IT')}</IdPaese>\n          <IdCodice>${escapeXml(invoice.cessionario.partitaIva)}</IdCodice>\n        </IdFiscaleIVA>`
          : ''
      }${
        invoice.cessionario.codiceFiscale
          ? `\n        <CodiceFiscale>${escapeXml(invoice.cessionario.codiceFiscale)}</CodiceFiscale>`
          : ''
      }
        <Anagrafica>
          <Denominazione>${cleanDenom(invoice.cessionario.denominazione)}</Denominazione>
        </Anagrafica>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>${escapeXml(invoice.cessionario.indirizzo || 'N.D.')}</Indirizzo>
        <CAP>${escapeXml(invoice.cessionario.cap || '00100')}</CAP>
        <Comune>${escapeXml(invoice.cessionario.comune || 'ROMA')}</Comune>${
          invoice.cessionario.provincia
            ? `\n        <Provincia>${escapeXml(invoice.cessionario.provincia)}</Provincia>`
            : ''
        }
        <Nazione>${escapeXml(invoice.cessionario.idPaese || 'IT')}</Nazione>
      </Sede>
    </CessionarioCommittente>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali>
      <DatiGeneraliDocumento>
        <TipoDocumento>${escapeXml(invoice.tipoDocumento)}</TipoDocumento>
        <Divisa>${escapeXml(invoice.divisa || 'EUR')}</Divisa>
        <Data>${escapeXml(invoice.dataDocumento)}</Data>
        <Numero>${escapeXml(invoice.numero)}</Numero>
        <ImportoTotaleDocumento>${fmtMoney(invoice.importoTotaleDocumento)}</ImportoTotaleDocumento>${
          invoice.causaleDocumento
            ? `\n        <Causale>${escapeXml(fixMojibake(invoice.causaleDocumento))}</Causale>`
            : ''
        }
      </DatiGeneraliDocumento>
    </DatiGenerali>
    <DatiBeniServizi>
${linesXml}
${riepilogoXml}
    </DatiBeniServizi>
    <DatiPagamento>
      <CondizioniPagamento>TP02</CondizioniPagamento>
      <DettaglioPagamento>
        <ModalitaPagamento>${escapeXml(invoice.modalitaPagamento || 'MP05')}</ModalitaPagamento>${
          invoice.dataScadenzaPagamento
            ? `\n        <DataScadenzaPagamento>${escapeXml(invoice.dataScadenzaPagamento)}</DataScadenzaPagamento>`
            : ''
        }
        <ImportoPagamento>${fmtMoney(invoice.importoTotaleDocumento)}</ImportoPagamento>${
          invoice.iban ? `\n        <IBAN>${escapeXml(invoice.iban)}</IBAN>` : ''
        }
      </DettaglioPagamento>
    </DatiPagamento>
  </FatturaElettronicaBody>
</p:FatturaElettronica>`;
}
