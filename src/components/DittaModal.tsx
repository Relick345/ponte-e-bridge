import React, { useState } from 'react';
import { X } from 'lucide-react';
import { DittaProfile } from '../types/invoice';

interface DittaModalProps {
  onClose: () => void;
  onSave: (ditta: DittaProfile) => void;
}

export const DittaModal: React.FC<DittaModalProps> = ({ onClose, onSave }) => {
  const [ragioneSociale, setRagioneSociale] = useState('');
  const [partitaIva, setPartitaIva] = useState('');
  const [codiceFiscale, setCodiceFiscale] = useState('');
  const [codiceDestinatario, setCodiceDestinatario] = useState('0000000');
  const [codiceDittaEBridge, setCodiceDittaEBridge] = useState('');
  const [regimeIva, setRegimeIva] = useState<'Mensile' | 'Trimestrale'>('Trimestrale');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragioneSociale.trim() || !partitaIva.trim()) return;
    const cleanPiva = partitaIva.replace(/^IT/i, '').trim();
    onSave({
      id: `ditta_${Date.now()}`,
      ragioneSociale: ragioneSociale.trim().toUpperCase(),
      partitaIva: cleanPiva,
      codiceFiscale: (codiceFiscale || cleanPiva).trim().toUpperCase(),
      codiceDestinatario: codiceDestinatario.trim().toUpperCase() || '0000000',
      codiceDittaEBridge: codiceDittaEBridge.trim() || '00999',
      regimeIva,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            Aggiungi Nuova Ditta Cliente
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Ragione Sociale Ditta *
            </label>
            <input
              type="text"
              required
              placeholder="es. CARROZZERIA BIANCHI S.N.C."
              value={ragioneSociale}
              onChange={(e) => setRagioneSociale(e.target.value)}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Partita IVA (11 cifre) *
              </label>
              <input
                type="text"
                required
                placeholder="01234567897"
                value={partitaIva}
                onChange={(e) => setPartitaIva(e.target.value)}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Codice Fiscale
              </label>
              <input
                type="text"
                placeholder="Uguale a P.IVA se società"
                value={codiceFiscale}
                onChange={(e) => setCodiceFiscale(e.target.value)}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Codice Ditta e-Bridge
              </label>
              <input
                type="text"
                placeholder="es. 00410"
                value={codiceDittaEBridge}
                onChange={(e) => setCodiceDittaEBridge(e.target.value)}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Codice Univoco SdI (7 caratteri)
              </label>
              <input
                type="text"
                maxLength={7}
                value={codiceDestinatario}
                onChange={(e) => setCodiceDestinatario(e.target.value)}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Liquidazione IVA
            </label>
            <div className="flex items-center gap-3">
              {(['Mensile', 'Trimestrale'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRegimeIva(r)}
                  className={`rounded-md border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    regimeIva === r
                      ? 'border-[#0F2942] dark:border-sky-500 bg-[#0F2942] dark:bg-sky-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-[#173a5e] dark:hover:bg-sky-500"
            >
              Crea Ditta
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
