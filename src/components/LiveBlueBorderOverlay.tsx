import React, { useEffect } from 'react';
import { Check, Mic, MicOff, OctagonX, Radio, Volume2 } from 'lucide-react';
import { LivePhase, PttShortcut } from '../types/invoice';

interface LiveBlueBorderOverlayProps {
  active: boolean;
  phase: LivePhase;
  statusDetail: string;
  isAiSpeaking: boolean;
  isPttActive: boolean;
  continuousMic?: boolean;
  pttShortcut: PttShortcut;
  blueBorderEnabled: boolean;
  onToggleMic?: () => void;
  onEmergencyStop: () => void;
}

const STEPS: { key: LivePhase[]; label: string }[] = [
  { key: ['connecting', 'watching', 'fixing', 'awaiting_confirm', 'completed'], label: '1. Connessa' },
  { key: ['watching', 'fixing', 'awaiting_confirm', 'completed'], label: '2. Lettura' },
  { key: ['fixing', 'awaiting_confirm', 'completed'], label: '3. Correzione' },
  { key: ['awaiting_confirm', 'completed'], label: '4. Fatto' },
];

export const LiveBlueBorderOverlay: React.FC<LiveBlueBorderOverlayProps> = ({
  active,
  phase,
  statusDetail,
  isAiSpeaking,
  isPttActive,
  continuousMic = false,
  pttShortcut,
  blueBorderEnabled,
  onToggleMic,
  onEmergencyStop,
}) => {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onEmergencyStop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onEmergencyStop]);

  if (!active) return null;

  const isFixing = phase === 'fixing';
  const isWaitingConfirm = phase === 'awaiting_confirm';
  const isDone = phase === 'completed';

  const borderColorClass = isDone
    ? 'border-emerald-500 shadow-[inset_0_0_28px_rgba(16,185,129,0.55)]'
    : isWaitingConfirm
    ? 'border-amber-400 shadow-[inset_0_0_28px_rgba(245,158,11,0.45)]'
    : 'border-sky-500 shadow-[inset_0_0_32px_rgba(14,165,233,0.65)]';

  const micListening = isPttActive || continuousMic;

  return (
    <>
      {/* Full-viewport luminous blue active perimeter frame */}
      {blueBorderEnabled && (
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-50 border-[5px] transition-colors duration-300 ${borderColorClass}`}
        >
          <div className="absolute top-0 left-0 h-8 w-8 border-t-[6px] border-l-[6px] border-sky-400/90" />
          <div className="absolute top-0 right-0 h-8 w-8 border-t-[6px] border-r-[6px] border-sky-400/90" />
          <div className="absolute bottom-0 left-0 h-8 w-8 border-b-[6px] border-l-[6px] border-sky-400/90" />
          <div className="absolute bottom-0 right-0 h-8 w-8 border-b-[6px] border-r-[6px] border-sky-400/90" />
        </div>
      )}

      {/* Bottom-center floating control dock — never overlaps page headers or buttons */}
      <div className="pointer-events-none fixed bottom-3.5 inset-x-0 z-50 flex justify-center px-3">
        <div className="pointer-events-auto max-w-full flex flex-wrap items-center justify-center gap-2 rounded-xl border border-sky-400/70 bg-slate-950/92 px-3.5 py-2 text-xs text-white shadow-2xl backdrop-blur-md">
          {/* Active live beacon */}
          <div className="flex items-center gap-2 pr-2 border-r border-slate-700/80">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-sky-400" />
            </span>
            <Radio className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <span className="font-semibold tracking-tight whitespace-nowrap">
              {isFixing
                ? 'AI in correzione'
                : isWaitingConfirm
                ? 'In attesa conferma'
                : isDone
                ? 'Verifica completata'
                : 'Condivisione schermo attiva'}
            </span>
          </div>

          {/* 4-Step progress indicator */}
          <div className="hidden lg:flex items-center gap-2 pr-2 border-r border-slate-700/80 text-[11px]">
            {STEPS.map((step, idx) => {
              const reached = step.key.includes(phase);
              const isCurrent =
                (idx === 0 && phase === 'connecting') ||
                (idx === 1 && phase === 'watching') ||
                (idx === 2 && phase === 'fixing') ||
                (idx === 3 && (phase === 'awaiting_confirm' || phase === 'completed'));
              return (
                <span
                  key={step.label}
                  className={`flex items-center gap-1 whitespace-nowrap ${
                    isCurrent
                      ? 'font-semibold text-sky-300'
                      : reached
                      ? 'text-emerald-300'
                      : 'text-slate-500'
                  }`}
                >
                  {reached && !isCurrent && <Check className="h-3 w-3 text-emerald-400" />}
                  {step.label}
                </span>
              );
            })}
          </div>

          {/* Clickable 1-Click Mic button right inside floating HUD */}
          {onToggleMic ? (
            <button
              type="button"
              onClick={onToggleMic}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                micListening
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600'
              }`}
            >
              {micListening ? (
                <>
                  <Mic className="h-3.5 w-3.5 shrink-0" />
                  {continuousMic ? 'Microfono Aperto' : 'Ti ascolto · Invia'}
                </>
              ) : (
                <>
                  <MicOff className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  Parla con AI
                </>
              )}
            </button>
          ) : (
            <div className="flex items-center gap-2 text-[11px] max-w-xs truncate">
              {isPttActive ? (
                <span className="flex items-center gap-1.5 font-semibold text-emerald-300 whitespace-nowrap">
                  <Mic className="h-3.5 w-3.5 text-emerald-400" />
                  Ti ascolto... ({pttShortcut})
                </span>
              ) : isAiSpeaking ? (
                <span className="flex items-center gap-1.5 font-medium text-sky-300 whitespace-nowrap">
                  <Volume2 className="h-3.5 w-3.5 text-sky-400" />
                  AI sta parlando...
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-slate-300 truncate">
                  <MicOff className="h-3 w-3 text-slate-500 shrink-0" />
                  <span className="truncate">{statusDetail || 'Microfono muto'}</span>
                </span>
              )}
            </div>
          )}

          {isAiSpeaking && onToggleMic && (
            <span className="flex items-center gap-1 text-[11px] font-medium text-sky-300 whitespace-nowrap">
              <Volume2 className="h-3.5 w-3.5 text-sky-400" />
              AI parla
            </span>
          )}

          {/* Instant Emergency Stop */}
          <button
            type="button"
            onClick={onEmergencyStop}
            className="flex items-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-500 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors whitespace-nowrap"
          >
            <OctagonX className="h-3.5 w-3.5" />
            Ferma (ESC)
          </button>
        </div>
      </div>
    </>
  );
};
