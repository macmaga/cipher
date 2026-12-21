import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import styles from "./Toast.module.css";

interface ToastProps {
  message: string;
  onDone: () => void;
  durationMs?: number;
}

/** A short, polite status message that dismisses itself after `durationMs`. */
export function Toast({ message, onDone, durationMs = 2500 }: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(onDone, durationMs);
    return () => clearTimeout(timer);
  }, [message, onDone, durationMs]);
  // Portaled to body so it stays above an open sheet's overlay.
  return createPortal(
    <div role="status" aria-live="polite" className={styles.toast}>
      {message}
    </div>,
    document.body,
  );
}

interface ToastApi {
  /** Shows a message, replacing any visible one (one toast at a time). */
  show: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Mount once (Main): owns the single visible toast. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const show = useCallback((message: string) => {
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message }));
  }, []);
  const dismiss = useCallback(() => setToast(null), []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      {toast !== null ? <Toast key={toast.id} message={toast.message} onDone={dismiss} /> : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (ctx === null) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
