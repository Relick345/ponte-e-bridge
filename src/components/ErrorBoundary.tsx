import React from 'react';
import { AlertTriangle, RotateCcw, X } from 'lucide-react';
import { controlDesktopWindow, isRunningInsideStandaloneExe } from '../services/apiConfig';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Errore imprevisto nell’interfaccia.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h1 className="text-base font-semibold text-slate-900 dark:text-white">
                Si è verificato un errore temporaneo
              </h1>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              I tuoi dati su Firebase sono al sicuro. Ricarica l’applicazione per riprendere subito il lavoro.
            </p>
            <div className="rounded-lg bg-slate-100 dark:bg-slate-950 p-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 break-words">
              {this.state.errorMessage}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex items-center gap-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-[#173a5e] dark:hover:bg-sky-500"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Ricarica Ponte e-Bridge
              </button>
              {isRunningInsideStandaloneExe() && (
                <button
                  type="button"
                  onClick={() => controlDesktopWindow('close')}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                  Chiudi
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
