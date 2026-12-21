import type { ForegroundControlBox } from './agentSkills';
import type { AgentActionItem } from '../services/autonomousDesktopAgent';

/** Translate a browser operation into one native input sequence for the currently visible page. */
export function browserRecipe(
  action: AgentActionItem,
  window: { isBrowser?: boolean; title?: string } | undefined,
  controls: ForegroundControlBox[],
): { action?: AgentActionItem; detail?: string; ok?: boolean } {
  if (!window?.isBrowser) return { ok: false, detail: 'Porta il browser in primo piano e ripeti.' };
  if (action.type === 'browser_search') {
    const query = action.text?.trim();
    if (!query || !['google', 'youtube'].includes(action.target || '')) return { ok: false, detail: 'Indica motore e ricerca.' };
    const prefix = action.target === 'youtube' ? 'https://www.youtube.com/results?search_query=' : 'https://www.google.com/search?q=';
    return { action: { type: 'key_sequence', label: action.label, steps: [
      { keys: ['ctrl', 'l'] }, { text: prefix + encodeURIComponent(query) }, { keys: ['enter'] },
    ] } };
  }
  if (!/youtube/i.test(window.title || '')) return { ok: false, detail: 'Apri il video richiesto prima di attivare lo schermo intero.' };
  const enabled = controls.filter(c => c.enabled && /button/i.test(c.className));
  const exit = /^(?:esci (?:dalla modalità |da |dallo )?schermo intero|exit full ?screen)\s*(?:\(f\))?$/i;
  if (enabled.some(c => exit.test(c.text))) return { ok: true, detail: 'Il player mostra già il comando per uscire dallo schermo intero.' };
  const targets = enabled.filter(c => /^(?:schermo intero|full ?screen)\s*(?:\(f\))?$/i.test(c.text));
  if (targets.length !== 1) return { ok: false, detail: 'Controllo del player non identificato: individua il pulsante nello screenshot.' };
  return { action: { type: 'click', label: targets[0].text, targetId: targets[0].id, x: targets[0].x, y: targets[0].y } };
}
