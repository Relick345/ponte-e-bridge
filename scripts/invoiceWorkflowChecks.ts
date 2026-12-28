import { openDesktopApps, parseAppOrder } from '../src/services/desktopAppSequence';
import { recoverRdpSession } from '../src/services/rdpRecovery';
import { spawnSync } from 'node:child_process';
import type { AgentQueueItem } from '../src/utils/agentSkills';
import type { WindowField } from '../src/utils/fieldMap';
import { compareXmlInvoice, invoiceQueuePage, isInvoiceBatchOrder, mergeInvoiceQueue } from '../src/utils/invoiceWorkflow';
import { browserRecipe } from '../src/utils/browserRecipes';
import {
  runAutonomousDesktopLoop, type AutonomousTaskCheckpoint, type AgentStepApiResponse,
} from '../src/services/autonomousDesktopAgent';

export async function checkInvoiceWorkflow(check: (label: string, ok: boolean, detail?: string) => void, runtime: string) {
  const requested = parseAppOrder('Apri Discord, ChatGPT e poi Bionic');
  check('Il comando dello screenshot diventa tre aperture ordinate', requested.join('|') === 'Discord|ChatGPT|Bionic');
  check('Apertura seguita da una ricerca è un obiettivo composto', parseAppOrder('Apri Google e cerca il primo video su YouTube').length === 0);
  check('Il nome con trattino e quello con e interna restano interi', parseAppOrder('Apri e-Bridge e Agenzia delle Entrate').join('|') === 'e-Bridge|Agenzia delle Entrate');
  const appCalls: string[] = [];
  let discordReads = 0;
  const opened = await openDesktopApps(requested, {
    sleep: async () => {},
    postBridgeAction: async (route, body) => {
      appCalls.push(route + ':' + body.appName);
      return body.appName === 'ChatGPT' ? { ok:false, error:'non installato' } : { ok:true };
    },
    getBridgeJson: async route => {
      appCalls.push(route);
      return { ok:true, visible:route.endsWith('Bionic') || ++discordReads === 2 };
    },
  });
  check('Verifica la prima finestra prima di inviare la seconda apertura',
    appCalls.slice(0, 4).join('|') === '/apps/open:Discord|/apps/visible?name=Discord|/apps/visible?name=Discord|/apps/open:ChatGPT');
  check('Un’app mancante non impedisce la terza e non viene dichiarata aperta',
    !opened.ok && opened.outcomes.map(o => o.ok).join('|') === 'true|false|true' &&
    appCalls.every(call => !call.startsWith('/action/')));
  let rdpReads = 0;
  let retryClicks = 0;
  const rdp = {
    sleep: async () => {},
    getBridgeJson: async () => [{ ok:true, state:'disconnected', canRetry:true },
      { ok:true, state:'waiting' }, { ok:true, state:'idle' }][rdpReads++],
    postBridgeAction: async () => { retryClicks++; return { ok:true, retried:true }; },
  };
  check('RDP prova una sola riconnessione e richiede una nuova lettura', await recoverRdpSession(rdp, () => false, () => {}) === 'reobserve' && retryClicks === 1);
  check('RDP cede il controllo davanti a credenziali o certificato',
    await recoverRdpSession({ ...rdp, getBridgeJson:async () => ({ ok:true, state:'manual' }) }, () => false, () => {}) === 'blocked' && retryClicks === 1);
  check('Ferma cancella il tentativo prima di un clic RDP',
    await recoverRdpSession(rdp, () => true, () => {}) === 'interrupted' && retryClicks === 1);
  check('Il comando vocale avvia il ciclo fatture', isInvoiceBatchOrder('Inizia a fare le fatture!'));
  check('La lettura di una fattura non avvia il lotto', !isInvoiceBatchOrder('Leggi la fattura 21'));
  check('Una richiesta negativa non avvia il lotto', !isInvoiceBatchOrder('Non fare le fatture'));
  const historical: AgentQueueItem[] = Array.from({ length: 60 }, (_, i) => ({ id: 's' + i, name: 'Fattura ' + i, status: 'done' }));
  const active: AgentQueueItem = { id: 'a', name: 'Fattura A', status: 'active' };
  const pending: AgentQueueItem = { id: 'b', name: 'Fattura B', status: 'pending' };
  const receipt: AgentQueueItem = { ...active, status: 'done', note: 'Riaperta A nel registro acquisti' };
  const ledger = mergeInvoiceQueue([...historical, active, pending], [receipt]);
  check('Lotto oltre 40 voci: aggiornamento parziale conserva storia e fatture omesse', ledger.length === 62 && invoiceQueuePage(ledger)[0].id === 'b');
  check('Una nuova fattura dichiarata già conclusa resta in coda', mergeInvoiceQueue([], [receipt])[0].status === 'pending');
  check('Una voce già verificata non viene riaperta dal pianificatore', mergeInvoiceQueue(ledger, [active]).find(q => q.id === 'a')?.status === 'done');

  const source = { numero: '0003', data: '03/01/2026', cedentePartitaIVA: '01234567890', cessionarioPartitaIVA: '12345678901',
    tipoDocumento: 'TD01', importoTotaleDocumento: '1250.10', riepiloghiIVA: [{ aliquotaIVA: '22.00', natura: '', imponibile: '100.00', imposta: '22.00' }] };
  const fields: WindowField[] = [['Numero documento', '0003'], ['Data fattura', '2026-01-03'], ['Partita IVA cedente', '01234567890'],
    ['Totale documento', '1.250,10 €'], ['Imposta', '22,01'], ['Tipo documento', 'TD01']].map(([label, value], i) =>
      ({ label, value, id: String(i), x: 200, y: 120 + 20 * i, w: 60, h: 12, enabled: true }));
  const report = compareXmlInvoice(source, fields);
  check('Virgola italiana, centesimo errato e campo mancante sono distinti', report.includes('OK Totale documento') && report.includes('DIFF Imposta') && report.includes('DA VERIFICARE Imponibile'));
  check('Numero con zeri diverso: nessuna proposta sugli importi', compareXmlInvoice({ ...source, numero: '3' }, fields).startsWith('IDENTITÀ DA VERIFICARE'));
  check('Etichette duplicate restano da verificare', compareXmlInvoice(source, [...fields, fields[3]]).includes('DA VERIFICARE Totale documento'));

  const search = browserRecipe({ type:'browser_search', label:'Cerca', target:'youtube', text:'IVA & città' }, { isBrowser:true }, []);
  check('Ricerca YouTube codificata in una sequenza nativa', search.action?.steps?.[1].text === 'https://www.youtube.com/results?search_query=IVA%20%26%20citt%C3%A0');
  const button = { id: 'u2', className: 'Button', text: 'Schermo intero (f)', x: 956, y: 820, w: 20, h: 20, enabled: true };
  const player = { isBrowser: true, title: 'Video di prova - YouTube' };
  const fullscreen = { type: 'youtube_fullscreen', label: 'Schermo intero' } as const;
  check('Il player usa il controllo accessibile', browserRecipe(fullscreen, player, [button]).action?.targetId === 'u2');
  check('Il video già a schermo intero non viene ridotto', browserRecipe(fullscreen, player, [{ ...button, text: 'Exit full screen (f)' }]).ok === true);

  const checkpoint: AutonomousTaskCheckpoint = { taskId:'batch', goal:'Ciclo fatture', details:'', speedMode:'normal', controlMode:'hybrid_tab',
    requireSaveConfirm:false, continuousLoop:true, stepCount:399, maxSteps:400, scratchpad:'', recentHistory:[], lastStepFeedback:'',
    progressSummary:'', status:'running', pauseReason:'', updatedAt:'', queueState:[...historical, active, pending] };
  const basePlan: AgentStepApiResponse = { status:'continue', actions:[], thought:'', progressSummary:'', scratchpad:'', userMessage:'', finalAuditPassed:false };
  const saving = { ...basePlan, actions:[{ type:'click' as const, label:'Salva', x:800, y:60, writesInvoice:true }] };
  async function simulate(cp: AutonomousTaskCheckpoint, steps: Partial<AgentStepApiResponse>[]) {
    let calls = 0;
    const clicks: string[] = [];
    let markerAtClick = false;
    let last = cp;
    const result = await runAutonomousDesktopLoop(cp, { shouldStopOrPause:() => 'none', onCheckpointUpdate:c => { last = c; }, onActionLog:() => {} }, '', {
      fetchScreenshot:async () => 'frame', getBridgeJson:async () => ({ ok:true, foreground:{ title:'e-Bridge', processName:'ebridge.exe' }, windows:[] }),
      postBridgeAction:async path => { if (path === '/action/click') { clicks.push(path); markerAtClick = Boolean(last.pendingInvoiceWrite); } return { ok:true }; },
      requestAgentStep:async () => {
        if (calls >= steps.length) throw Error('Richiesta inattesa al pianificatore');
        return { ok:true, data:{ ...basePlan, ...steps[calls++] } };
      },
      sleep:async () => {}, renderGrid:async v => v, computeDiff:async () => ({ changed:false, changePercent:0 }), saveCheckpoint:() => {},
    });
    return { result, calls, clicks, markerAtClick };
  }
  const done = { status:'done', finalAuditPassed:true, sourceEndEvidence:'Ultima pagina, due risultati' } as const;
  const batch = await simulate(checkpoint, [saving, saving, { ...done, queueState:[receipt] },
    { queueState:[{ ...pending, status:'active' }] }, { ...done, queueState:[{ ...pending, status:'done', note:'Riletta B, valori concordi' }] }]);
  check('Un salvataggio senza esito non è spedito due volte', batch.clicks.length === 1 && batch.markerAtClick);
  check('Oltre 400 step: completamento solo dopo entrambe le fatture', batch.result.status === 'completed' && batch.result.checkpoint.stepCount === 404 && batch.result.checkpoint.queueState?.length === 62);
  const resumed = await simulate({ ...checkpoint, pendingInvoiceWrite:{ id:'a', label:'Salva' } }, [saving, { status:'needs_user_confirmation' }]);
  check('Ripresa con esito incerto: nessun secondo invio', !resumed.clicks.length && resumed.result.status === 'awaiting_confirm');
  const failed = await simulate({ ...checkpoint, queueState:[active] }, [{ ...done, queueState:[{ ...active, status:'failed', note:'IVA illeggibile' }] }]);
  check('Gli scarti restano visibili a fine lotto', failed.result.status === 'blocked' && failed.result.summary.includes('Fattura A'));
  const empty = await simulate({ ...checkpoint, queueState:[] }, [{ status:'done' }, { ...done, sourceEndEvidence:'' }, { ...done, sourceEndEvidence:'Nessun risultato per periodo e ditta selezionati' }]);
  check('Elenco vuoto: serve riscontro finale', empty.calls === 3 && empty.result.status === 'completed');

  const driver = `import ast, sys, os, re, json, base64, tempfile, pathlib, xml.etree.ElementTree as ET
tree = ast.parse(sys.stdin.read())
methods = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == 'DesktopBridgeApi')
methods.body = [n for n in methods.body if getattr(n, 'name', '') in ('read_local_file','_parse_xml_fatturapa','_parse_xml_fatturapa_text','_parse_p7m_fatturapa')]
helper = next(n for n in tree.body if getattr(n, 'name', '') == '_extract_xml_from_p7m')
exec(compile(ast.Module(body=[helper, methods], type_ignores=[]), '<runtime>', 'exec'))
def body(num, vat):
    return '<FatturaElettronicaBody><DatiGeneraliDocumento><Numero>'+num+'</Numero></DatiGeneraliDocumento><DatiRiepilogo><Imposta>'+vat+'</Imposta></DatiRiepilogo></FatturaElettronicaBody>'
with tempfile.TemporaryDirectory() as folder:
    data = ('<FatturaElettronica>'+body('01','11.00')+body('02','22.00')+'</FatturaElettronica>').encode()
    for ext in ('.xml','.xml.p7m'):
        path = pathlib.Path(folder)/('lotto'+ext)
        path.write_bytes(data if ext == '.xml' else b'BIN'+data+b'END')
        read = DesktopBridgeApi().read_local_file
        assert not read(str(path))['ok']
        assert not read(str(path), body_number=3)['ok']
        invoice = read(str(path), body_number=2)['fattura']
        assert invoice['numero'] == '02' and [r['imposta'] for r in invoice['riepiloghiIVA']] == ['22.00']
`;
  const native = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', driver], { input:runtime, encoding:'utf-8' });
  check('Comando Windows files/read per XML e .p7m multicorpo: righe IVA separate', native.status === 0, native.stderr);
}
