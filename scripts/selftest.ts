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
import { checkBridgeOrigins } from './bridgeOriginChecks.ts';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractXmlFromP7M } from '../src/utils/fatturaParser.ts';
import { analyzeInvoiceAnomalies, inferNaturaIva } from '../src/utils/anomalyEngine.ts';
import type { ParsedInvoice, VatSummaryLine } from '../src/types/invoice.ts';
import { buildAppDesktopPy, buildLauncherBootPy } from '../src/utils/desktopRuntimeSource.ts';
import { selectActiveSkillPlugins } from '../src/utils/agentSkills.ts';
import { isIrreversibleLabel, resolveControlTarget } from '../src/services/autonomousDesktopAgent.ts';
import { findFieldByLabel, parseLooseNumber, valuesMatch } from '../src/utils/fieldMap.ts';
import { runAutonomousDesktopLoop } from '../src/services/autonomousDesktopAgent.ts';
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
    const proc = spawnSync('python3', [driverPath, inputPath], { encoding: 'utf-8' });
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

// ---------------------------------------------------------------------------------------
section('Flusso fatture e browser');
await checkInvoiceWorkflow(check, generatedPy);

section('Origini accettate dal bridge locale');
checkBridgeOrigins(check, generatedPy);

section('5. Compilazione Python (py_compile) senza warning');
// ---------------------------------------------------------------------------------------

{
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'pebridge-pycompile-'));
  try {
    writeFileSync(path.join(tmpDir, 'app_desktop.py'), generatedPy);
    writeFileSync(path.join(tmpDir, 'launcher_boot.py'), generatedLauncher);
    const proc = spawnSync('python3', ['-W', 'error', '-m', 'py_compile', 'app_desktop.py', 'launcher_boot.py'], {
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
  // Spawn the local tsx binary directly (not via `npx`, which forks its own child process
  // that SIGTERM/SIGKILL on the npx process itself would not reliably reach, leaving an
  // orphaned server listening on the port behind).
  const child = spawn(path.join(repoRoot, 'node_modules', '.bin', 'tsx'), ['server.ts'], {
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
