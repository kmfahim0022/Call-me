import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { formatUserFriendlyFirestoreError } from '../services/firebase/config';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: formatUserFriendlyFirestoreError(error),
    };
  }

  componentDidCatch(error: Error) {
    console.error('AFX CALL ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#08080A] text-zinc-100 p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#111114] border border-white/10 p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-500">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-white">AFX CALL encountered an error</h2>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-medium text-sm transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
