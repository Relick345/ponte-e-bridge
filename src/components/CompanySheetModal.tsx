import React, { useEffect, useRef, useState } from 'react';
import { readCompanies, tabelloneSummary } from '../services/ebridgeRunner';
import { postBridgeAction } from '../services/desktopBridgeClient';
import { ExternalLink, X } from 'lucide-react';
import { buildSheetScript, readCompanySheet, savedSheetLink, saveSheetLink, sheetLink, writeCompanySheet, type CompanySheet } from '../services/companySheet';

const BUTTON = 'rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50';

export const CompanySheetModal: React.FC<{ onClose: () => void; onPrepare: (code: string) => void; running: boolean }> = ({ onClose, onPrepare, running }) => {
  const [link, setLink] = useState(savedSheetLink);
  const [pasted, setPasted] = useState('');
  const [sheet, setSheet] = useState<CompanySheet | null>(null);
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  const pending = useRef<{ key: string; id: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const connect = async (next: string) => {
    if (!next) return setMessage('Il link giusto inizia con https://script.google.com e finisce con /exec.');
    setBusy(true);
    setMessage('Leggo il foglio…');
    try {
      const read = await readCompanySheet(next);
      saveSheetLink(next);
      setLink(next);
      setSheet(read);
      const own = read.companies.filter((c) => c.conto || c.contoCassa).length;
      setMessage(`Collegato: ${read.companies.length} aziende, ${own} con un conto proprio.`);
    } catch (e) {
      setSheet(null);
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (link) void connect(link); }, []);

  const lookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage('Lettura del tabellone…');
    try {
      const rows = link ? (await readCompanySheet(link)).companies : await readCompanies({ postBridgeAction });
      setMessage(tabelloneSummary(rows, query));
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = query.trim();
    const noteText = note.trim();
    if (!link || !sheet?.memoryWritable || !/^\d+$/.test(code) || !noteText) return;
    const key = JSON.stringify([link,code,noteText]);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    try {
      await writeCompanySheet(link, { kind: 'Appunto', code, note: noteText, id: pending.current.id });
      pending.current = null;
      setNote('');
      setMessage('Appunto salvato in Memoria Ponte.');
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  };

  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); setMessage(done); } catch { setMessage('Copia non riuscita: riprova.'); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div role="dialog" aria-modal="true" aria-label="Foglio aziende" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Foglio aziende</h2>
          <button type="button" onClick={onClose} aria-label="Chiudi finestra" className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 space-y-4 text-sm text-slate-700 dark:text-slate-300">
          <section className="space-y-2 border-b border-slate-200 pb-4 dark:border-slate-700">
            <h3 className="font-semibold">Tabellone IVA</h3>
            {!link && <a className="text-sky-700 underline dark:text-sky-300" href="./Ponte_Aziende.xlsx" download>Scarica il modello Excel</a>}
            <p>Il tabellone online si apre in Google Sheets. La scaletta rilegge le ditte e le eccezioni all’avvio.</p>
            <p>Per consultare una riga, di’ «leggi il tabellone di» seguito dal codice azienda. Per aggiornare il controllo dal registro, di’ «prepara il tabellone di» seguito dal codice.</p>
            <form onSubmit={lookup} className="flex gap-2">
              <input aria-label="Codice o nominativo" placeholder="Codice o nominativo" value={query} onChange={e => setQuery(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 dark:bg-slate-800" />
              <button type="submit" className={BUTTON} disabled={busy || !query.trim()}>Consulta</button>
            </form>
            {(!link || sheet?.memoryWritable) && <button type="button" className={BUTTON}
              disabled={busy || running || !/^\d+$/.test(query.trim())}
              onClick={() => onPrepare(query.trim())}>{link ? 'Aggiorna controllo da prima nota' : 'Prepara copia da prima nota'}</button>}
            {sheet?.memoryWritable && <form className="space-y-2" onSubmit={saveNote}>
              <label className="block font-medium" htmlFor="ponte-company-note">Appunto per la ditta</label>
              <textarea id="ponte-company-note" maxLength={700} value={note} onChange={e => setNote(e.target.value)}
                placeholder="Inserisci il codice azienda qui sopra e scrivi l’appunto."
                className="w-full rounded-md border border-slate-300 px-3 py-2 dark:bg-slate-800" />
              <button type="submit" className={BUTTON} disabled={busy || !/^\d+$/.test(query.trim()) || !note.trim()}>Salva appunto</button>
            </form>}
          </section>
          {link ? (
            <>
              {sheet && !sheet.memoryWritable && <p>Per abilitare la memoria, aggiorna il deployment con lo script qui sotto.</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!sheet?.url} onClick={() => window.open(sheet!.url, '_blank', 'noopener,noreferrer')} className={`${BUTTON} flex items-center gap-1.5`}>
                  <ExternalLink className="h-3.5 w-3.5" /> Apri il foglio
                </button>
                <button type="button" disabled={busy} onClick={() => connect(link)} className={BUTTON}>Rileggi ora</button>
                <button type="button" onClick={() => copy(link, 'Copiato. Incollalo nell’app sull’altro PC. Chi ha questo link legge le aziende: non mandarlo in giro.')} className={BUTTON}>Copia link per un altro PC</button>
                <button type="button" className={BUTTON}
                  onClick={() => copy(buildSheetScript(new URL(link).searchParams.get('k') || undefined), 'Script copiato. Esegui configuraPonte una volta e aggiorna la versione del deployment.')}>Copia script con memoria</button>
                <button type="button" onClick={() => { saveSheetLink(''); setLink(''); setSheet(null); setMessage(''); }} className={BUTTON}>Scollega</button>
              </div>
            </>
          ) : (
            <>
              <ol className="list-decimal space-y-2 pl-5">
                <li>Apri il foglio Google. Menu <b>Estensioni</b>, poi <b>Apps Script</b>.</li>
                <li>
                  Cancella quello che c’è, incolla lo script e salva.{' '}
                  <button type="button" onClick={() => copy(buildSheetScript(), 'Script copiato.')} className={`${BUTTON} ml-1`}>Copia script</button>
                </li>
                <li>Esegui <b>configuraPonte</b> una volta dall’editor e autorizzalo.</li>
                <li><b>Esegui il deployment</b>, poi <b>Nuovo deployment</b>, tipo <b>App web</b>. Esegui come: <b>Me</b>. Chi può accedere: <b>Chiunque</b>.</li>
                <li>Dai il permesso con il tuo account, copia l’URL dell’app web e incollalo qui.</li>
              </ol>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void connect(sheetLink(pasted)); }}>
                <input
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  aria-label="URL dell’app web"
                  placeholder="https://script.google.com/macros/s/…/exec"
                  className="min-w-0 flex-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <button type="submit" disabled={busy || !pasted.trim()} className={BUTTON}>Collega</button>
              </form>
            </>
          )}
          <p role="status" className="min-h-5 whitespace-pre-line text-xs font-medium text-slate-900 dark:text-slate-100">{message}</p>
        </div>
      </div>
    </div>
  );
};
