import { DittaProfile, ParsedInvoice, RegistryContact } from '../types/invoice';
import { parseFatturaXmlString } from '../utils/fatturaParser';

export const DEFAULT_DITTE: DittaProfile[] = [
  {
    id: 'ditta_rossi',
    ragioneSociale: 'TECNOMECCANICA VALDERA S.R.L.',
    partitaIva: '01234567897',
    codiceFiscale: '01234567897',
    codiceDestinatario: 'M5UXCR1',
    regimeIva: 'Mensile',
    codiceDittaEBridge: '00142',
  },
  {
    id: 'ditta_bellini',
    ragioneSociale: 'STUDIO ARCHITETTURA BELLINI & ASSOCIATI',
    partitaIva: '04567890126',
    codiceFiscale: '04567890126',
    codiceDestinatario: 'KRRH6B9',
    regimeIva: 'Trimestrale',
    codiceDittaEBridge: '00208',
  },
  {
    id: 'ditta_marchetti',
    ragioneSociale: 'FORNO ARTIGIANO MARCHETTI S.A.S.',
    partitaIva: '02847190549',
    codiceFiscale: '02847190549',
    codiceDestinatario: 'USAL8PV',
    regimeIva: 'Trimestrale',
    codiceDittaEBridge: '00315',
  },
];

export const DEFAULT_REGISTRY: RegistryContact[] = [
  {
    id: 'reg_1',
    partitaIva: '03918274659',
    codiceFiscale: '03918274659',
    denominazioneCanonica: 'OFFICINE MECCANICHE ROSSI S.R.L.',
    tipo: 'Fornitore',
    contoDefault: '601010 - Acquisto Materie Prime',
    causaleDefault: 'FA',
    comune: 'PONTEDERA',
    provincia: 'PI',
    note: 'Spesso esportato con sigla abbreviata OFF MECC ROSSI',
  },
  {
    id: 'reg_2',
    partitaIva: '05129384714',
    codiceFiscale: '05129384714',
    denominazioneCanonica: 'SOCIETÀ EDILE F.LLI SANTORO & C. S.R.L.',
    tipo: 'Fornitore',
    contoDefault: '605040 - Manutenzioni e Riparazioni',
    causaleDefault: 'FA',
    comune: 'FIRENZE',
    provincia: 'FI',
    note: 'Attenzione agli accenti UTF-8 su Società',
  },
  {
    id: 'reg_3',
    partitaIva: '06482910376',
    codiceFiscale: '06482910376',
    denominazioneCanonica: 'ENERGIA TOSCANA FORNITURE S.P.A.',
    tipo: 'Fornitore',
    contoDefault: '605010 - Utenze Elettriche e Gas',
    causaleDefault: 'FA',
    comune: 'LUCCA',
    provincia: 'LU',
  },
  {
    id: 'reg_4',
    partitaIva: '07291836455',
    codiceFiscale: '07291836455',
    denominazioneCanonica: 'LOGISTICA TIRRENO EXPRESS S.R.L.',
    tipo: 'Fornitore',
    contoDefault: '605030 - Spese di Trasporto',
    causaleDefault: 'FA',
    comune: 'LIVORNO',
    provincia: 'LI',
  },
  {
    id: 'reg_5',
    partitaIva: '08152637495',
    codiceFiscale: '08152637495',
    denominazioneCanonica: 'INDUSTRIE CHIMICHE ADRIATICHE S.P.A.',
    tipo: 'Cliente',
    contoDefault: '401010 - Ricavi Vendite Prodotti',
    causaleDefault: 'FV',
    comune: 'BOLOGNA',
    provincia: 'BO',
  },
];

function makeSampleXml(params: {
  progressivo: string;
  cedPiva: string;
  cedName: string;
  cedComune: string;
  cedProv: string;
  cesPiva: string;
  cesName: string;
  cesComune: string;
  cesProv: string;
  tipoDoc?: string;
  dataRaw: string;
  numero: string;
  descrizione: string;
  imponibile: number;
  aliquota: number;
  natura?: string;
  totaleOverride?: number;
  causale?: string;
}): string {
  const imposta = Math.round(params.imponibile * (params.aliquota / 100) * 100) / 100;
  const totale = params.totaleOverride ?? Math.round((params.imponibile + imposta) * 100) / 100;

  return `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">
  <FatturaElettronicaHeader>
    <DatiTrasmissione>
      <IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>${params.cedPiva}</IdCodice></IdTrasmittente>
      <ProgressivoInvio>${params.progressivo}</ProgressivoInvio>
      <FormatoTrasmissione>FPR12</FormatoTrasmissione>
      <CodiceDestinatario>M5UXCR1</CodiceDestinatario>
    </DatiTrasmissione>
    <CedentePrestatore>
      <DatiAnagrafici>
        <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${params.cedPiva}</IdCodice></IdFiscaleIVA>
        <CodiceFiscale>${params.cedPiva}</CodiceFiscale>
        <Anagrafica><Denominazione>${params.cedName}</Denominazione></Anagrafica>
        <RegimeFiscale>RF01</RegimeFiscale>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>Via Industriale 14</Indirizzo>
        <CAP>56025</CAP>
        <Comune>${params.cedComune}</Comune>
        <Provincia>${params.cedProv}</Provincia>
        <Nazione>IT</Nazione>
      </Sede>
    </CedentePrestatore>
    <CessionarioCommittente>
      <DatiAnagrafici>
        <IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>${params.cesPiva}</IdCodice></IdFiscaleIVA>
        <CodiceFiscale>${params.cesPiva}</CodiceFiscale>
        <Anagrafica><Denominazione>${params.cesName}</Denominazione></Anagrafica>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>Viale Europa 88</Indirizzo>
        <CAP>56025</CAP>
        <Comune>${params.cesComune}</Comune>
        <Provincia>${params.cesProv}</Provincia>
        <Nazione>IT</Nazione>
      </Sede>
    </CessionarioCommittente>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali>
      <DatiGeneraliDocumento>
        <TipoDocumento>${params.tipoDoc || 'TD01'}</TipoDocumento>
        <Divisa>EUR</Divisa>
        <Data>${params.dataRaw}</Data>
        <Numero>${params.numero}</Numero>
        <ImportoTotaleDocumento>${totale.toFixed(2)}</ImportoTotaleDocumento>
        ${params.causale ? `<Causale>${params.causale}</Causale>` : ''}
      </DatiGeneraliDocumento>
    </DatiGenerali>
    <DatiBeniServizi>
      <DettaglioLinee>
        <NumeroLinea>1</NumeroLinea>
        <Descrizione>${params.descrizione}</Descrizione>
        <Quantita>1.00</Quantita>
        <UnitaMisura>NR</UnitaMisura>
        <PrezzoUnitario>${params.imponibile.toFixed(2)}</PrezzoUnitario>
        <PrezzoTotale>${params.imponibile.toFixed(2)}</PrezzoTotale>
        <AliquotaIVA>${params.aliquota.toFixed(2)}</AliquotaIVA>
        ${params.natura ? `<Natura>${params.natura}</Natura>` : ''}
      </DettaglioLinee>
      <DatiRiepilogo>
        <AliquotaIVA>${params.aliquota.toFixed(2)}</AliquotaIVA>
        ${params.natura ? `<Natura>${params.natura}</Natura>` : ''}
        <ImponibileImporto>${params.imponibile.toFixed(2)}</ImponibileImporto>
        <Imposta>${imposta.toFixed(2)}</Imposta>
        <EsigibilitaIVA>I</EsigibilitaIVA>
      </DatiRiepilogo>
    </DatiBeniServizi>
    <DatiPagamento>
      <CondizioniPagamento>TP02</CondizioniPagamento>
      <DettaglioPagamento>
        <ModalitaPagamento>MP05</ModalitaPagamento>
        <DataScadenzaPagamento>2026-12-31</DataScadenzaPagamento>
        <ImportoPagamento>${totale.toFixed(2)}</ImportoPagamento>
        <IBAN>IT60X0542811101000000123456</IBAN>
      </DettaglioPagamento>
    </DatiPagamento>
  </FatturaElettronicaBody>
</p:FatturaElettronica>`;
}

/**
 * Generates a realistic batch of FatturaPA XML files demonstrating the exact e-Bridge
 * export/reading bugs (corrupted UTF-8 names, mutated supplier names, UTC midnight shift,
 * P7M envelope, rounding error, duplicate file, 4-day gap, and outgoing numbering gap).
 */
export function buildSampleBatchInvoices(
  ditta: DittaProfile,
  registry: RegistryContact[]
): ParsedInvoice[] {
  const samples: { xml: string; fileName: string; wasP7M: boolean }[] = [
    {
      fileName: 'IT05129384714_00412.xml.p7m',
      wasP7M: true,
      xml: makeSampleXml({
        progressivo: '00412',
        cedPiva: '05129384714',
        cedName: 'SocietÃ  Edile F.lli Santoro &amp;amp; C. S.r.l.',
        cedComune: 'FIRENZE',
        cedProv: 'FI',
        cesPiva: ditta.partitaIva,
        cesName: ditta.ragioneSociale,
        cesComune: 'PONTEDERA',
        cesProv: 'PI',
        dataRaw: '2026-11-02',
        numero: 'FT-2026/881',
        descrizione: 'Opere murarie e manutenzione capannone industriale',
        imponibile: 1850.0,
        aliquota: 22,
        causale: 'Saldo lavori manutenzione novembre',
      }),
    },
    {
      fileName: 'IT03918274659_00109.xml',
      wasP7M: false,
      xml: makeSampleXml({
        progressivo: '00109',
        cedPiva: '03918274659',
        cedName: 'OFF MECC ROSSI SRL',
        cedComune: 'PONTEDERA',
        cedProv: 'PI',
        cesPiva: ditta.partitaIva,
        cesName: ditta.ragioneSociale,
        cesComune: 'PONTEDERA',
        cesProv: 'PI',
        dataRaw: '2026-11-03T23:30:00Z',
        numero: '2026/415',
        descrizione: 'Fornitura semilavorati acciaio inox AISI 316',
        imponibile: 3420.0,
        aliquota: 22,
        causale: 'DDT n. 1102 del 03/11/2026',
      }),
    },
    {
      fileName: 'IT06482910376_00894.xml.p7m',
      wasP7M: true,
      xml: makeSampleXml({
        progressivo: '00894',
        cedPiva: '06482910376',
        cedName: 'ENERGIA TOSCANA FORNITURE S.P.A.',
        cedComune: 'LUCCA',
        cedProv: 'LU',
        cesPiva: ditta.partitaIva,
        cesName: ditta.ragioneSociale,
        cesComune: 'PONTEDERA',
        cesProv: 'PI',
        dataRaw: '2026-11-09',
        numero: 'EN-994021',
        descrizione: 'Fornitura energia elettrica stabilimento — periodo Ott/Nov',
        imponibile: 1140.5,
        aliquota: 22,
        totaleOverride: 1369.41, // Intentional € 22.00 mismatch vs 1391.41
        causale: 'Utenza POD IT001E55492011',
      }),
    },
    {
      fileName: 'IT07291836455_00231.xml',
      wasP7M: false,
      xml: makeSampleXml({
        progressivo: '00231',
        cedPiva: '07291836455',
        cedName: 'LOGISTICA TIRRENO EXPRESS S.R.L.',
        cedComune: 'LIVORNO',
        cedProv: 'LI',
        cesPiva: ditta.partitaIva,
        cesName: ditta.ragioneSociale,
        cesComune: 'PONTEDERA',
        cesProv: 'PI',
        dataRaw: '2026-11-10',
        numero: 'TR/2026/1184',
        descrizione: 'Servizi di trasporto merci nazionali franco destino',
        imponibile: 460.0,
        aliquota: 22,
      }),
    },
    {
      fileName: 'IT07291836455_00231_COPIA.xml',
      wasP7M: false,
      xml: makeSampleXml({
        progressivo: '00231',
        cedPiva: '07291836455',
        cedName: 'LOGISTICA TIRRENO EXPRESS S.R.L.',
        cedComune: 'LIVORNO',
        cedProv: 'LI',
        cesPiva: ditta.partitaIva,
        cesName: ditta.ragioneSociale,
        cesComune: 'PONTEDERA',
        cesProv: 'PI',
        dataRaw: '2026-11-10',
        numero: 'TR/2026/1184',
        descrizione: 'Servizi di trasporto merci nazionali franco destino',
        imponibile: 460.0,
        aliquota: 22,
      }),
    },
    {
      fileName: `IT${ditta.partitaIva}_00142.xml`,
      wasP7M: false,
      xml: makeSampleXml({
        progressivo: '00142',
        cedPiva: ditta.partitaIva,
        cedName: ditta.ragioneSociale,
        cedComune: 'PONTEDERA',
        cedProv: 'PI',
        cesPiva: '08152637495',
        cesName: 'INDUSTRIE CHIMICHE ADRIATICHE S.P.A.',
        cesComune: 'BOLOGNA',
        cesProv: 'BO',
        dataRaw: '2026-11-11',
        numero: '142/2026',
        descrizione: 'Lavorazione meccanica di precisione su commessa B-88',
        imponibile: 4200.0,
        aliquota: 22,
      }),
    },
    {
      fileName: `IT${ditta.partitaIva}_00144.xml`,
      wasP7M: false,
      xml: makeSampleXml({
        progressivo: '00144',
        cedPiva: ditta.partitaIva,
        cedName: ditta.ragioneSociale,
        cedComune: 'PONTEDERA',
        cedProv: 'PI',
        cesPiva: '08152637495',
        cesName: 'INDUSTRIE CHIMICHE ADRIATICHE S.P.A.',
        cesComune: 'BOLOGNA',
        cesProv: 'BO',
        dataRaw: '2026-11-16',
        numero: '144/2026',
        descrizione: 'Fornitura valvole ad alta pressione — lotto 2',
        imponibile: 2950.0,
        aliquota: 0, // Missing Natura IVA intentionally!
      }),
    },
  ];

  const list: ParsedInvoice[] = [];
  for (const s of samples) {
    const parsed = parseFatturaXmlString(s.xml, s.fileName, s.wasP7M, ditta, registry, list);
    if (parsed) {
      list.push(parsed);
    }
  }
  return list;
}
