import React, { useMemo, useState } from 'react';
import {
  Brain,
  Check,
  History,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  getMemoryCategoryGroup,
  LearnedAppProfile,
  LearnedItemKind,
  LearnedMemoryCategoryFilter,
  LearningStats,
  MemoryAutoEvent,
  uiLearningMemory,
} from '../services/uiLearningMemory';

interface MemoryInspectorModalProps {
  profiles: LearnedAppProfile[];
  stats: LearningStats;
  autoEvents: MemoryAutoEvent[];
  bridgeConnected: boolean;
  onClose: () => void;
  onDeleteApp: (appKey: string) => void;
  onForgetBridgeLocation: (appKey: string, label: string) => void;
}

const KIND_LABELS: Record<LearnedItemKind, string> = {
  skill_fix: 'Miglioramento Skill',
  shortcut: 'Scorciatoia',
  workflow: 'Flusso operativo',
  button: 'Pulsante',
  field: 'Campo',
  tab: 'Scheda',
  menu: 'Menu',
};

const SOURCE_LABELS: Record<string, string> = {
  user_edited: 'Modificata da te',
  skill_correction: 'Corretta dall’AI',
  auto_action: 'Verificata in azione',
  ai_vision: 'Osservata sullo schermo',
  uia_scan: 'Rilevata da Windows',
  bridge_sync: 'Sincronizzata',
};

const AUTO_ACTION_LABELS: Record<MemoryAutoEvent['action'], string> = {
  added: 'Aggiunta',
  updated: 'Corretta',
  deleted: 'Eliminata dall’AI',
  auto_pruned: 'Auto-rimossa (inefficace)',
};

export const MemoryInspectorModal: React.FC<MemoryInspectorModalProps> = ({
  profiles,
  stats,
  autoEvents,
  bridgeConnected,
  onClose,
  onDeleteApp,
  onForgetBridgeLocation,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<LearnedMemoryCategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAutoLog, setShowAutoLog] = useState(false);

  // Inline edit state
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editKind, setEditKind] = useState<LearnedItemKind>('skill_fix');
  const [editNote, setEditNote] = useState('');

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles
      .map((profile) => {
        const appMatches = q ? profile.displayName.toLowerCase().includes(q) : true;
        const items = profile.items.filter((item) => {
          if (categoryFilter !== 'all' && getMemoryCategoryGroup(item.kind) !== categoryFilter) {
            return false;
          }
          if (!q) return true;
          if (appMatches) return true;
          return (
            item.label.toLowerCase().includes(q) ||
            item.note.toLowerCase().includes(q) ||
            KIND_LABELS[item.kind].toLowerCase().includes(q)
          );
        });
        return { ...profile, items };
      })
      .filter((p) => p.items.length > 0);
  }, [profiles, categoryFilter, searchQuery]);

  const startEditing = (appKey: string, itemId: string, label: string, kind: LearnedItemKind, note: string) => {
    setEditingKey(`${appKey}::${itemId}`);
    setEditLabel(label);
    setEditKind(kind);
    setEditNote(note);
  };

  const cancelEditing = () => {
    setEditingKey(null);
    setEditLabel('');
    setEditNote('');
  };

  const saveEdit = (appKey: string, itemId: string) => {
    if (editLabel.trim().length < 2) return;
    uiLearningMemory.updateItem(appKey, itemId, {
      label: editLabel.trim(),
      kind: editKind,
      note: editNote.trim(),
    });
    cancelEditing();
  };

  const tabs: Array<{ id: LearnedMemoryCategoryFilter; label: string; count: number }> = [
    { id: 'all', label: 'Tutte', count: stats.totalItems },
    { id: 'skills', label: 'Miglioramenti Skill', count: stats.skillFixesCount },
    { id: 'flows', label: 'Scorciatoie & Flussi', count: stats.flowsCount },
    { id: 'ui', label: 'Tasti & Campi UI', count: stats.uiElementsCount },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
              <Brain className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Memoria Skill &amp; Conoscenze Apprese
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Suddivisa per categoria e app: puoi leggere, correggere o eliminare ogni voce; l’AI la aggiorna e la ripulisce da sola.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi memoria"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-4 divide-x divide-slate-100 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-center">
          <div className="py-2.5 px-2">
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.appsCount}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">App / Siti</div>
          </div>
          <div className="py-2.5 px-2">
            <div className="text-base font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
              {stats.skillFixesCount}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Skill migliorate</div>
          </div>
          <div className="py-2.5 px-2">
            <div className="text-base font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
              {stats.flowsCount}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Scorciatoie &amp; Flussi</div>
          </div>
          <div className="py-2.5 px-2">
            <div className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.uiElementsCount}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Tasti &amp; Campi UI</div>
          </div>
        </div>

        {/* Filter Controls + Search + Auto-Correction History Toggle */}
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3 flex flex-col gap-2.5 bg-white dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
              {tabs.map((tab) => {
                const active = categoryFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.label}{' '}
                    <span className="font-mono tabular-nums opacity-75">({tab.count})</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowAutoLog((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showAutoLog
                  ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Auto-correzioni AI
              <span className="font-mono tabular-nums opacity-80">({autoEvents.length})</span>
            </button>
          </div>

          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cerca per app, nome regola, scorciatoia o tasto..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Svuota ricerca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Optional Auto-Correction Activity Drawer */}
        {showAutoLog && (
          <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-5 py-3 max-h-44 overflow-y-auto">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                Ultime modifiche e pulizie autonome dell’AI
              </div>
              {autoEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => uiLearningMemory.clearAutoEvents()}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600 transition-colors"
                >
                  Pulisci cronologia
                </button>
              )}
            </div>
            {autoEvents.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nessuna auto-correzione registrata finora. Quando l’agente migliorerà o eliminerà da solo una regola errata, vedrai qui il motivo.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {autoEvents.map((ev) => (
                  <div key={ev.id} className="py-1.5 text-xs flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`font-semibold ${
                          ev.action === 'deleted' || ev.action === 'auto_pruned'
                            ? 'text-red-600 dark:text-red-400'
                            : ev.action === 'updated'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {AUTO_ACTION_LABELS[ev.action]}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">{ev.label}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">{ev.appName}</span>
                    </div>
                    {ev.reason && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{ev.reason}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Main Scrollable App Profiles & Categorized Entries */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {profiles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center">
              <Brain className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                La memoria è pronta ad apprendere
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Appena usi l’agente su Chrome, YouTube, Agenzia delle Entrate, Buffetti e-Bridge o Windows, salverà qui automaticamente le skill migliorate, le scorciatoie e i tasti verificati, correggendoli o eliminandoli se si rivelano errati.
              </p>
            </div>
          ) : filteredProfiles.length === 0 ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-6 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Nessuna voce trovata in questa categoria
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Prova a cambiare filtro o a cancellare il testo di ricerca.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setSearchQuery('');
                }}
                className="mt-3 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
              >
                Mostra tutte le voci
              </button>
            </div>
          ) : (
            filteredProfiles.map((profile) => (
              <div
                key={profile.appKey}
                className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {profile.displayName}
                    </span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {profile.items.length} {profile.items.length === 1 ? 'voce' : 'voci'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      uiLearningMemory.deleteAppProfile(profile.appKey);
                      onDeleteApp(profile.appKey);
                      if (bridgeConnected) {
                        onForgetBridgeLocation(profile.appKey, '');
                      }
                    }}
                    title="Svuota tutte le voci di questa app"
                    className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3 w-3" />
                    Svuota app
                  </button>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {profile.items.map((item) => {
                    const rowKey = `${profile.appKey}::${item.id}`;
                    const isEditing = editingKey === rowKey;
                    const srcText = SOURCE_LABELS[item.source] || 'Appresa';

                    if (isEditing) {
                      return (
                        <div
                          key={item.id}
                          className="px-4 py-3 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2.5 text-xs"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="text"
                              value={editLabel}
                              onChange={(e) => setEditLabel(e.target.value)}
                              placeholder="Nome regola o elemento"
                              className="sm:col-span-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                            />
                            <select
                              value={editKind}
                              onChange={(e) => setEditKind(e.target.value as LearnedItemKind)}
                              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                            >
                              {(Object.keys(KIND_LABELS) as LearnedItemKind[]).map((k) => (
                                <option key={k} value={k}>
                                  {KIND_LABELS[k]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <textarea
                            rows={2}
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            placeholder="Descrivi chiaramente cosa deve fare l’agente (es. scorciatoia, posizione, eccezione)..."
                            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={cancelEditing}
                              className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                            >
                              Annulla
                            </button>
                            <button
                              type="button"
                              onClick={() => saveEdit(profile.appKey, item.id)}
                              disabled={editLabel.trim().length < 2}
                              className="flex items-center gap-1 px-3 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Salva modifica
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {item.label}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span
                              className={
                                item.kind === 'skill_fix'
                                  ? 'font-medium text-indigo-600 dark:text-indigo-400'
                                  : item.kind === 'shortcut' || item.kind === 'workflow'
                                  ? 'font-medium text-sky-600 dark:text-sky-400'
                                  : 'text-slate-600 dark:text-slate-300'
                              }
                            >
                              {KIND_LABELS[item.kind]}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{srcText}</span>
                            {typeof item.x === 'number' && typeof item.y === 'number' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  ({item.x},{item.y}){typeof item.relX === 'number' ? ' adattivo' : ''}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                              {item.confidence}% ({item.hits} usi)
                            </span>
                          </div>
                          {item.note && (
                            <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                              {item.note}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              startEditing(profile.appKey, item.id, item.label, item.kind, item.note)
                            }
                            title="Modifica voce"
                            className="rounded p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition-colors"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              uiLearningMemory.deleteItem(profile.appKey, item.id);
                              if (bridgeConnected) {
                                onForgetBridgeLocation(profile.appKey, item.label);
                              }
                            }}
                            title="Elimina voce"
                            className="rounded p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
