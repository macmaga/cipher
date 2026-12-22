import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import styles from "./Toast.module.css";

interface ToastApi {
  /** Shows a message, replacing any visible one (one toast at a time). */
  show: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const DURATION_MS = 2500;

/**
 * Mount once (Main): owns the single visible toast. The live region is persistent and
 * starts empty (portaled to body, above any sheet): screen readers only announce text
 * added to a region that already exists, so it must not mount together with its message.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const show = useCallback((message: string) => {
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message }));
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  const id = toast?.id;
  useEffect(() => {
    if (id === undefined) return;
    const timer = setTimeout(() => setToast(null), DURATION_MS);
    return () => clearTimeout(timer);
  }, [id]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={toast !== null ? styles.region : styles.idle}
        >
          {toast !== null ? (
            // Keyed: a second message replays the entrance, so it is seen to be new.
            <div key={toast.id} className={styles.toast}>
              {toast.message}
            </div>
          ) : null}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (ctx === null) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
