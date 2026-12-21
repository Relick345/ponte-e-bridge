import React from 'react';
import { DesktopResizeEdge, startDesktopWindowResize } from '../services/apiConfig';

interface FramelessResizeHandlesProps {
  enabled: boolean;
}

const EDGE_HANDLES: Array<{
  edge: DesktopResizeEdge;
  className: string;
  label: string;
}> = [
  {
    edge: 'n',
    className: 'top-0 left-3 right-3 h-[6px] cursor-ns-resize',
    label: 'Ridimensiona bordo superiore',
  },
  {
    edge: 's',
    className: 'bottom-0 left-3 right-3 h-[7px] cursor-ns-resize',
    label: 'Ridimensiona bordo inferiore',
  },
  {
    edge: 'w',
    className: 'left-0 top-3 bottom-3 w-[7px] cursor-ew-resize',
    label: 'Ridimensiona bordo sinistro',
  },
  {
    edge: 'e',
    className: 'right-0 top-3 bottom-3 w-[7px] cursor-ew-resize',
    label: 'Ridimensiona bordo destro',
  },
  {
    edge: 'nw',
    className: 'top-0 left-0 w-3.5 h-3.5 cursor-nwse-resize',
    label: 'Ridimensiona angolo in alto a sinistra',
  },
  {
    edge: 'ne',
    className: 'top-0 right-0 w-3.5 h-3.5 cursor-nesw-resize',
    label: 'Ridimensiona angolo in alto a destra',
  },
  {
    edge: 'sw',
    className: 'bottom-0 left-0 w-3.5 h-3.5 cursor-nesw-resize',
    label: 'Ridimensiona angolo in basso a sinistra',
  },
];

/**
 * Native-feeling 8-edge & corner resize handles for the frameless Windows .exe window.
 * Triggers high-frequency Win32 SetWindowPos resize tracking so the user can freely
 * stretch, narrow, lengthen, or shrink the window from any border or corner.
 */
export const FramelessResizeHandles: React.FC<FramelessResizeHandlesProps> = ({ enabled }) => {
  if (!enabled) return null;

  const handleStart = (edge: DesktopResizeEdge) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    void startDesktopWindowResize(edge);
  };

  return (
    <>
      {EDGE_HANDLES.map((h) => (
        <div
          key={h.edge}
          aria-label={h.label}
          onPointerDown={handleStart(h.edge)}
          className={`fixed z-[9998] no-drag select-none no-print ${h.className}`}
        />
      ))}
      {/* Bottom-right corner resize grip with subtle visual affordance */}
      <div
        aria-label="Ridimensiona angolo in basso a destra"
        title="Trascina per ridimensionare la finestra"
        onPointerDown={handleStart('se')}
        className="fixed bottom-0 right-0 z-[9999] w-4 h-4 cursor-nwse-resize no-drag select-none no-print flex items-end justify-end p-[2px] text-slate-400/60 hover:text-sky-500 dark:text-slate-500/60 dark:hover:text-sky-400 transition-colors"
      >
        <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 pointer-events-none" aria-hidden="true">
          <path
            d="M9 1L1 9M9 4.5L4.5 9M9 8L8 9"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </>
  );
};
