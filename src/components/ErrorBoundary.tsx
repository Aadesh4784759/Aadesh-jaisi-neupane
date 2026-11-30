import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  firestoreContext?: {
    operationType?: string;
    path?: string | null;
    rawError?: string;
  };
}

function parseFirestoreErrorPayload(message: string): ErrorBoundaryState['firestoreContext'] | undefined {
  if (!message || !message.trim().startsWith('{')) return undefined;
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed === 'object' && 'operationType' in parsed && 'error' in parsed) {
      return {
        operationType: typeof parsed.operationType === 'string' ? parsed.operationType : undefined,
        path: typeof parsed.path === 'string' || parsed.path === null ? parsed.path : undefined,
        rawError: typeof parsed.error === 'string' ? parsed.error : undefined,
      };
    }
  } catch {
    // Not structured Firestore JSON
  }
  return undefined;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const rawMsg = error?.message || 'An unexpected application error occurred.';
    const firestoreContext = parseFirestoreErrorPayload(rawMsg);
    const friendlyMessage = firestoreContext
      ? firestoreContext.rawError || 'Firestore operation failed due to permissions or connectivity.'
      : rawMsg;

    return {
      hasError: true,
      errorMessage: friendlyMessage,
      firestoreContext,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Application ErrorBoundary caught error:', error?.message, errorInfo?.componentStack);
  }

  private handleReset = () => {
    this.setState({
      hasError: false,
      errorMessage: '',
      firestoreContext: undefined,
    });
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { errorMessage, firestoreContext } = this.state;

    return (
      <div className="min-h-screen min-h-[100dvh] w-full bg-[#090a0f] text-gray-100 flex items-center justify-center p-4">
        <div className="max-w-lg w-full glass-card rounded-3xl border border-rose-500/40 bg-[#11131d]/90 p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-rose-950/70 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-extrabold text-white">Something went wrong</h1>
              <p className="text-xs text-gray-300 leading-relaxed">
                {firestoreContext
                  ? 'A database permission or sync error interrupted this view.'
                  : 'An unexpected error interrupted this view. Your saved conversations and settings remain safe.'}
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-black/40 border border-white/10 text-xs text-rose-200 space-y-1.5 break-words">
            <div className="font-semibold text-rose-300">Error Details</div>
            <div>{errorMessage}</div>
            {firestoreContext && (
              <div className="text-[11px] text-gray-400 font-mono pt-1">
                Operation: {firestoreContext.operationType || 'unknown'}
                {firestoreContext.path ? ` · Path: ${firestoreContext.path}` : ''}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Try Again</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="purple-glow-btn px-4 py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reload Application</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
