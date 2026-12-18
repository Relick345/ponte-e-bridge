import React, { useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { RegistryContact } from '../types/invoice';

interface RegistryViewProps {
  registry: RegistryContact[];
  onAddContact: (contact: RegistryContact) => void;
  onUpdateContact: (contact: RegistryContact) => void;
  onDeleteContact: (id: string) => void;
  onRealignInvoices: () => void;
}

export const RegistryView: React.FC<RegistryViewProps> = ({
  registry,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onRealignInvoices,
}) => {
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [realignedNotice, setRealignedNotice] = useState(false);

  const [newForm, setNewForm] = useState({
    partitaIva: '',
    codiceFiscale: '',
    denominazioneCanonica: '',
    tipo: 'Fornitore' as 'Fornitore' | 'Cliente' | 'Entrambi',
    contoDefault: '601010 - Acquisto Materie Prime',
    causaleDefault: 'FA',
    comune: '',
    provincia: '',
    note: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return registry;
    return registry.filter(
      (c) =>
        c.denominazioneCanonica.toLowerCase().includes(q) ||
        c.partitaIva.toLowerCase().includes(q) ||
        c.contoDefault.toLowerCase().includes(q)
    );
  }, [registry, search]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newForm.partitaIva.trim() || !newForm.denominazioneCanonica.trim()) return;
    const pivaClean = newForm.partitaIva.replace(/^IT/i, '').trim();
    onAddContact({
      id: `reg_${Date.now()}`,
      partitaIva: pivaClean,
      codiceFiscale: (newForm.codiceFiscale || pivaClean).trim().toUpperCase(),
      denominazioneCanonica: newForm.denominazioneCanonica.trim(),
      tipo: newForm.tipo,
      contoDefault: newForm.contoDefault.trim() || '601010 - Acquisto Merci / Servizi',
      causaleDefault: newForm.causaleDefault.trim() || 'FA',
      comune: newForm.comune.trim().toUpperCase(),
      provincia: newForm.provincia.trim().toUpperCase().slice(0, 2),
      note: newForm.note.trim() || undefined,
    });
    setNewForm({
      partitaIva: '',
      codiceFiscale: '',
      denominazioneCanonica: '',
      tipo: 'Fornitore',
      contoDefault: '601010 - Acquisto Materie Prime',
      causaleDefault: 'FA',
      comune: '',
      provincia: '',
      note: '',
    });
    setShowAddForm(false);
  };

  const handleRealign = () => {
    onRealignInvoices();
    setRealignedNotice(true);
    setTimeout(() => setRealignedNotice(false), 2500);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Rubrica Anagrafiche Canoniche di Studio
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Blocca la ragione sociale corretta per ogni Partita IVA: quando un XML dell’Agenzia delle Entrate o un export altera o tronca il nome, il sistema lo riconosce e propone il ripristino automatico prima dell’invio a e-Bridge.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleRealign}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {realignedNotice ? 'Lotto riallineato' : 'Riallinea Fatture Caricate'}
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="flex items-center gap-1.5 rounded-md bg-[#0F2942] dark:bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-[#173a5e] dark:hover:bg-sky-500 whitespace-nowrap transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuova Anagrafica
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Aggiungi Soggetto Canonico (Fornitore / Cliente)
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Denominazione Canonica (esatta per e-Bridge) *
              </label>
              <input
                type="text"
                required
                maxLength={80}
                placeholder="es. OFFICINE MECCANICHE ROSSI S.R.L."
                value={newForm.denominazioneCanonica}
                onChange={(e) => setNewForm({ ...newForm, denominazioneCanonica: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Partita IVA (11 cifre) *
              </label>
              <input
                type="text"
                required
                placeholder="03918274659"
                value={newForm.partitaIva}
                onChange={(e) => setNewForm({ ...newForm, partitaIva: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tipo
              </label>
              <select
                value={newForm.tipo}
                onChange={(e) =>
                  setNewForm({ ...newForm, tipo: e.target.value as 'Fornitore' | 'Cliente' | 'Entrambi' })
                }
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              >
                <option value="Fornitore">Fornitore</option>
                <option value="Cliente">Cliente</option>
                <option value="Entrambi">Entrambi</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Conto Contabile Predefinito
              </label>
              <input
                type="text"
                value={newForm.contoDefault}
                onChange={(e) => setNewForm({ ...newForm, contoDefault: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Causale e-Bridge
              </label>
              <input
                type="text"
                maxLength={4}
                value={newForm.causaleDefault}
                onChange={(e) => setNewForm({ ...newForm, causaleDefault: e.target.value.toUpperCase() })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-[#173a5e] dark:hover:bg-sky-500"
            >
              Salva in Rubrica
            </button>
          </div>
        </form>
      )}

      {/* Search & Registry Table */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Cerca per ragione sociale, P.IVA o conto..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#0F2942] dark:focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {filtered.length} anagrafiche salvate
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Denominazione Canonica</th>
                <th className="px-4 py-2.5 font-medium">Partita IVA</th>
                <th className="px-4 py-2.5 font-medium">Ruolo</th>
                <th className="px-4 py-2.5 font-medium">Conto Contabile e-Bridge</th>
                <th className="px-4 py-2.5 font-medium">Causale</th>
                <th className="px-4 py-2.5 font-medium text-right">Azioni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((contact) => (
                <tr key={contact.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={contact.denominazioneCanonica}
                      maxLength={80}
                      onChange={(e) =>
                        onUpdateContact({ ...contact, denominazioneCanonica: e.target.value })
                      }
                      className="w-full min-w-[240px] rounded border border-transparent bg-transparent px-1.5 py-1 text-sm font-medium text-slate-900 dark:text-slate-100 hover:border-slate-200 dark:hover:border-slate-700 focus:border-[#0F2942] dark:focus:border-sky-500 focus:bg-white dark:focus:bg-slate-950 focus:outline-none"
                    />
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    {contact.partitaIva}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">{contact.tipo}</td>
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={contact.contoDefault}
                      onChange={(e) =>
                        onUpdateContact({ ...contact, contoDefault: e.target.value })
                      }
                      className="w-full min-w-[200px] rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:border-slate-200 dark:hover:border-slate-700 focus:border-[#0F2942] dark:focus:border-sky-500 focus:bg-white dark:focus:bg-slate-950 focus:outline-none"
                    />
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                    {contact.causaleDefault}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteContact(contact.id)}
                      aria-label={`Elimina ${contact.denominazioneCanonica}`}
                      className="rounded p-1.5 text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nessuna anagrafica trovata con questo filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
