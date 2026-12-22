type BridgeReply = { ok: boolean; error?: string; [key: string]: unknown };
type SequenceBridge = {
  postBridgeAction: (path: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<BridgeReply>;
  getBridgeJson: (path: string, timeoutMs?: number) => Promise<BridgeReply>;
  sleep: (ms: number) => Promise<void>;
};

function parseNames(raw: string): string[] {
  return raw.split(/\s*(?:[,;\n]+|\s+(?:(?:e\s+)?poi(?:\s+apri)?|e(?:\s+apri)?)\s+)\s*/i)
    .map(name => name.trim().replace(/^["«“']+|["»”'.!?]+$/g, ''))
    .filter(Boolean);
}

export function parseAppOrder(goal: string): string[] {
  const match = goal.trim().match(/^(?:(?:per favore|ora|ok)[, ]+)*(?:apri(?:mi)?|avvia(?:mi)?|lancia(?:mi)?)\s+(.+)$/is);
  if (!match || /\b(cerca|clicca|digita|scrivi|collegati|connettiti|chiudi|salva|scarica|importa|accedi|leggi|controlla|verifica|riproduci|metti|seleziona|correggi|confronta|compila|schermo intero|su youtube|nel desktop remoto|in desktop remoto)\b/i.test(match[1])) return [];
  const names = parseNames(match[1]);
  return names.every(name => /^[\p{L}\p{N} ._()&+'’\-]{1,64}$/u.test(name)) ? names : [];
}

export async function openDesktopApps(
  requested: string | string[], bridge: SequenceBridge,
  stopped: () => boolean = () => false,
  onStep?: (message: string, ok: boolean) => void,
) {
  const names = [...new Set(Array.isArray(requested) ? requested.flatMap(parseNames) : parseNames(requested))];
  const outcomes: Array<{ name: string; ok: boolean; detail: string }> = [];
  if (names.length > 12) return { ok:false, outcomes, detail:'Indica fino a 12 app per volta.' };
  for (const [i, name] of names.entries()) {
    if (stopped()) break;
    onStep?.(`Apertura ${i + 1}/${names.length}: ${name}`, true);
    const response = await bridge.postBridgeAction('/apps/open', { appName: name });
    let outcome = { name, ok: false, detail: response.error || 'Programma non trovato.' };
    if (response.ok && response.verified === true) {
      outcome = { name, ok: true, detail: 'Finestra verificata.' };
    } else if (response.ok) {
      // Check the installed bridge's native window identity, including tabs opened by a URI.
      const windowQuery = typeof response.windowQuery === 'string' ? response.windowQuery : name;
      for (const delay of [100, 200, 400, 650, 950, 1300, 1600]) {
        if (stopped()) break;
        await bridge.sleep(delay);
        if (stopped()) break;
        const observed = await bridge.getBridgeJson('/apps/visible?name=' + encodeURIComponent(windowQuery), 900);
        if (observed.visible === true) {
          outcome = { name, ok: true, detail: 'Finestra verificata.' };
          break;
        }
        outcome.detail = observed.status === 404 ? 'Aggiorna il Ponte Windows per verificare la finestra.' : 'Avvio richiesto, finestra non rilevata.';
        if (observed.status === 404) break;
      }
    }
    outcomes.push(outcome);
    onStep?.(`${name}: ${outcome.detail}`, outcome.ok);
  }
  return {
    ok: names.length > 0 && outcomes.length === names.length && outcomes.every(o => o.ok),
    outcomes,
    detail: names.length ? outcomes.map(o => o.name + ': ' + o.detail).join(' · ') || 'Apertura interrotta.' : 'Indica almeno un nome di app.',
  };
}
