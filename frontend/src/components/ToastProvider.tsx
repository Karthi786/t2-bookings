'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  showToast: (kind: ToastKind, message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let toastSeq = 1;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const remove = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (kind: ToastKind, message: string) => {
      const id = toastSeq++;
      setToasts((prev) => [...prev.slice(-4), { id, kind, message }]);
      window.setTimeout(() => remove(id), 4500);
    },
    [remove]
  );

  const iconFor = (kind: ToastKind) => {
    if (kind === 'success') return <CheckCircle2 className="h-4 w-4 text-success-600 shrink-0" />;
    if (kind === 'warning') return <AlertTriangle className="h-4 w-4 text-warning-600 shrink-0" />;
    if (kind === 'error') return <XCircle className="h-4 w-4 text-error-600 shrink-0" />;
    return <Info className="h-4 w-4 text-primary-500 shrink-0" />;
  };

  const borderFor = (kind: ToastKind) => {
    if (kind === 'success') return 'border-success-500/30 bg-success-50';
    if (kind === 'warning') return 'border-warning-500/30 bg-warning-50';
    if (kind === 'error') return 'border-error-500/30 bg-error-50';
    return 'border-neutral-200 bg-white';
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-2"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 shadow-lg ${borderFor(t.kind)}`}
          >
            {iconFor(t.kind)}
            <p className="text-base text-neutral-900 flex-1">{t.message}</p>
            <button
              type="button"
              onClick={() => remove(t.id)}
              className="text-neutral-400 hover:text-neutral-700"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
