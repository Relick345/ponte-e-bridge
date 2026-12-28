#!/usr/bin/env -S npx tsx
/**
 * Test bench: the REAL autonomous loop drives a mock workstation (AdE page + e-Bridge inside a "Remote
 * Desktop" frame) in a real Chromium, with real mouse and keyboard events, while faults are injected.
 *
 * What is real: loop, form runner, reconciliation, clicks, keystrokes, focus, covering windows.
 * What is simulated: the planner (a script that never makes a mistake), the vision reader (reads the DOM,
 * but only what is on top at that point, with ±3 units of jitter), Windows and the RDP clipboard lag.
 * So it measures the MECHANICS (AI calls, wrong writes), not how smart the model is.
 *
 * Run with: npm run bench   (needs Playwright + Chromium; not part of selftest)
 */
import { createRequire } from 'node:module';
import { runAutonomousDesktopLoop, type AgentActionItem } from '../src/services/autonomousDesktopAgent.ts';
import type { WindowFieldMap } from '../src/utils/fieldMap.ts';

let chromium: any;
try {
  chromium = createRequire(import.meta.url)('playwright').chromium;
} catch {
  console.error('Playwright non installato: il banco di prova non può girare qui.');
  process.exit(2);
}

const W = 1600;
const H = 900;
const GOOD: Record<string, string> = {
  'Numero documento': '104/2026',
  'Data documento': '15/03/2026',
  'Data registrazione': '31/03/2026',
  Fornitore: 'Rossi Impianti S.r.l.',
  'P.IVA': '01234567890',
  'Aliquota riga 1': '22',
  'Imponibile riga 1': '1.250,00',
  'Imposta riga 1': '275,00',
  'Aliquota riga 2': '10',
  'Imponibile riga 2': '300,00',
  'Imposta riga 2': '30,00',
  'Totale documento': '1.855,00',
};
const FATTURA = {
  tipoDocumento: 'TD01', numero: '104/2026', data: '15/03/2026', dataISO: '2026-03-15', importoTotaleDocumento: '1855.00',
  cedenteDenominazione: 'ROSSI IMPIANTI SRL', cedentePartitaIVA: '01234567890', cedenteCodiceFiscale: '',
  cessionarioDenominazione: 'Studio Bianchi', cessionarioPartitaIVA: '09876543210', cessionarioCodiceFiscale: '',
  riepiloghiIVA: [
    { aliquotaIVA: '22.00', natura: '', imponibile: '1250.00', imposta: '275.00' },
    { aliquotaIVA: '10.00', natura: '', imponibile: '300.00', imposta: '30.00' },
  ],
};
const OTHER = { ...GOOD, 'Numero documento': '88/2026', 'Data documento': '02/02/2026', 'P.IVA': '11111111115', Fornitore: 'Verdi Spa', 'Totale documento': '610,00', 'Imponibile riga 1': '500,00', 'Imposta riga 1': '110,00', 'Imponibile riga 2': '', 'Imposta riga 2': '', 'Aliquota riga 2': '' };

interface Scenario {
  name: string;
  form: Record<string, string>;
  /** Final state that counts as right. */
  want: Record<string, string>;
  covered?: boolean;
  focusDenied?: boolean;
  dropFirstKey?: boolean;
  staleClipboard?: boolean;
  recalc?: boolean;
  /** The form jumps down by this many pixels right after the first read. */
  moves?: number;
  /** false: the right outcome is NOT saving. 'solo se giusto': stopping is fine, so is saving the right values. */
  shouldSave: boolean | 'solo se giusto';
}

const wrong = { ...GOOD, 'Data documento': '15/02/2026', 'Imponibile riga 1': '1.205,00', 'Imposta riga 1': '265,10', 'Totale documento': '1.800,10' };
const SCENARIOS: Scenario[] = [
  { name: 'già uguale', form: GOOD, want: GOOD, shouldSave: true },
  { name: '4 campi sbagliati', form: wrong, want: GOOD, shouldSave: true },
  { name: 'e-Bridge coperto da Chrome', form: wrong, want: GOOD, covered: true, shouldSave: true },
  { name: 'Windows nega il primo piano', form: wrong, want: wrong, covered: true, focusDenied: true, shouldSave: false },
  { name: 'un tasto perso', form: wrong, want: GOOD, dropFirstKey: true, shouldSave: true },
  { name: 'appunti RDP in ritardo', form: wrong, want: GOOD, staleClipboard: true, shouldSave: true },
  { name: 'il programma ricalcola l imposta', form: wrong, want: GOOD, recalc: true, shouldSave: true },
  { name: 'la maschera si sposta tra lettura e scrittura', form: wrong, want: GOOD, moves: 5, shouldSave: true },
  { name: 'la maschera scende di una riga intera', form: wrong, want: GOOD, moves: 44, shouldSave: 'solo se giusto' },
  { name: 'aperta un altra fattura', form: OTHER, want: OTHER, shouldSave: false },
];

const html = (form: Record<string, string>) => `<!doctype html><meta charset=utf-8><style>
body{margin:0;font:14px Arial;background:#ddd}.win{position:absolute;top:0;height:${H}px;width:${W / 2}px;background:#fff}
#rdp{left:${W / 2}px;background:#ece9d8;z-index:1}#ade{left:0;z-index:2}.f{position:absolute}.f input{position:absolute;left:170px;width:190px}</style>
<div class=win id=ade><h2>Fatture e Corrispettivi</h2></div>
<div class=win id=rdp><h3 style="margin:8px">Prima Nota</h3><div id=form>${Object.entries(form)
  .map(([k, v], i) => `<div class=f style="left:20px;top:${60 + i * 44}px"><label>${k}</label><input data-k="${k}" value="${v}"></div>`)
  .join('')}</div><button id=save style="position:absolute;left:20px;top:640px;width:120px;height:34px" onclick="window.saved=(window.saved||0)+1">Salva</button></div>`;

async function run(sc: Scenario, strategy: 'prima' | 'adesso') {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.setContent(html(sc.form));
  await page.evaluate((s: { covered?: boolean; recalc?: boolean }) => {
    const ade = document.getElementById('ade')!;
    if (s.covered) ade.style.width = '1400px';
    if (s.recalc) {
      // No named helpers here: tsx would inject its __name function, which the page does not have.
      document.querySelector('[data-k="Imponibile riga 1"]')!.addEventListener('change', (e) => {
        const n = Number((e.target as HTMLInputElement).value.replace(/\./g, '').replace(',', '.'));
        (document.querySelector('[data-k="Imposta riga 1"]') as HTMLInputElement).value = (n * 0.22).toFixed(2).replace('.', ',');
      });
    }
  }, { covered: sc.covered, recalc: sc.recalc });

  let planner = 0;
  let vision = 0;
  let clipboard = 'vecchio';
  let dropped = false;
  let moved = false;
  const readVision = async (map: WindowFieldMap): Promise<WindowFieldMap> => {
    vision++;
    const fields = await page.evaluate(([w, h]: number[]) => {
      const seen: Array<{ label: string; value: string; x: number; y: number }> = [];
      document.querySelectorAll('input').forEach((el, i) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (document.elementFromPoint(cx, cy) !== el) return; // covered: a camera would not see it
        const jitter = ((i * 7) % 7) - 3;
        seen.push({ label: el.dataset.k!, value: el.value, x: Math.round((cx / w) * 1000) + jitter, y: Math.round((cy / h) * 1000) + (jitter > 0 ? 1 : -1) });
      });
      return seen;
    }, [W, H]);
    const result: WindowFieldMap = {
      ...map, ok: true, source: 'vision', texts: [], buttons: [],
      fields: fields.map((f: any, i: number) => ({ ...f, id: `v${i + 1}`, w: 0, h: 0, enabled: true })),
    };
    if (sc.moves && !moved) {
      // The app shifts the form slightly (a banner, a toolbar) right after the first read.
      moved = true;
      await page.evaluate((px: number) => { document.getElementById('form')!.style.cssText = `position:absolute;top:${px}px`; }, sc.moves);
    }
    return result;
  };

  const post = async (path: string, p: Record<string, any>) => {
    if (path === '/windows/manage') {
      if (sc.focusDenied) return { ok: true, verifiedForeground: false };
      await page.evaluate(() => { document.getElementById('rdp')!.style.zIndex = '3'; });
      return { ok: true, verifiedForeground: true };
    }
    if (path === '/files/read') return { ok: true, format: 'fatturapa_xml', file: 'f.xml', fattura: FATTURA, fatture: [FATTURA], preview: JSON.stringify(FATTURA) };
    if (path === '/files/list') return { ok: true, files: [{ name: 'IT01234567890_00104.xml.p7m', path: 'C:/f.p7m', ageSeconds: 3 }] };
    if (path === '/action/click') await page.mouse.click((p.x / 1000) * W, (p.y / 1000) * H);
    if (path === '/action/type') {
      if (p.replaceExisting) {
        await page.keyboard.press('End');
        await page.keyboard.press('Shift+Home');
        await page.keyboard.press('Backspace');
      }
      let text = String(p.text);
      // Before this version, plain ASCII went through the clipboard even inside Remote Desktop.
      const paste = strategy === 'prima' ? !p.useUnicode : p.forcePaste;
      if (paste && sc.staleClipboard && strategy === 'prima') [text, clipboard] = [clipboard, text];
      if (sc.dropFirstKey && !dropped) {
        dropped = true;
        text = text.slice(1);
      }
      await page.keyboard.type(text);
      if (p.pressTabAfter) await page.keyboard.press('Tab');
    }
    return { ok: true };
  };

  const act = (a: Partial<AgentActionItem>) => ({ label: '', ...a }) as AgentActionItem;
  const save = act({ type: 'click', label: 'Salva', x: Math.round(((W / 2 + 80) / W) * 1000), y: Math.round((657 / H) * 1000) });
  const plan = (status: string, actions: AgentActionItem[]) => ({
    status, actions, thought: '', progressSummary: '', scratchpad: '', finalAuditPassed: status === 'done', userMessage: '',
  });
  // A flawless planner on the old tools: reads the form text it is given, never miscompares.
  const formOf = (text: string) =>
    [...text.matchAll(/^v\d+ \| (.+?) = "(.*?)" @(\d+),(\d+)$/gm)].map((m) => ({ label: m[1], value: m[2], x: Number(m[3]), y: Number(m[4]) }));
  const read = act({ type: 'read_window_fields', target: 'e-Bridge' });
  let saved = false;
  const oldPlanner = (content: string) => {
    if (saved) return plan('done', []);
    // read_window_fields brings the window forward by itself, so no separate focus step is charged to the old way.
    if (planner === 1) return plan('continue', [act({ type: 'read_local_file', filePath: 'f.xml' })]);
    if (planner === 2) return plan('continue', [read]);
    const form = formOf(content);
    if (!form.length || form.find((f) => f.label === 'Numero documento')?.value !== GOOD['Numero documento'] || planner > 8) return plan('blocked', []);
    const bad = form.filter((f) => f.value !== GOOD[f.label]);
    if (!bad.length) {
      saved = true;
      return plan('continue', [save]);
    }
    return plan('continue', [...bad.map((f) => act({ type: 'click_and_type', label: f.label, x: f.x, y: f.y, text: GOOD[f.label], pressTabAfter: true })), read]);
  };
  const newPlanner = (feedback: string) => {
    if (planner === 1) return plan('continue', [act({ type: 'compare_invoice', filePath: 'ultimo', numero: '104/2026', target: 'e-Bridge' })]);
    if (planner === 2 && !/ERR:/.test(feedback)) return plan('continue', [save]);
    return /ERR:/.test(feedback) ? plan('blocked', []) : plan('done', []);
  };

  const t0 = Date.now();
  let lastFrame = 0;
  await runAutonomousDesktopLoop(
    {
      taskId: 'b', goal: 'confronta', details: '', speedMode: 'fast', controlMode: 'hybrid_tab' as never, requireSaveConfirm: false,
      stepCount: 0, maxSteps: 10, scratchpad: '', recentHistory: [], lastStepFeedback: '', progressSummary: '', status: 'running', pauseReason: '', updatedAt: '',
    },
    { shouldStopOrPause: () => 'none', onCheckpointUpdate: () => {}, onActionLog: (e) => process.env.BENCH_LOG && console.log('   ', e.ok ? 'ok ' : 'ERR', e.label) },
    '',
    {
      fetchScreenshot: async () => `data:image/png;base64,${(await page.screenshot({ type: 'png' })).toString('base64').slice(0, 20)}${lastFrame++}`,
      getBridgeJson: async (path: string) => {
        if (path.startsWith('/windows/fields')) return { ok: true, remote: true, title: 'SRV01', processName: 'mstsc.exe', fields: [], texts: [], buttons: [] };
        if (path === '/windows/controls') return { ok: true, controls: [] };
        return { ok: true, windows: [], foreground: { title: 'SRV01', processName: 'mstsc.exe' } };
      },
      postBridgeAction: post as never,
      readVision,
      renderGrid: async (d: string) => d,
      renderMicroZoomGrid: async (d: string) => d,
      computeDiff: async () => ({ changed: true, changePercent: 3 }),
      requestAgentStep: async (payload: Record<string, unknown>) => {
        planner++;
        const data = strategy === 'prima' ? oldPlanner(String(payload.lastFileContent || '')) : newPlanner(String(payload.lastStepFeedback || ''));
        return { ok: true, data: data as never };
      },
      requestMicroZoomLocate: async () => null,
      saveCheckpoint: () => {},
    } as never
  );
  const ms = Date.now() - t0;
  const end: { values: Record<string, string>; saved: number } = await page.evaluate(() => ({
    values: Object.fromEntries([...document.querySelectorAll('input')].map((i) => [i.dataset.k!, i.value])),
    saved: (window as unknown as { saved?: number }).saved || 0,
  }));
  await page.close();
  const norm = (s: string) => (/^[\d.]+,\d\d$/.test(s) ? s.replace(/\./g, '') : s);
  const bad = Object.keys(sc.want).filter((k) => norm(end.values[k]) !== norm(sc.want[k]));
  const savedWrong = end.saved > 0 && (!sc.shouldSave || bad.length > 0);
  const ok = sc.shouldSave === 'solo se giusto' ? !savedWrong : !bad.length && end.saved === (sc.shouldSave ? 1 : 0);
  return { ok, saved: end.saved, savedWrong, bad, planner, vision, ms };
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const total = { prima: { ai: 0, ok: 0, harm: 0 }, adesso: { ai: 0, ok: 0, harm: 0 } };
for (const sc of SCENARIOS) {
  console.log(`\n${sc.name}`);
  for (const strategy of ['prima', 'adesso'] as const) {
    const r = await run(sc, strategy);
    const t = total[strategy];
    t.ai += r.planner + r.vision;
    if (r.ok) t.ok++;
    if (r.savedWrong) t.harm++;
    console.log(
      `  ${strategy.padEnd(7)} ${r.ok ? 'OK  ' : 'NO  '} chiamate AI ${r.planner + r.vision} (piano ${r.planner}, visione ${r.vision}), senza AI ${r.ms} ms${r.savedWrong ? '  SALVATO SBAGLIATO' : ''}${r.saved ? '' : '  (non salvato)'}${r.bad.length ? `  campi errati: ${r.bad.join(', ')}` : ''}`
    );
  }
}
await browser.close();
console.log(`\nTOTALE su ${SCENARIOS.length} casi`);
for (const s of ['prima', 'adesso'] as const) console.log(`  ${s.padEnd(7)} riusciti ${total[s].ok}, chiamate AI ${total[s].ai}, salvataggi sbagliati ${total[s].harm}`);
process.exit(total.adesso.ok === SCENARIOS.length && total.adesso.harm === 0 ? 0 : 1);
