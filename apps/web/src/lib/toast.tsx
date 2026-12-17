import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { ApiRequestError } from './api';

type ToastKind = 'info' | 'success' | 'error';
type Toast = { id: number; kind: ToastKind; text: string };
type ToastApi = {
  show: (text: string, kind?: ToastKind) => void;
  error: (err: unknown) => void;
  success: (text: string) => void;
};

const ToastContext = createContext<ToastApi | null>(null);
let nextId = 1;

export function errorText(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Nešto je pošlo po zlu';
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (text: string, kind: ToastKind = 'info') => {
      const id = nextId++;
      setToasts((t) => [...t.slice(-4), { id, kind, text }]);
      setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000);
    },
    [dismiss],
  );
  const value = useMemo<ToastApi>(
    () => ({
      show,
      error: (err) => show(errorText(err), 'error'),
      success: (text) => show(text, 'success'),
    }),
    [show],
  );
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>
            <span className="toast__text">{t.text}</span>
            <button
              className="btn btn--link"
              onClick={() => dismiss(t.id)}
              aria-label="Zatvori obavijest"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast outside ToastProvider');
  return ctx;
}
