export type InvoiceDirection = 'passiva' | 'attiva';

export type AnomalySeverity = 'error' | 'warning' | 'info';

export type AnomalyCode =
  | 'MOJIBAKE_NAME'
  | 'REGISTRY_NAME_MISMATCH'
  | 'NAME_TOO_LONG'
  | 'DATE_TIME_SHIFT'
  | 'P7M_ENVELOPE'
  | 'TOTAL_MISMATCH'
  | 'VAT_CHECKSUM_ERROR'
  | 'MISSING_NATURA_IVA'
  | 'DUPLICATE_INVOICE';

export interface InvoiceAnomaly {
  id: string;
  code: AnomalyCode;
  severity: AnomalySeverity;
  field: string;
  title: string;
  description: string;
  originalValue: string;
  suggestedValue?: string;
  autoFixable: boolean;
  resolved: boolean;
  resolvedAt?: string;
}

export interface InvoiceLine {
  numeroLinea: number;
  descrizione: string;
  quantita: number;
  unitaMisura: string;
  prezzoUnitario: number;
  prezzoTotale: number;
  aliquotaIVA: number;
  natura?: string;
}

export interface VatSummaryLine {
  aliquotaIVA: number;
  natura?: string;
  imponibile: number;
  imposta: number;
  esigibilitaIVA?: string;
  riferimentoNormativo?: string;
}

export interface PartyInfo {
  denominazione: string;
  originalDenominazione: string;
  partitaIva: string;
  codiceFiscale: string;
  idPaese: string;
  indirizzo: string;
  cap: string;
  comune: string;
  provincia: string;
  regimeFiscale?: string;
}

export interface InvoiceChangeLog {
  timestamp: string;
  field: string;
  before: string;
  after: string;
  reason: string;
}

export interface ParsedInvoice {
  id: string;
  dittaId: string;
  fileName: string;
  cleanFileName: string;
  wasP7M: boolean;
  direction: InvoiceDirection;
  formatoTrasmissione: string;
  progressivoInvio: string;
  codiceDestinatario: string;
  pecDestinatario?: string;
  tipoDocumento: string;
  divisa: string;
  dataDocumento: string;
  originalDataRaw: string;
  dataRicezioneSdi?: string;
  numero: string;
  cedente: PartyInfo;
  cessionario: PartyInfo;
  linee: InvoiceLine[];
  riepilogoIva: VatSummaryLine[];
  totaleImponibile: number;
  totaleImposta: number;
  importoTotaleDocumento: number;
  originalImportoTotale: number;
  causaleDocumento: string;
  modalitaPagamento: string;
  dataScadenzaPagamento?: string;
  iban?: string;
  causaleContabile: string;
  contoContabile: string;
  registroIva: string;
  esclusaDaExport: boolean;
  verificata: boolean;
  anomalie: InvoiceAnomaly[];
  changeLog: InvoiceChangeLog[];
  rawXmlOriginal: string;
  importedAt: string;
}

export interface DittaProfile {
  id: string;
  ragioneSociale: string;
  partitaIva: string;
  codiceFiscale: string;
  codiceDestinatario: string;
  regimeIva: 'Mensile' | 'Trimestrale';
  codiceDittaEBridge: string;
}

export interface RegistryContact {
  id: string;
  partitaIva: string;
  codiceFiscale: string;
  denominazioneCanonica: string;
  tipo: 'Fornitore' | 'Cliente' | 'Entrambi';
  contoDefault: string;
  causaleDefault: string;
  comune: string;
  provincia: string;
  note?: string;
}

export interface ExportOptions {
  stripP7M: boolean;
  normalizeDates: boolean;
  applyCanonicalNames: boolean;
  sdiFileNaming: boolean;
  includePrimaNotaCsv: boolean;
  includeAuditLogCsv: boolean;
  onlyVerified: boolean;
}

export interface ContinuityGap {
  fromDate: string;
  toDate: string;
  missingDays: number;
  direction: InvoiceDirection | 'tutte';
}

export interface NumberingGap {
  prefix: string;
  missingNumbers: number[];
  fromInvoice: string;
  toInvoice: string;
}

export type ScreenCompareMode = 'split_single' | 'dual_images' | 'image_and_xml';

export type WorkspaceLayoutMode = 'studio' | 'sidebar_compact' | 'doc_verify';

export type ThemeMode = 'light' | 'dark';

export type ControlMode = 'hybrid_tab' | 'keyboard_tab' | 'mouse_vision';

export type RdpSpeed = 'safe' | 'normal' | 'fast';

export type PttShortcut = 'Ctrl+Space' | 'Alt+V' | 'F9';

export type VoiceName = 'Kore' | 'Aoede' | 'Zephyr' | 'Puck';

export type LivePhase =
  | 'idle'
  | 'connecting'
  | 'watching'
  | 'fixing'
  | 'awaiting_confirm'
  | 'completed';

export interface UserSettingsState {
  theme: ThemeMode;
  layoutMode: WorkspaceLayoutMode;
  requireSaveConfirm: boolean;
  controlMode: ControlMode;
  rdpSpeed: RdpSpeed;
  voiceEnabled: boolean;
  voiceName: VoiceName;
  pttShortcut: PttShortcut;
  blueBorderEnabled: boolean;
  activeDittaId: string;
}

export interface AdeCredentialsPlain {
  authMethod: 'fisconline' | 'entratel';
  codiceUtente: string;
  password: string;
  pin: string;
  codiceFiscaleDelegante: string;
}

export interface NormalizedBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface ScreenDiffField {
  fieldName: string;
  category: 'nome' | 'data_ora' | 'importo_iva' | 'identificativi' | 'numero_tipo' | 'altro';
  status: 'mismatch' | 'warning' | 'missing_in_ebridge' | 'match';
  adeValue: string;
  eBridgeValue: string;
  explanation: string;
  whereToFixInEBridge: string;
  ebridgeBox?: NormalizedBox | null;
  fixedInEBridge?: boolean;
}

export interface ScreenCompareResult {
  summary: string;
  adeSourceDetected: boolean;
  eBridgeScreenDetected: boolean;
  invoiceMeta: {
    numero: string;
    dataDocumento: string;
    controparte: string;
    partitaIva: string;
    totaleDocumento: string;
    tipoDocumento: string;
  };
  syncOrDateWarning: string;
  saveButtonBox?: NormalizedBox | null;
  fields: ScreenDiffField[];
}

export interface ScreenAuditRecord {
  id: string;
  dittaId: string;
  checkedAt: string;
  mode: ScreenCompareMode;
  result: ScreenCompareResult;
  completed: boolean;
  savedInEBridge?: boolean;
  saveModeUsed?: 'confirmed' | 'auto';
  controlModeUsed?: ControlMode;
}

export interface CloudAuditSummary {
  id: string;
  dittaName: string;
  invoiceNumber: string;
  supplierName: string;
  status: 'match' | 'discrepancies_found' | 'unreadable';
  summary: string;
  diffCount: number;
  savedInEBridge: boolean;
  saveModeUsed: 'confirm_first' | 'auto_save';
  controlModeUsed: ControlMode;
  createdAtIso: string;
}
