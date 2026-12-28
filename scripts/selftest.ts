#!/usr/bin/env -S npx tsx
/**
 * Lightweight end-to-end self-test for Ponte e-Bridge.
 *
 * There is no test framework in this repo (no vitest/jest). This script exercises the
 * highest-risk, hardest-to-verify-by-eye pieces of the autonomous desktop agent without
 * needing a real Windows machine: CAdES .p7m extraction (TS vs the generated Python port
 * must agree byte-for-byte), anomaly detection (Natura IVA inference), the generated
 * Windows runtime source (DPI awareness, UIA, Ctrl+A guards, no dead code), and that the
 * Express server still boots and answers requests after the provider-abstraction changes.
 *
 * Run with: npm run selftest
 */
import { checkInvoiceWorkflow } from './invoiceWorkflowChecks.ts';
import { checkEbridge } from './ebridgeChecks.ts';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractXmlFromP7M } from '../src/utils/fatturaParser.ts';
import { analyzeInvoiceAnomalies, inferNaturaIva } from '../src/utils/anomalyEngine.ts';
import type { ParsedInvoice, VatSummaryLine } from '../src/types/invoice.ts';
import { buildAppDesktopPy, buildLauncherBootPy } from '../src/utils/desktopRuntimeSource.ts';
import { selectActiveSkillPlugins } from '../src/utils/agentSkills.ts';
import { isIrreversibleLabel, resolveControlTarget, snapToControl } from '../src/services/autonomousDesktopAgent.ts';
import { findFieldByLabel, parseLooseNumber, valuesMatch } from '../src/utils/fieldMap.ts';
import { runAutonomousDesktopLoop } from '../src/services/autonomousDesktopAgent.ts';
import { compareInvoice, fillFields, type FormIo } from '../src/services/formRunner.ts';
import { expectedFromFattura, invoiceNumbersCompare, reconcileInvoice } from '../src/utils/reconcile.ts';
import { uiLearningMemory } from '../src/services/uiLearningMemory.ts';

let failures = 0;
let passed = 0;

function check(label: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  OK  ${label}`);
  } else {
    failures++;
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title: string): void {
  console.log(`\n== ${title} ==`);
}

// ---------------------------------------------------------------------------------------
section('1. Estrazione CAdES .p7m (TS vs porting Python)');
// ---------------------------------------------------------------------------------------

const XML_START = '<?xml version="1.0" encoding="UTF-8"?><p:FatturaElettronica versione="FPR12">';
const XML_MIDDLE =
  '<FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567890</IdCodice></IdFiscaleIVA></DatiAnagrafici></CedentePrestatore></FatturaElettronicaHeader>';
const XML_END = '</p:FatturaElettronica>';
const EXPECTED_CLEAN_XML = (XML_START + XML_MIDDLE + XML_END).trim();

function buildSyntheticP7mBytes(): Uint8Array {
  const junkPrefix = Uint8Array.from([0x30, 0x82, 0x01, 0x02, 0x06, 0x09, 0x2a]);
  const octetMarker82 = Uint8Array.from([0x04, 0x82, 0x12, 0x34]); // "\x04\x82xx" chunk header
  const octetMarker81 = Uint8Array.from([0x04, 0x81, 0x56]); // "\x04\x81x" chunk header
  const strayControlByte = Uint8Array.from([0x02]);
  const trailingJunk = Uint8Array.from([0x30, 0x00]);

  const enc = new TextEncoder();
  return Uint8Array.from([
    ...junkPrefix,
    ...enc.encode(XML_START),
    ...octetMarker82,
    ...enc.encode(XML_MIDDLE),
    ...octetMarker81,
    ...strayControlByte,
    ...enc.encode(XML_END),
    ...trailingJunk,
  ]);
}

const syntheticBytes = buildSyntheticP7mBytes();
const tsResult = extractXmlFromP7M(syntheticBytes);
check('TS extractXmlFromP7M rimuove i marcatori ASN.1 e i byte di controllo', tsResult.xml === EXPECTED_CLEAN_XML, `got: ${tsResult.xml.slice(0, 120)}`);

// Extract the standalone Python function from the generated runtime and run it under
// python3 in isolation (the full app_desktop.py imports ctypes.windll at module scope,
// which does not exist off Windows, so it cannot be imported directly on this machine).
const generatedPy = buildAppDesktopPy('2.11.0');
const funcMatch = generatedPy.match(/def _extract_xml_from_p7m\(raw_bytes: bytes\) -> bytes:[\s\S]*?\n\n\n/);
check('Python _extract_xml_from_p7m trovata nel runtime generato', Boolean(funcMatch));

let pyResultXml = '';
if (funcMatch) {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'pebridge-selftest-'));
  try {
    const driverPath = path.join(tmpDir, 'p7m_driver.py');
    const inputPath = path.join(tmpDir, 'input.bin');
    writeFileSync(
      driverPath,
      `import re\nimport base64\nimport sys\n\n${funcMatch[0]}\nwith open(sys.argv[1], 'rb') as f:\n    data = f.read()\nsys.stdout.buffer.write(_extract_xml_from_p7m(data))\n`
    );
    writeFileSync(inputPath, Buffer.from(syntheticBytes));
    const proc = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [driverPath, inputPath], { encoding: 'utf-8' });
    check('Script driver Python eseguito senza errori', proc.status === 0, proc.stderr?.slice(0, 400));
    pyResultXml = (proc.stdout || '').trim();
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
check('Python _extract_xml_from_p7m produce lo stesso XML pulito atteso', pyResultXml === EXPECTED_CLEAN_XML, `got: ${pyResultXml.slice(0, 120)}`);
check('TS e Python concordano byte-per-byte sullo stesso input', tsResult.xml === pyResultXml);

// ---------------------------------------------------------------------------------------
section('2. Disambiguazione Natura IVA (anomalyEngine)');
// ---------------------------------------------------------------------------------------

function makeInvoiceStub(overrides: Partial<ParsedInvoice>): ParsedInvoice {
  const base: ParsedInvoice = {
    id: 'test-1',
    fileName: 'test.xml',
    direction: 'passiva',
    numero: '1',
    data: '2026-01-01',
    tipoDocumento: 'TD01',
    cedente: { denominazione: 'ACME SRL', partitaIva: '01234567890', codiceFiscale: '' } as any,
    cessionario: { denominazione: 'STUDIO', partitaIva: '09876543210', codiceFiscale: '' } as any,
    linee: [],
    riepilogoIva: [],
    totaleDocumento: 0,
    anomalie: [],
    changeLog: [],
  } as unknown as ParsedInvoice;
  return { ...base, ...overrides };
}

// 2a. Line-level Natura match should be a confident, auto-fixable suggestion.
const invoiceWithLineHint = makeInvoiceStub({
  linee: [{ numeroLinea: 1, descrizione: 'Esportazione merce extra-UE', quantita: 1, unitaMisura: 'NR', natura: 'N3.1', aliquotaIVA: 0 } as any],
  riepilogoIva: [{ aliquotaIVA: 0, imponibile: 1000, imposta: 0 } as VatSummaryLine],
});
const inferredFromLine = inferNaturaIva(invoiceWithLineHint, invoiceWithLineHint.riepilogoIva[0]);
check('inferNaturaIva usa la Natura di una riga analoga (N3.1) invece del default fisso', inferredFromLine.code === 'N3.1' && inferredFromLine.confident === true, JSON.stringify(inferredFromLine));

// 2b. RiferimentoNormativo keyword match.
const invoiceWithNormativo = makeInvoiceStub({
  riepilogoIva: [{ aliquotaIVA: 0, imponibile: 1000, imposta: 0, riferimentoNormativo: 'Operazione di cessione intracomunitaria ai sensi art. 41' } as VatSummaryLine],
});
const inferredFromNormativo = inferNaturaIva(invoiceWithNormativo, invoiceWithNormativo.riepilogoIva[0]);
check('inferNaturaIva riconosce "intracomunitaria" nel riferimento normativo (N3.2)', inferredFromNormativo.code === 'N3.2' && inferredFromNormativo.confident === true, JSON.stringify(inferredFromNormativo));

// 2c. No clue at all: must fall back AND be flagged as not auto-fixable.
const invoiceNoHint = makeInvoiceStub({
  riepilogoIva: [{ aliquotaIVA: 0, imponibile: 1000, imposta: 0 } as VatSummaryLine],
});
const inferredNone = inferNaturaIva(invoiceNoHint, invoiceNoHint.riepilogoIva[0]);
check('inferNaturaIva senza indizi resta un default esplicitamente NON affidabile', inferredNone.code === 'N2.2' && inferredNone.confident === false, JSON.stringify(inferredNone));

const anomaliesNoHint = analyzeInvoiceAnomalies(invoiceNoHint, [], []);
const natAnomaly = anomaliesNoHint.find((a) => a.code === 'MISSING_NATURA_IVA');
check('L\'anomalia MISSING_NATURA_IVA a bassa confidenza non è autoFixable', Boolean(natAnomaly) && natAnomaly?.autoFixable === false);

const anomaliesWithLineHint = analyzeInvoiceAnomalies(invoiceWithLineHint, [], []);
const natAnomaly2 = anomaliesWithLineHint.find((a) => a.code === 'MISSING_NATURA_IVA');
check('L\'anomalia MISSING_NATURA_IVA ad alta confidenza (riga analoga) È autoFixable', Boolean(natAnomaly2) && natAnomaly2?.autoFixable === true);

// ---------------------------------------------------------------------------------------
section('3. Runtime Windows generato (desktopRuntimeSource.ts)');
// ---------------------------------------------------------------------------------------

check('DPI Per-Monitor-V2 impostato (SetProcessDpiAwarenessContext -4)', generatedPy.includes('SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))'));
check('Bordo blu invisibile alle catture (WDA_EXCLUDEFROMCAPTURE)', generatedPy.includes('WDA_EXCLUDEFROMCAPTURE'));
check('Click fisico via Win32 SetCursorPos/SendInput (non pyautogui.moveTo)', generatedPy.includes('SetCursorPos') && generatedPy.includes('SendInput'));
check('Guardia Ctrl+A copre Gestione attività, Esplora File e Impostazioni', /is_list_heavy_app = fg_proc in \("taskmgr\.exe", "explorer\.exe", "systemsettings\.exe"\)/.test(generatedPy));
check('Ispezione UI Automation reale presente (comtypes)', generatedPy.includes('_uia_controls') && generatedPy.includes('comtypes.client'));
check('EnumChildWindows resta il percorso veloce per le app classiche', generatedPy.includes('_win32_child_controls') && generatedPy.includes('EnumChildWindows'));
check('Estrazione .p7m presente nel runtime Python', generatedPy.includes('_extract_xml_from_p7m') && generatedPy.includes('_parse_p7m_fatturapa'));
check('Scrittura Excel COM preserva gli zeri iniziali (NumberFormat testo)', generatedPy.includes("NumberFormat = '@'"));
check('Nessun handler di route duplicato nel router do_POST', (generatedPy.match(/elif route == "\/files\/read":/g) || []).length === 1);
check('Attivazione finestra primo piano Win32 verificata (_force_foreground_window + AttachThreadInput)', generatedPy.includes('def _force_foreground_window') && generatedPy.includes('AttachThreadInput') && generatedPy.includes('verifiedForeground'));

const generatedLauncher = buildLauncherBootPy();
check('launcher_boot.py generato correttamente', generatedLauncher.includes('app_desktop.py') && generatedLauncher.length > 500);

// ---------------------------------------------------------------------------------------
section('4. Composizione prompt agente (agentSkills.ts)');
// ---------------------------------------------------------------------------------------

const skillSelectionExcel = selectActiveSkillPlugins({ goal: 'Confronta la fattura con il foglio Excel aperto', foregroundWindow: { isDesktopExcel: true } });
check('Skill Excel attivata per un obiettivo su Excel Desktop', skillSelectionExcel.activeSkillIds.includes('skill_spreadsheet_master'));

const skillSelectionRdp = selectActiveSkillPlugins({ goal: 'Inserisci i dati in Buffetti e-Bridge via Remote Desktop' });
check('Skill e-Bridge/RDP attivata per un obiettivo su Remote Desktop', skillSelectionRdp.activeSkillIds.includes('skill_buffetti_ebridge_contabilita'));
check(
  'Protocollo universale primo piano + memoria auto-correttiva sempre attivi',
  skillSelectionRdp.promptBlock.includes('PROTOCOLLO UNIVERSALE') &&
    skillSelectionRdp.promptBlock.includes('op:"fix"') &&
    skillSelectionRdp.promptBlock.includes('op:"forget"')
);
check('Il prompt composto non contiene mai un rifiuto pre-scritto', !skillSelectionRdp.promptBlock.toLowerCase().includes('non posso'));

// Substring false positives: "attiva" used to match iva, "scadenza" matched the accounting
// library and "la societa" matched cie -> huge irrelevant prompts that also pushed the
// genuinely needed skill out of the match cap.
const skillSelectionMic = selectActiveSkillPlugins({ goal: 'attiva il microfono e alza il volume' });
check(
  'Nessuna skill fiscale/AdE su una frase senza nulla di fiscale ("attiva")',
  !skillSelectionMic.activeSkillIds.includes('skill_fiscale_fatturapa_italia') &&
    !skillSelectionMic.activeSkillIds.includes('skill_agenzia_entrate_portale')
);

const skillSelectionWebScadenza = selectActiveSkillPlugins({
  goal: 'apri una nuova scheda su Google Chrome e cerca la scadenza',
});
check(
  'Una ricerca web con la parola "scadenza" non carica la libreria contabile e-Bridge',
  !skillSelectionWebScadenza.activeSkillIds.includes('skill_buffetti_ebridge_contabilita') &&
    skillSelectionWebScadenza.activeSkillIds.includes('skill_browser_and_google_suite')
);

// Voice dictation writes "e bridge" with a space and often "bufetti" with one f.
const skillSelectionDictated = selectActiveSkillPlugins({ goal: 'apri e bridge e vai in anagrafica cliente' });
check(
  'Skill e-Bridge attivata anche sul dettato "e bridge" senza trattino',
  skillSelectionDictated.activeSkillIds.includes('skill_buffetti_ebridge_contabilita')
);

// With a cap of 4, "fattur" alone (AdE + e-Bridge + FatturaPA) silently dropped the PEC library.
const skillSelectionPec = selectActiveSkillPlugins({
  goal: 'scarica le fatture dalla PEC e mettile in prima nota su excel',
});
check(
  'La skill PEC sopravvive al cap insieme ad AdE/e-Bridge/Fiscale',
  skillSelectionPec.activeSkillIds.includes('skill_email_PEC_and_comms')
);

// The timeout fallback must be able to resend a much smaller prompt.
const skillSelectionCompact = selectActiveSkillPlugins({
  goal: 'scarica le fatture dalla PEC e mettile in prima nota su excel',
  maxDynamicSkills: 0,
});
check(
  'maxDynamicSkills:0 produce un prompt di ripiego molto più corto',
  skillSelectionCompact.promptBlock.length < skillSelectionPec.promptBlock.length * 0.6 &&
    skillSelectionCompact.activeSkillIds.includes('skill_foreground_first_protocol')
);

check(
  'Il protocollo "primo piano prima di tutto" è sempre attivo',
  skillSelectionExcel.activeSkillIds.includes('skill_foreground_first_protocol') &&
    skillSelectionMic.activeSkillIds.includes('skill_foreground_first_protocol')
);

// Termini che un commercialista detta spesso e che prima non attivavano nessuna libreria.
for (const [phrase, expected] of [
  ['invia il 770 e la CU', 'skill_agenzia_entrate_portale'],
  ['controlla il DURC e la visura camerale', 'skill_agenzia_entrate_portale'],
  ['verifica i contributi INPS', 'skill_agenzia_entrate_portale'],
  ['compila il modello Intrastat', 'skill_agenzia_entrate_portale'],
  ['fai la riconciliazione bancaria', 'skill_buffetti_ebridge_contabilita'],
  ['apri il libro cespiti', 'skill_buffetti_ebridge_contabilita'],
  ['apri il registro acquisti', 'skill_buffetti_ebridge_contabilita'],
] as const) {
  check(
    `Frase dettata "${phrase}" attiva la libreria giusta`,
    selectActiveSkillPlugins({ goal: phrase }).activeSkillIds.includes(expected)
  );
}

check(
  'Una PEC al cliente non trascina dentro la libreria contabile e-Bridge',
  !selectActiveSkillPlugins({ goal: 'apri la PEC e rispondi al cliente' }).activeSkillIds.includes(
    'skill_buffetti_ebridge_contabilita'
  )
);

// ---------------------------------------------------------------------------------------
section('4b. Guardia click non ripetibili (autonomousDesktopAgent.ts)');
// ---------------------------------------------------------------------------------------

// Un re-click automatico su questi tasti registrerebbe/invierebbe/cancellerebbe due volte.
for (const label of [
  'Salva Prima Nota',
  'Registra movimento',
  'Conferma',
  'Invia allo SdI',
  'Invio',
  'OK',
  'Sì',
  'Elimina riga',
  'Storna fattura',
  'Contabilizza lotto',
  'Procedi',
  'Firma digitale',
]) {
  check(`Nessun re-click automatico su "${label}"`, isIrreversibleLabel(label));
}

// Questi invece devono poter essere ritentati: un click a vuoto non fa danni.
for (const label of ['Cerca ditta', 'Pagina successiva', 'Registro IVA', 'Consultazione', 'Scarica XML']) {
  check(`Re-click automatico consentito su "${label}"`, !isIrreversibleLabel(label));
}

// targetId (Set-of-Marks): il click va al centro esatto del controllo UIA.
{
  const ctrls = [
    { id: 'c1', className: 'Button', text: 'Salva', x: 412, y: 805, w: 40, h: 12, enabled: true },
    { id: 'c2', className: 'Button', text: 'Elimina', x: 500, y: 805, w: 40, h: 12, enabled: false },
  ];
  const hit = resolveControlTarget({ type: 'zoom_click', label: '', targetId: 'C1' } as never, ctrls);
  check('targetId trovato -> centro controllo e zoom_click diventa click',
    !hit.error && hit.action.x === 412 && hit.action.y === 805 && hit.action.type === 'click' && hit.action.label === 'Salva');
  const keep = resolveControlTarget({ type: 'click', label: 'x', targetId: 'c9', x: 10, y: 20 } as never, ctrls);
  check('targetId scaduto -> rileggi il controllo prima di cliccare', Boolean(keep.error));
  const miss = resolveControlTarget({ type: 'click', label: 'x', targetId: 'c9' } as never, ctrls);
  check('targetId assente senza x,y -> errore, nessun click alla cieca', Boolean(miss.error));
  const off = resolveControlTarget({ type: 'click', label: 'x', targetId: 'c2' } as never, ctrls);
  check('targetId su controllo disattivato -> errore', Boolean(off.error));
}

// Field map (via veloce): lettura/scrittura campi da Windows senza screenshot.
{
  check('numero italiano 1.250,00', parseLooseNumber('1.250,00') === 1250);
  check('numero inglese 1,250.50', parseLooseNumber('1,250.50') === 1250.5);
  check('numero con euro', parseLooseNumber('€ 22,00') === 22);
  check('migliaia senza decimali 12.500', parseLooseNumber('12.500') === 12500);
  check('testo non è un numero', parseLooseNumber('TD01') === null);
  check('valore formattato dal gestionale = digitato', valuesMatch('1250', '1.250,00'));
  check('date in formati diversi', valuesMatch('1/2/26', '01/02/2026'));
  check('P.IVA con zero iniziale non uguale senza zero', !valuesMatch('01234567890', '1234567890'));
  check('importi diversi non combaciano', !valuesMatch('1250,00', '1205,00'));
  const fields = [
    { id: 'f1', label: 'Imponibile', value: '100,00', x: 1, y: 1, w: 1, h: 1, enabled: true },
    { id: 'f2', label: 'Imposta', value: '22,00', x: 1, y: 2, w: 1, h: 1, enabled: true },
    { id: 'f3', label: 'Data documento', value: '', x: 1, y: 3, w: 1, h: 1, enabled: true },
    { id: 'f4', label: 'Data registrazione', value: '', x: 1, y: 4, w: 1, h: 1, enabled: true },
  ];
  check('etichetta esatta vince sul prefisso', findFieldByLabel(fields, 'imposta').field?.id === 'f2');
  check('etichetta senza accenti/maiuscole', findFieldByLabel(fields, 'IMPONIBILE:').field?.id === 'f1');
  const amb = findFieldByLabel(fields, 'Data');
  check('etichetta ambigua -> errore con candidati, mai a caso', !amb.field && (amb.candidates?.length ?? 0) === 2);
  check('etichetta assente -> errore', Boolean(findFieldByLabel(fields, 'Totale').error));
}

// Memoria v3: correggere e dimenticare, senza che un'ipotesi rovini una posizione confermata.
{
  const fg = { title: 'Prima Nota - e-Bridge', processName: 'ebridge.exe' };
  const hint = (label: string) =>
    uiLearningMemory.getHintsForForeground(fg).hints.find((h) => h.label === label);
  uiLearningMemory.learnElement({ foreground: fg, label: 'Salva Prima Nota', kind: 'button', x: 800, y: 120, source: 'auto_action', verifiedHit: true });
  uiLearningMemory.learnElement({ foreground: fg, label: 'Salva Prima Nota', kind: 'button', x: 800, y: 120, source: 'auto_action', verifiedHit: true });
  uiLearningMemory.learnFromAiInsights(fg, [{ label: 'Salva Prima Nota', x: 200, y: 900 }]);
  check('ipotesi AI non sposta una posizione confermata da 2 click', hint('Salva Prima Nota')?.x === 800);
  uiLearningMemory.learnFromAiInsights(fg, [{ op: 'fix', label: 'Salva Prima Nota', x: 640, y: 118, note: 'spostato' }]);
  const fixed = hint('Salva Prima Nota');
  check('op fix sostituisce la voce sbagliata', fixed?.x === 640 && fixed?.hits === 0 && /da verificare/.test(fixed?.note || ''));
  uiLearningMemory.learnFromAiInsights(fg, [{ op: 'forget', label: 'Salva Prima Nota' }]);
  check('op forget cancella la voce', !hint('Salva Prima Nota'));
  uiLearningMemory.learnFromAiInsights(fg, [{ label: 'Percorso Prima Nota', kind: 'workflow', note: 'Contabilità > Prima nota' }]);
  for (let i = 0; i < 45; i++) {
    uiLearningMemory.learnElement({ foreground: fg, label: `Pulsante ${i} xx`, kind: 'button', x: 10 + i * 20, y: 500, source: 'auto_action', verifiedHit: true });
  }
  const profile = uiLearningMemory.getAllProfiles().find((p) => p.items.some((it) => it.label === 'Percorso Prima Nota'));
  check('45 posizioni non cancellano le regole salvate', Boolean(profile));
  check('suggerimenti nel prompt includono le regole', Boolean(hint('Percorso Prima Nota')));
}

// Velocità: prompt per lato della postazione AdE (Chrome) + e-Bridge (RDP), match click stretto.
{
  const pairGoal = 'Ciclo continuo Agenzia delle Entrate ↔ Buffetti e-Bridge: confronta e correggi le fatture';
  const onRdp = selectActiveSkillPlugins({ goal: pairGoal, details: '', foregroundWindow: { title: 'srv - Connessione Desktop remoto', processName: 'mstsc.exe' } } as never);
  const onChrome = selectActiveSkillPlugins({ goal: pairGoal, details: '', foregroundWindow: { title: 'Fatture e Corrispettivi - Google Chrome', processName: 'chrome.exe' } } as never);
  check('su RDP solo la libreria e-Bridge (niente portale AdE)', onRdp.activeSkillIds.includes('skill_buffetti_ebridge_contabilita') && !onRdp.activeSkillIds.includes('skill_agenzia_entrate_portale'));
  check('su Chrome solo la libreria AdE (niente e-Bridge)', onChrome.activeSkillIds.includes('skill_agenzia_entrate_portale') && !onChrome.activeSkillIds.includes('skill_buffetti_ebridge_contabilita'));
  check('prompt postazione sotto 11k caratteri per lato', onRdp.promptBlock.length < 11000 && onChrome.promptBlock.length < 11000, `${onRdp.promptBlock.length}/${onChrome.promptBlock.length}`);
  const btns = [
    { id: 'a', label: 'Salva', value: '', x: 1, y: 1, w: 1, h: 1, enabled: true },
    { id: 'b', label: 'Annulla salvataggio', value: '', x: 2, y: 2, w: 1, h: 1, enabled: true },
  ];
  check('click stretto: "pulsante Salva" -> Salva', findFieldByLabel(btns, 'pulsante Salva', true).field?.id === 'a');
  check('click stretto: "salvataggio" non tocca "Annulla salvataggio"', !findFieldByLabel(btns, 'salvataggio', true).field);
}

// type_secret: la password arriva solo al Ponte Windows, mai all'AI.
await (async () => {
  const SECRET = 'Pw!Segreta-123';
  const sentToAi: string[] = [];
  const typed: string[] = [];
  let calls = 0;
  const plans = [
    { status: 'continue', thought: '', progressSummary: '', scratchpad: '', finalAuditPassed: false, userMessage: '',
      actions: [{ type: 'type_secret', label: 'Password AdE', secret: 'ade_password', targetId: 'u1' }] },
    { status: 'done', thought: '', progressSummary: 'ok', scratchpad: '', finalAuditPassed: true, userMessage: 'fatto', actions: [] },
  ];
  const logs: string[] = [];
  await runAutonomousDesktopLoop(
    { taskId: 't', goal: 'login AdE', details: '', speedMode: 'fast', controlMode: 'hybrid_tab' as never, requireSaveConfirm: true,
      stepCount: 0, maxSteps: 4, scratchpad: '', recentHistory: [], lastStepFeedback: '', progressSummary: '',
      status: 'running', pauseReason: '', updatedAt: '' },
    {
      shouldStopOrPause: () => 'none',
      getSecret: (n) => (n === 'ade_password' ? SECRET : ''),
      onCheckpointUpdate: (c) => logs.push(JSON.stringify(c)),
      onActionLog: (e) => logs.push(e.label),
    },
    '',
    {
      sleep: async () => {},
      fetchScreenshot: async () => 'data:image/jpeg;base64,AAAA',
      getBridgeJson: async (path: string) =>
        path === '/windows/controls'
          ? { ok: true, controls: [{ id: 'u1', className: 'Edit', text: 'Password', x: 300, y: 400, w: 50, h: 10, enabled: true }] }
          : { ok: true, windows: [], foreground: { title: 'Agenzia Entrate - Chrome', processName: 'chrome.exe', isBrowser: true } },
      postBridgeAction: async (path: string, payload: Record<string, unknown>) => {
        if (path === '/action/type-ade-credential') typed.push(String(payload.text));
        return { ok: true };
      },
      renderGrid: async (d: string) => d,
      renderMicroZoomGrid: async (d: string) => d,
      computeDiff: async () => ({ changed: true, changePercent: 5 }),
      requestAgentStep: async (payload: Record<string, unknown>) => {
        sentToAi.push(JSON.stringify(payload));
        return { ok: true, data: plans[Math.min(calls++, plans.length - 1)] as never };
      },
      requestMicroZoomLocate: async () => null,
      saveCheckpoint: () => {},
      pollIntervalMs: 10,
    } as never
  );
  check('type_secret scrive la password vera nel campo', typed.includes(SECRET));
  check('la password non va mai all AI', sentToAi.length > 0 && sentToAi.every((b) => !b.includes(SECRET)));
  check('l AI sa solo quali credenziali esistono', sentToAi[0].includes('"secretsAvailable":["ade_password"]'));
  check('la password non finisce in log e checkpoint', logs.every((l) => !l.includes(SECRET)));
})();

// Il punto stimato dall'AI si aggancia al campo vero di Windows.
await (async () => {
  const c = (id: string, className: string, text: string, x: number, y: number, w = 60, h = 20) => ({ id, className, text, x, y, w, h, enabled: true });
  const ctrls = [c('u1', 'Edit', 'Email', 700, 590, 150), c('u2', 'Edit', 'Password', 700, 645, 150), c('u3', 'Button', 'Accedi con Email e Password', 700, 680, 150), c('u4', 'Button', 'Elimina', 500, 300), c('u5', 'Document', 'Pagina', 500, 500, 900, 900)];
  const at = (type: string, label: string, x: number, y: number) => snapToControl({ type, label, x, y } as never, ctrls);
  check('scrittura 20 punti fuori: va al centro del campo giusto', at('click_and_type', 'Campo Password', 690, 668).targetId === 'u2');
  check('il nome vince sul campo più vicino', at('click_and_type', 'Email', 700, 640).targetId === 'u1');
  check('scrittura lontana da ogni campo: non indovina', !at('click_and_type', 'Codice fiscale', 200, 200).targetId);
  check('un click innocuo non diventa Elimina', !at('click', 'Icona ingranaggio', 500, 300).targetId);

  const run = async (action: Record<string, unknown>, locate: unknown, missFirst = false) => {
    const sent: Array<{ path: string; x?: unknown }> = [];
    let types = 0;
    let step = 0;
    await runAutonomousDesktopLoop(
      { taskId: 's', goal: 'g', details: '', speedMode: 'fast', controlMode: 'hybrid_tab', requireSaveConfirm: false, stepCount: 0, maxSteps: 2, scratchpad: '', recentHistory: [], lastStepFeedback: '', progressSummary: '', status: 'running', pauseReason: '', updatedAt: '' } as never,
      { shouldStopOrPause: () => 'none', onCheckpointUpdate: () => {}, onActionLog: () => {} },
      '',
      {
        fetchScreenshot: async () => 'frame',
        getBridgeJson: async (p: string) => (p === '/windows/controls' ? { ok: true, controls: [] } : { ok: true, windows: [], foreground: { title: 'SRV', processName: 'mstsc.exe' } }),
        postBridgeAction: async (path: string, p: Record<string, unknown>) => {
          if (path === '/screen/crop') return { ok: true, dataUrl: 'crop', bounds: { xmin: 300, xmax: 540, ymin: 300, ymax: 540 } };
          if (path.startsWith('/action/')) sent.push({ path, x: p.x });
          if (path === '/action/type' && missFirst && types++ === 0) return { ok: false, focusMissed: true, error: 'mancato' };
          return { ok: true };
        },
        requestMicroZoomLocate: async () => locate,
        requestAgentStep: async () => ({ ok: true, data: { status: step++ ? 'done' : 'continue', actions: step === 1 ? [action] : [], thought: '', progressSummary: '', scratchpad: '', finalAuditPassed: true, userMessage: '' } }),
        renderGrid: async (d: string) => d, renderMicroZoomGrid: async (d: string) => d,
        computeDiff: async () => ({ changed: true, changePercent: 3 }), sleep: async () => {}, saveCheckpoint: () => {},
      } as never
    );
    return sent;
  };
  const click = { type: 'click', label: 'Fatture', x: 420, y: 420 };
  check('click in Remote Desktop: usa il punto corretto dallo zoom', (await run(click, { found: true, x: 433, y: 411, confidence: 0.9 }))[0]?.x === 433);
  check('bersaglio assente nello zoom: nessun click', (await run(click, { found: false, x: 0, y: 0, confidence: 0 })).length === 0);
  const write = await run({ type: 'click_and_type', label: 'Numero', x: 420, y: 420, text: '7' }, { found: true, x: 433, y: 411, confidence: 0.9 }, true);
  check('campo mancato: ricontrolla e riprova una volta', write.filter((s) => s.path === '/action/type').length === 2, JSON.stringify(write));
})();

// Confronto fattura AdE <-> e-Bridge: lo fa il codice, e nel dubbio non scrive.
await (async () => {
  const fattura = {
    tipoDocumento: 'TD01', numero: '104/2026', dataISO: '2026-03-15', importoTotaleDocumento: '',
    cedenteDenominazione: 'ROSSI SRL', cedentePartitaIVA: '01234567890', cessionarioDenominazione: 'STUDIO', cessionarioPartitaIVA: '09876543210',
    riepiloghiIVA: [{ aliquotaIVA: '22.00', imponibile: '1000.00', imposta: '220.00' }, { aliquotaIVA: '0.00', natura: 'N4', imponibile: '50.00', imposta: '0.00' }],
  };
  const inv = expectedFromFattura(fattura);
  const mk = (o: Record<string, string>) => Object.entries(o).map(([label, value], i) => ({ id: `v${i + 1}`, label, value, x: 500, y: 100 + i * 30, w: 0, h: 0, enabled: true }));
  const good = {
    'N. documento': '00104/2026', 'Data doc.': '15/03/26', 'P.IVA fornitore': 'IT01234567890', 'Ragione sociale': 'Rossi S.r.l.',
    'Aliquota riga 1': '22%', 'Imponibile riga 1': '1.000,00', 'Imposta riga 1': '220,00',
    'Aliquota riga 2': '0', 'Natura riga 2': 'N4', 'Imponibile riga 2': '50,00', 'Imposta riga 2': '0,00', 'Totale documento': '1.270,00',
  };
  const fixesOf = (o: Record<string, string>) => reconcileInvoice(inv, mk({ ...good, ...o }));
  check('totale mancante nel XML = somma dei riepiloghi', inv.totale === 1270);
  const same = fixesOf({});
  check('fattura uguale: nessuna correzione, nessun dubbio', same.sameInvoice === 'si' && !same.fixes.length && !same.review.length, JSON.stringify(same));
  const f = fixesOf({ 'Data doc.': '15/02/26', 'Imposta riga 1': '202,00' }).fixes;
  check('corregge data e imposta nel formato del campo', f.length === 2 && f[0].value === '15/03/26' && f[1].value === '220,00', JSON.stringify(f.map((x) => x.value)));
  check('numero e data diversi = altra fattura, zero scritture', (() => { const r = fixesOf({ 'N. documento': '103/2026', 'Data doc.': '15/02/2026', 'Totale documento': '9,00' }); return r.sameInvoice === 'no' && !r.fixes.length; })());
  check('stesso numero e fornitore ma altro anno: non tocca', fixesOf({ 'Data doc.': '15/03/2025' }).fixes.length === 0);
  check('P.IVA sbagliata: segnalata, mai riscritta', (() => { const r = fixesOf({ 'P.IVA fornitore': '01234567899' }); return !r.fixes.length && r.review.length > 0; })());
  check('"Data" generica: segnalata, mai riscritta', (() => { const { 'Data doc.': _d, ...rest } = good; const r = reconcileInvoice(inv, mk({ ...rest, Data: '31/03/2026' })); return !r.fixes.length && r.review.some((x) => x.key === 'data'); })());
  check('natura IVA diversa: segnalata', fixesOf({ 'Natura riga 2': 'N1' }).review.some((x) => x.key.startsWith('natura')));
  check('riga IVA in più: segnalata', fixesOf({ 'Aliquota riga 3': '10', 'Imponibile riga 3': '5,00', 'Imposta riga 3': '0,50' }).review.length > 0);
  check('numero 1/10 diverso da 110, 104 parziale di 104/2026', invoiceNumbersCompare('1/10', '110') === 'diverso' && invoiceNumbersCompare('104/2026', '104') === 'parziale');

  const form = mk({ ...good, 'Imposta riga 1': '1,00' });
  const typed: string[] = [];
  let at = -1;
  let front = true;
  const io: FormIo = {
    getBridgeJson: async () => ({ ok: true, fields: form.map((x) => ({ ...x })), texts: [], buttons: [], remote: false }),
    postBridgeAction: async (path, p) => {
      if (path === '/windows/manage') return { ok: true, verifiedForeground: front };
      if (path === '/files/list') return { ok: true, files: [{ name: 'IT1_metaDato.xml', path: 'm', ageSeconds: 1 }, { name: 'a.xml.p7m', path: 'a', ageSeconds: 9000 }] };
      if (path === '/files/read') return { ok: true, fattura, fatture: [fattura] };
      if (path === '/action/click') at = form.findIndex((x) => x.y === p.y);
      if (path === '/action/type') { typed.push(String(p.text)); form[at].value = String(p.text); }
      return { ok: true };
    },
    readVision: async (m) => m,
    sleep: async () => {},
  };
  const base = { target: 'e-Bridge', filePath: 'a.xml.p7m', fix: true, speed: 'fast' };
  front = false;
  const covered = await compareInvoice(io, base);
  check('e-Bridge non in primo piano: non scrive niente', !covered.ok && typed.length === 0);
  front = true;
  check('"ultimo" rifiuta un file vecchio', !(await compareInvoice(io, { ...base, filePath: 'ultimo' })).ok && typed.length === 0);
  check('fix:false non scrive', !(await compareInvoice(io, { ...base, fix: false })).ok && typed.length === 0);
  const done = await compareInvoice(io, base);
  check('corregge un campo solo e riverifica', done.ok && typed.join() === '220,00' && /RIVERIFICATA/.test(done.text), done.text);
  check('fattura di un altra ditta: rifiuta', !(await compareInvoice(io, { ...base, companyVat: '55555555555' })).ok);
  check('numero richiesto diverso dal file: rifiuta', !(await compareInvoice(io, { ...base, numero: '999' })).ok);
  const n = typed.length;
  const amb = await fillFields(io, { target: '', speed: 'fast', items: [{ label: 'Totale documento', value: '1' }, { label: 'Imposta', value: '2' }] });
  check('fill_fields: un campo ambiguo blocca tutto il gruppo', !amb.ok && typed.length === n);

})();

// Il ponte Windows generato, eseguito davvero con Win32 e tastiera finti.
{
  const dir = mkdtempSync(path.join(tmpdir(), 'pebridge-bridge-'));
  try {
    const body = (num: string, imp: string) =>
      `<FatturaElettronicaBody><DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Data>2026-02-01</Data><Numero>${num}</Numero></DatiGeneraliDocumento></DatiGenerali><DatiBeniServizi><DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>${imp}</ImponibileImporto><Imposta>22.00</Imposta></DatiRiepilogo></DatiBeniServizi></FatturaElettronicaBody>`;
    const xml = (bodies: string) =>
      `<?xml version="1.0" encoding="UTF-8"?><p:FatturaElettronica xmlns:p="x"><FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567890</IdCodice></IdFiscaleIVA><Anagrafica><Nome>Anna</Nome><Cognome>Rossi</Cognome></Anagrafica></DatiAnagrafici></CedentePrestatore></FatturaElettronicaHeader>${bodies}</p:FatturaElettronica>`;
    writeFileSync(path.join(dir, 'app_desktop.py'), generatedPy);
    writeFileSync(path.join(dir, 'f.xml'), xml(body('7', '100.00')));
    writeFileSync(path.join(dir, 'lotto.xml'), xml(body('7', '100.00') + body('8', '900.00')));
    writeFileSync(path.join(dir, 'f.xml.p7m'), Buffer.concat([Buffer.from([0x30, 0x82, 1, 2]), Buffer.from(xml(body('7', '100.00'))), Buffer.from([0x30, 0])]));
    const proc = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [path.resolve(import.meta.dirname, 'bridge_check.py'), path.join(dir, 'app_desktop.py'), dir], { encoding: 'utf-8' });
    check('il ponte Windows generato si carica e risponde', proc.status === 0, proc.stderr?.slice(-500));
    const r = JSON.parse(proc.stdout.trim().split('\n').pop() || '{}');
    check('Input e-Bridge: non invia tasti con finestra cambiata né click su finestra coperta', r.inputGuard === true);
    check('Tabellone Excel: copia riletta, note conservate, ripetizione e identità azienda', r.draft?.result?.ok && r.draft.intact && r.draft.repeated && r.draft.rejected && r.draft.cells.I3 === '306' && r.draft.cells.L3 === 'Nota precedente\nDa verificare in AdE: 301' && r.draft.cells.J3 === '46368' && r.draft.cells.K3 === '46377', JSON.stringify(r.draft).slice(-1800));
    check('fattura .p7m letta da /files/read', r.p7m?.ok && r.p7m.fattura.numero === '7' && r.p7m.fattura.cedenteDenominazione === 'Anna Rossi', JSON.stringify(r.p7m)?.slice(0, 200));
    check('file con 2 fatture: importi separati', r.lotto?.ok === false && r.lotto?.fatture?.length === 2 && r.lotto.fatture[1].riepiloghiIVA.length === 1 && r.lotto.fatture[1].riepiloghiIVA[0].imponibile === '900.00');
    check('"e-Bridge" = finestra RDP, non una scheda di Chrome', r.windows?.rdp_not_browser_tab === 'SRV01 - Connessione' && r.windows.local_first === 'Buffetti e-Bridge' && r.windows.other_query === null);
    check('"chiudi e-Bridge" non chiude la sessione remota', r.close_ebridge_keeps_rdp === true);
    check('50 preferiti di Chrome non cacciano i campi della pagina', r.rank?.n === 45 && r.rank.names.length === 3 && r.rank.ids === 45);
    check('in RDP scrive a tasti, non con gli appunti', r.rdp_type?.join(' ') === 'end shift+home backspace unicode:100,00 tab', JSON.stringify(r.rdp_type));
    const selectsAll = (x: { keys: string[] }) => x.keys.includes('ctrl+a');
    const pg = r.page || {};
    check('click fuori dal campo: non seleziona la pagina e non scrive', pg.type_missed?.ok === false && pg.type_missed.missed && pg.type_missed.keys.length === 0, JSON.stringify(pg.type_missed));
    check('click nel campo: svuota e scrive', pg.type_field?.ok && pg.type_field.keys.join(' ') === 'ctrl+a backspace unicode:Rossi', JSON.stringify(pg.type_field));
    check('rilettura senza campo attivo: mai Ctrl+A', pg.read_missed && !selectsAll(pg.read_missed), JSON.stringify(pg.read_missed));
    check('Ctrl+A chiesto dall AI: bloccato sulla pagina, permesso nel campo', pg.keys_missed?.ok === false && !selectsAll(pg.keys_missed) && selectsAll(pg.keys_field) && pg.sequence_missed?.keys.length === 0);
    check('caselle: trovate, e spuntata solo la seconda', r.boxes?.ok && r.boxes.boxes.map((b: { on: boolean }) => b.on).join() === 'false,true', JSON.stringify(r.boxes));
    check('testo a fette: parola sul bordo una volta sola, sotto il limite di Windows', r.text?.words?.length === 1 && r.text.words[0].x === 1100 && r.text.words[0].y === 100 && r.text.tiles.flat().every((n: number) => n <= 2600), JSON.stringify(r.text));
    check('due schermi: usa quello principale', r.primary === 1, String(r.primary));
    const ch = r.changes;
    if (ch) check('lettura dei soli cambiamenti: uguale a quella intera, molto più piccola', ch.same === 0 && ch.equal && ch.n === 20 && ch.part < ch.full / 4, JSON.stringify(ch));
    else console.log('  --  lettura dei soli cambiamenti: saltata, manca Pillow');
    check('la scheda "Ponte FatturaPA" in Chrome non è scambiata per l app', r.self?.studio_tab === false && r.self.pages_tab === false && r.self.app_mode === true && r.self.exe === true, JSON.stringify(r.self));
    const st = r.stop || {};
    const cut = (x: { ok: boolean; chars: number; keys: string[] } | undefined, n: number) => x?.ok === false && x.chars === n && !x.keys.includes('enter') && !x.keys.includes('tab');
    check('stop: taglia la scritta a metà e non preme Invio', cut(st.type, 3) && cut(st.last_char, 10) && cut(st.sequence, 3), JSON.stringify(st));
    check('stop: scarta la coda, non clicca, e il comando dopo funziona', st.queued === 'scartata' && st.click?.join() === 'false,0' && st.after?.ok && st.after.chars === 10 && st.after.keys.at(-1) === 'enter', JSON.stringify(st));
    check('secondo tentativo in RDP: appunti', r.rdp_paste?.join(' ') === 'end shift+home backspace copy:100,00 ctrl+v tab', JSON.stringify(r.rdp_paste));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------
section('Flusso fatture e browser');
await checkInvoiceWorkflow(check, generatedPy);
await checkEbridge(check);

section('5. Compilazione Python (py_compile) senza warning');
// ---------------------------------------------------------------------------------------

{
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'pebridge-pycompile-'));
  try {
    writeFileSync(path.join(tmpDir, 'app_desktop.py'), generatedPy);
    writeFileSync(path.join(tmpDir, 'launcher_boot.py'), generatedLauncher);
    const proc = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-W', 'error', '-m', 'py_compile', 'app_desktop.py', 'launcher_boot.py'], {
      cwd: tmpDir,
      encoding: 'utf-8',
    });
    check('app_desktop.py e launcher_boot.py compilano senza SyntaxWarning/errori', proc.status === 0, proc.stderr?.slice(0, 600));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------
section('6. Avvio reale del server Express (/api/health)');
// ---------------------------------------------------------------------------------------

await new Promise<void>((resolve) => {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const port = 38213 + Math.floor(Math.random() * 500);
  // Start Node with the project's tsx loader directly (not via `npx`, which forks its own child process
  // that SIGTERM/SIGKILL on the npx process itself would not reliably reach, leaving an
  // orphaned server listening on the port behind).
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let settled = false;
  const finish = (ok: boolean, detail?: string) => {
    if (settled) return;
    settled = true;
    check('Il server si avvia e risponde su /api/health', ok, detail);
    child.kill('SIGKILL');
    resolve();
  };

  const timeout = setTimeout(() => finish(false, 'timeout dopo 15s'), 15000);

  child.stdout?.on('data', async (chunk: Buffer) => {
    if (chunk.toString().includes('listening on')) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        const body = (await res.json()) as { ok?: boolean; version?: string };
        clearTimeout(timeout);
        finish(res.ok && body.ok === true, JSON.stringify(body));
      } catch (err) {
        clearTimeout(timeout);
        finish(false, err instanceof Error ? err.message : String(err));
      }
    }
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    if (/Error|ERR_/.test(text) && !settled) {
      clearTimeout(timeout);
      finish(false, text.slice(0, 400));
    }
  });
});

// ---------------------------------------------------------------------------------------
console.log(`\n${passed} ok, ${failures} falliti.`);
process.exit(failures > 0 ? 1 : 0);
