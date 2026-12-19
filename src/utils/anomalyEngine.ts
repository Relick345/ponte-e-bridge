import {
  ContinuityGap,
  InvoiceAnomaly,
  NumberingGap,
  ParsedInvoice,
  RegistryContact,
  VatSummaryLine,
} from '../types/invoice';

const MOJIBAKE_MAP: [RegExp, string][] = [
  [/Ã /g, 'à'],
  [/Ã¨/g, 'è'],
  [/Ã©/g, 'é'],
  [/Ã¬/g, 'ì'],
  [/Ã²/g, 'ò'],
  [/Ã¹/g, 'ù'],
  [/Ã€/g, 'À'],
  [/Ãˆ/g, 'È'],
  [/Ã‰/g, 'É'],
  [/ÃŒ/g, 'Ì'],
  [/Ã’/g, 'Ò'],
  [/Ã™/g, 'Ù'],
  [/â€™/g, "'"],
  [/â€˜/g, "'"],
  [/â€œ/g, '"'],
  [/â€/g, '"'],
  [/â€“/g, '-'],
  [/Â°/g, '°'],
  [/Â /g, ' '],
  [/&amp;/gi, '&'],
  [/&apos;/gi, "'"],
  [/&quot;/gi, '"'],
  [/\s{2,}/g, ' '],
];

export function hasMojibakeOrDirtyChars(str: string): boolean {
  if (!str) return false;
  return (
    /Ã[ ¨©¬²¹€ˆ‰Œ’™]|â€|Â°|&amp;|&apos;|&quot;|\s{2,}|[\r\n\t]/.test(str) ||
    str !== str.trim()
  );
}

export function fixMojibake(str: string): string {
  let out = str.replace(/[\r\n\t]+/g, ' ').trim();
  for (const [pattern, replacement] of MOJIBAKE_MAP) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** Keyword → Natura IVA code map, checked in order against RiferimentoNormativo text (Italian). */
const NATURA_KEYWORD_RULES: [RegExp, string][] = [
  [/san\s*marino/i, 'N3.3'],
  [/intracomunitari/i, 'N3.2'],
  [/esportazion/i, 'N3.1'],
  [/dichiarazion[ei]\s+d['’]?\s*intento|plafond/i, 'N3.5'],
  [/regime\s+del\s+margine/i, 'N5'],
  [/invers(ione)?\s+contabile|revers[e]?\s*charge/i, 'N6.1'],
  [/art\.?\s*15|escluse/i, 'N1'],
  [/art\.?\s*10|esente/i, 'N4'],
  [/regime\s+forfettari|regime\s+dei\s+minimi/i, 'N2.2'],
];

/**
 * Infers which Natura IVA code a 0%-rate summary row is missing, instead of always
 * defaulting to N2.2. Prefers a matching line-level Natura already present on the invoice
 * (strong signal), then keyword matches in RiferimentoNormativo (medium signal), and only
 * falls back to a generic default when neither clue is available (flagged as not confident).
 */
export function inferNaturaIva(
  invoice: ParsedInvoice,
  summary: VatSummaryLine
): { code: string; confident: boolean; reason: string } {
  const lineMatch = invoice.linee.find((l) => l.natura && l.aliquotaIVA === summary.aliquotaIVA);
  if (lineMatch?.natura) {
    return { code: lineMatch.natura, confident: true, reason: `una riga analoga (${lineMatch.descrizione.slice(0, 40)})` };
  }

  const normativo = summary.riferimentoNormativo || '';
  for (const [pattern, code] of NATURA_KEYWORD_RULES) {
    if (pattern.test(normativo)) {
      return { code, confident: true, reason: `il riferimento normativo "${normativo.slice(0, 60)}"` };
    }
  }

  return { code: 'N2.2', confident: false, reason: 'nessun indizio disponibile' };
}

/**
 * Validates Italian 11-digit Partita IVA using official ministerial Luhn-variant algorithm.
 */
export function isValidItalianPartitaIva(piva: string): boolean {
  const digits = piva.replace(/^IT/i, '').trim();
  if (!/^\d{11}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const n = Number(digits[i]);
    if (i % 2 === 0) {
      sum += n;
    } else {
      const doubled = n * 2;
      sum += doubled > 9 ? doubled - 9 : doubled;
    }
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(digits[10]);
}

/**
 * Normalizes FatturaPA dates and detects UTC/CET timezone shift issues or non-ISO dates.
 */
export function normalizeDateString(raw: string): {
  normalizedDate: string;
  hadTimeOrFormatIssue: boolean;
  timestampNote?: string;
  issueDescription?: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    const today = new Date().toISOString().slice(0, 10);
    return {
      normalizedDate: today,
      hadTimeOrFormatIssue: true,
      issueDescription: 'Data documento mancante nell’XML.',
    };
  }

  // Standard clean YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { normalizedDate: trimmed, hadTimeOrFormatIssue: false };
  }

  // ISO with time / timezone (classic e-Bridge / export timezone shift bug!)
  const isoTimeMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:?\d{2})?$/);
  if (isoTimeMatch) {
    const baseDate = isoTimeMatch[1];
    const timePart = isoTimeMatch[2];
    const tzPart = isoTimeMatch[3] || '';

    // Check if UTC late-evening timestamp causes a date shift in Europe/Rome (+1/+2)
    let correctedDate = baseDate;
    let desc = `La data contiene un orario/fuso (${trimmed}) non ammesso dallo schema FatturaPA (<Data> deve essere AAAA-MM-GG).`;

    if (tzPart === 'Z' || tzPart === '+00:00' || tzPart === '+0000') {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        const romeDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Rome',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(parsed);
        if (romeDate !== baseDate) {
          correctedDate = romeDate;
          desc = `Fuso orario UTC (${trimmed}) sposta la data al giorno precedente rispetto all’ora italiana (${romeDate}). Rischio competenza IVA errata.`;
        }
      }
    } else if (tzPart && timePart >= '22:00') {
      desc = `Orario serale con fuso (${trimmed}): alcuni importatori spostano la data al giorno successivo. Normalizzare in ${baseDate}.`;
    }

    return {
      normalizedDate: correctedDate,
      hadTimeOrFormatIssue: true,
      timestampNote: `${correctedDate} ${timePart}`,
      issueDescription: desc,
    };
  }

  // Italian DD/MM/YYYY or DD-MM-YYYY
  const itMatch = trimmed.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
  if (itMatch) {
    const iso = `${itMatch[3]}-${itMatch[2]}-${itMatch[1]}`;
    return {
      normalizedDate: iso,
      hadTimeOrFormatIssue: true,
      issueDescription: `Formato data non conforme (${trimmed}): e-Bridge e SdI richiedono il formato ISO AAAA-MM-GG (${iso}).`,
    };
  }

  return {
    normalizedDate: trimmed.slice(0, 10),
    hadTimeOrFormatIssue: true,
    issueDescription: `Formato data anomalo (${trimmed}). Verificare manualmente prima dell’importazione in e-Bridge.`,
  };
}

export function analyzeInvoiceAnomalies(
  invoice: ParsedInvoice,
  registry: RegistryContact[],
  existingInvoices: ParsedInvoice[]
): InvoiceAnomaly[] {
  const anomalies: InvoiceAnomaly[] = [];
  const party = invoice.direction === 'passiva' ? invoice.cedente : invoice.cessionario;
  const partyLabel = invoice.direction === 'passiva' ? 'Cedente / Fornitore' : 'Cessionario / Cliente';

  // 1. P7M wrapper notice
  if (invoice.wasP7M) {
    anomalies.push({
      id: `${invoice.id}_p7m`,
      code: 'P7M_ENVELOPE',
      severity: 'info',
      field: 'fileName',
      title: 'Involucro firma digitale .p7m rimosso',
      description: `Il file originale (${invoice.fileName}) era firmato CAdES (.p7m). L’XML puro è stato estratto automaticamente per l’importazione diretta in e-Bridge.`,
      originalValue: invoice.fileName,
      suggestedValue: invoice.cleanFileName,
      autoFixable: false,
      resolved: true,
      resolvedAt: new Date().toISOString(),
    });
  }

  // 2. Date / Timezone corruption check
  const dateCheck = normalizeDateString(invoice.originalDataRaw);
  if (dateCheck.hadTimeOrFormatIssue && invoice.originalDataRaw !== invoice.dataDocumento) {
    anomalies.push({
      id: `${invoice.id}_date_shift`,
      code: 'DATE_TIME_SHIFT',
      severity: 'error',
      field: 'dataDocumento',
      title: 'Data/ora alterata o fuso orario nell’XML',
      description:
        dateCheck.issueDescription ||
        'La data documento contiene un timestamp o formato incompatibile con e-Bridge.',
      originalValue: invoice.originalDataRaw,
      suggestedValue: dateCheck.normalizedDate,
      autoFixable: true,
      resolved: false,
    });
  }

  // Also check if SdI reception date is earlier than document date (classic date corruption)
  if (invoice.dataRicezioneSdi) {
    const sdiDay = invoice.dataRicezioneSdi.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(sdiDay) && sdiDay < invoice.dataDocumento) {
      anomalies.push({
        id: `${invoice.id}_date_sdi_conflict`,
        code: 'DATE_TIME_SHIFT',
        severity: 'warning',
        field: 'dataDocumento',
        title: 'Data documento successiva alla ricezione SdI',
        description: `La data documento (${invoice.dataDocumento}) è successiva alla data di ricezione SdI (${sdiDay}). Verificare se l’ora di esportazione ha spostato il giorno.`,
        originalValue: invoice.dataDocumento,
        suggestedValue: sdiDay,
        autoFixable: true,
        resolved: false,
      });
    }
  }

  // 3. Mojibake / encoding corruption on Denominazione
  if (hasMojibakeOrDirtyChars(party.denominazione)) {
    const fixed = fixMojibake(party.denominazione);
    anomalies.push({
      id: `${invoice.id}_mojibake`,
      code: 'MOJIBAKE_NAME',
      severity: 'error',
      field: 'denominazione',
      title: `Caratteri corrotti nella ragione sociale (${partyLabel})`,
      description: `Rilevati caratteri accentati/entità HTML danneggiati dall’esportazione (UTF-8 / Windows-1252). In e-Bridge creerebbero un’anagrafica errata.`,
      originalValue: party.denominazione,
      suggestedValue: fixed,
      autoFixable: true,
      resolved: false,
    });
  }

  // 4. Registry canonical name mismatch (same P.IVA, altered name!)
  const cleanPiva = party.partitaIva.replace(/^IT/i, '').trim();
  const regContact = registry.find((c) => c.partitaIva.replace(/^IT/i, '').trim() === cleanPiva && cleanPiva.length > 0);
  if (regContact) {
    const cleanedCurrent = fixMojibake(party.denominazione);
    if (cleanedCurrent.toLowerCase() !== regContact.denominazioneCanonica.toLowerCase()) {
      anomalies.push({
        id: `${invoice.id}_reg_name`,
        code: 'REGISTRY_NAME_MISMATCH',
        severity: 'warning',
        field: 'denominazione',
        title: 'Nome modificato rispetto alla Rubrica di Studio',
        description: `Per la P.IVA ${cleanPiva} la denominazione canonica in studio è "${regContact.denominazioneCanonica}", mentre il file riporta "${party.denominazione}". Allineare evita duplicati in e-Bridge.`,
        originalValue: party.denominazione,
        suggestedValue: regContact.denominazioneCanonica,
        autoFixable: true,
        resolved: false,
      });
    }
  }

  // 5. Name > 80 characters (FatturaPA XSD / e-Bridge truncation limit)
  if (party.denominazione.length > 80) {
    const truncated = fixMojibake(party.denominazione).slice(0, 80).trim();
    anomalies.push({
      id: `${invoice.id}_name_len`,
      code: 'NAME_TOO_LONG',
      severity: 'warning',
      field: 'denominazione',
      title: 'Ragione sociale oltre gli 80 caratteri',
      description: `La denominazione ha ${party.denominazione.length} caratteri: e-Bridge tronca automaticamente oltre gli 80 caratteri rischiando discrepanze.`,
      originalValue: party.denominazione,
      suggestedValue: truncated,
      autoFixable: true,
      resolved: false,
    });
  }

  // 6. Total document arithmetic quadrature
  const expectedTotal = Math.round((invoice.totaleImponibile + invoice.totaleImposta + Number.EPSILON) * 100) / 100;
  const diff = Math.abs(invoice.importoTotaleDocumento - expectedTotal);
  if (diff > 0.02) {
    anomalies.push({
      id: `${invoice.id}_total_mismatch`,
      code: 'TOTAL_MISMATCH',
      severity: 'error',
      field: 'importoTotaleDocumento',
      title: 'Squadratura Importo Totale Documento',
      description: `Imponibile (€ ${invoice.totaleImponibile.toFixed(2)}) + IVA (€ ${invoice.totaleImposta.toFixed(2)}) = € ${expectedTotal.toFixed(2)}, ma l’XML indica € ${invoice.importoTotaleDocumento.toFixed(2)} (scarto € ${diff.toFixed(2)}).`,
      originalValue: invoice.importoTotaleDocumento.toFixed(2),
      suggestedValue: expectedTotal.toFixed(2),
      autoFixable: true,
      resolved: false,
    });
  }

  // 7. Italian P.IVA checksum check
  if (party.idPaese === 'IT' && cleanPiva.length > 0 && !isValidItalianPartitaIva(cleanPiva)) {
    anomalies.push({
      id: `${invoice.id}_piva_invalid`,
      code: 'VAT_CHECKSUM_ERROR',
      severity: 'error',
      field: 'partitaIva',
      title: 'Partita IVA formalmente non valida',
      description: `La Partita IVA "${cleanPiva}" non supera il controllo formale (algoritmo di controllo Agenzia delle Entrate). Verificare prima dell’invio in contabilità.`,
      originalValue: cleanPiva,
      autoFixable: false,
      resolved: false,
    });
  }

  // 8. Missing Natura IVA on 0% rate — try to infer the real code from available clues
  // (a matching line-level Natura, or keywords in RiferimentoNormativo) before ever
  // falling back to a blind guess, and mark low-confidence guesses as NOT auto-fixable
  // so an accountant reviews them instead of a wrong code being bulk-applied.
  const zeroRateSummaries = invoice.riepilogoIva.filter((r) => r.aliquotaIVA === 0 && !r.natura);
  if (zeroRateSummaries.length > 0) {
    const inferred = inferNaturaIva(invoice, zeroRateSummaries[0]);
    anomalies.push({
      id: `${invoice.id}_natura`,
      code: 'MISSING_NATURA_IVA',
      severity: 'warning',
      field: 'riepilogoIva',
      title: 'Codice Natura IVA mancante per aliquota 0%',
      description: inferred.confident
        ? `Codice Natura mancante sul riepilogo 0,00% — dedotto "${inferred.code}" da ${inferred.reason}.`
        : `Presente un riepilogo con aliquota 0,00% senza codice Natura (es. N2.2, N4, N6.1). Nessun riferimento normativo o riga analoga trovati: "${inferred.code}" è solo un'ipotesi di partenza, verificare manualmente prima di confermare.`,
      originalValue: 'Nessuna Natura',
      suggestedValue: inferred.code,
      autoFixable: inferred.confident,
      resolved: false,
    });
  }

  // 9. Duplicate check against existing invoices in the batch
  const dup = existingInvoices.find(
    (other) =>
      other.id !== invoice.id &&
      other.dittaId === invoice.dittaId &&
      other.cedente.partitaIva === invoice.cedente.partitaIva &&
      other.numero.toLowerCase() === invoice.numero.toLowerCase() &&
      other.dataDocumento === invoice.dataDocumento &&
      other.tipoDocumento === invoice.tipoDocumento
  );
  if (dup) {
    anomalies.push({
      id: `${invoice.id}_dup`,
      code: 'DUPLICATE_INVOICE',
      severity: 'error',
      field: 'numero',
      title: 'Fattura duplicata nel lotto',
      description: `Documento n. ${invoice.numero} del ${invoice.dataDocumento} già presente (${dup.fileName}). Escludere dall’esportazione per evitare doppia prima nota in e-Bridge.`,
      originalValue: invoice.numero,
      autoFixable: false,
      resolved: false,
    });
  }

  return anomalies;
}

/**
 * Applies all auto-fixable anomalies to a single invoice and records every change in changeLog.
 */
export function applyAutoFixesToInvoice(invoice: ParsedInvoice): ParsedInvoice {
  const updated: ParsedInvoice = {
    ...invoice,
    cedente: { ...invoice.cedente },
    cessionario: { ...invoice.cessionario },
    riepilogoIva: invoice.riepilogoIva.map((r) => ({ ...r })),
    anomalie: invoice.anomalie.map((a) => ({ ...a })),
    changeLog: [...invoice.changeLog],
  };

  const now = new Date().toISOString();
  const targetParty = updated.direction === 'passiva' ? updated.cedente : updated.cessionario;

  for (const anomaly of updated.anomalie) {
    if (anomaly.resolved || !anomaly.autoFixable || !anomaly.suggestedValue) continue;

    if (anomaly.code === 'MOJIBAKE_NAME' || anomaly.code === 'REGISTRY_NAME_MISMATCH' || anomaly.code === 'NAME_TOO_LONG') {
      const before = targetParty.denominazione;
      // Prefer registry canonical name if present
      const regAnomaly = updated.anomalie.find((a) => a.code === 'REGISTRY_NAME_MISMATCH' && !a.resolved);
      const nextVal = regAnomaly?.suggestedValue || anomaly.suggestedValue;
      if (before !== nextVal) {
        targetParty.denominazione = nextVal;
        updated.changeLog.push({
          timestamp: now,
          field: updated.direction === 'passiva' ? 'Denominazione Fornitore' : 'Denominazione Cliente',
          before,
          after: nextVal,
          reason: anomaly.title,
        });
      }
      anomaly.resolved = true;
      anomaly.resolvedAt = now;
    } else if (anomaly.code === 'DATE_TIME_SHIFT') {
      const before = updated.originalDataRaw !== updated.dataDocumento ? updated.originalDataRaw : updated.dataDocumento;
      updated.dataDocumento = anomaly.suggestedValue;
      updated.changeLog.push({
        timestamp: now,
        field: 'Data Documento',
        before,
        after: anomaly.suggestedValue,
        reason: anomaly.title,
      });
      anomaly.resolved = true;
      anomaly.resolvedAt = now;
    } else if (anomaly.code === 'TOTAL_MISMATCH') {
      const before = updated.importoTotaleDocumento.toFixed(2);
      const nextNum = Number(anomaly.suggestedValue);
      if (Number.isFinite(nextNum)) {
        updated.importoTotaleDocumento = nextNum;
        updated.changeLog.push({
          timestamp: now,
          field: 'Importo Totale Documento',
          before: `€ ${before}`,
          after: `€ ${nextNum.toFixed(2)}`,
          reason: anomaly.title,
        });
      }
      anomaly.resolved = true;
      anomaly.resolvedAt = now;
    } else if (anomaly.code === 'MISSING_NATURA_IVA') {
      updated.riepilogoIva = updated.riepilogoIva.map((r) =>
        r.aliquotaIVA === 0 && !r.natura ? { ...r, natura: anomaly.suggestedValue } : r
      );
      updated.changeLog.push({
        timestamp: now,
        field: 'Natura IVA (0%)',
        before: 'Mancante',
        after: anomaly.suggestedValue,
        reason: anomaly.title,
      });
      anomaly.resolved = true;
      anomaly.resolvedAt = now;
    }
  }

  // Mark remaining resolved name anomalies if canonical name fixed them
  for (const anomaly of updated.anomalie) {
    if (
      !anomaly.resolved &&
      (anomaly.code === 'MOJIBAKE_NAME' || anomaly.code === 'NAME_TOO_LONG') &&
      !hasMojibakeOrDirtyChars(targetParty.denominazione) &&
      targetParty.denominazione.length <= 80
    ) {
      anomaly.resolved = true;
      anomaly.resolvedAt = now;
    }
  }

  const hasOpenBlockers = updated.anomalie.some((a) => !a.resolved && (a.severity === 'error' || a.severity === 'warning'));
  updated.verificata = !hasOpenBlockers;

  return updated;
}

/**
 * Analyzes date gaps (>= 3 calendar days without invoices) and outgoing numbering gaps
 * to catch the "1 invoice every 3 days" sync malfunction.
 */
export function analyzeContinuity(invoices: ParsedInvoice[]): {
  dateGaps: ContinuityGap[];
  numberingGaps: NumberingGap[];
} {
  const active = invoices.filter((i) => !i.esclusaDaExport);
  const dateGaps: ContinuityGap[] = [];

  const uniqueDates = Array.from(new Set(active.map((i) => i.dataDocumento).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort();

  for (let i = 1; i < uniqueDates.length; i++) {
    const prev = new Date(`${uniqueDates[i - 1]}T00:00:00`);
    const curr = new Date(`${uniqueDates[i]}T00:00:00`);
    const diffDays = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24)) - 1;
    if (diffDays >= 3) {
      dateGaps.push({
        fromDate: uniqueDates[i - 1],
        toDate: uniqueDates[i],
        missingDays: diffDays,
        direction: 'tutte',
      });
    }
  }

  // Check progressive numbering gaps for outgoing (attive) invoices
  const numberingGaps: NumberingGap[] = [];
  const outgoing = active.filter((i) => i.direction === 'attiva');
  const groups = new Map<string, { num: number; raw: string }[]>();

  for (const inv of outgoing) {
    const match = inv.numero.trim().match(/^([^\d]*)(\d+)(.*)$/);
    if (!match) continue;
    const prefix = `${match[1]}*${match[3]}`;
    const num = Number(match[2]);
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix)!.push({ num, raw: inv.numero });
  }

  groups.forEach((items, prefix) => {
    const sorted = items.sort((a, b) => a.num - b.num);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].num - sorted[i - 1].num;
      if (gap > 1 && gap <= 20) {
        const missing: number[] = [];
        for (let n = sorted[i - 1].num + 1; n < sorted[i].num; n++) {
          missing.push(n);
        }
        numberingGaps.push({
          prefix: prefix.replace('*', ''),
          missingNumbers: missing,
          fromInvoice: sorted[i - 1].raw,
          toInvoice: sorted[i].raw,
        });
      }
    }
  });

  return { dateGaps, numberingGaps };
}
