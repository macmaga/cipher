import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import styles from "./Sheet.module.css";
import { useDialogFocus } from "./useDialogFocus";

interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  describedBy?: string;
  children: ReactNode;
}

export function Sheet({ open, title, onClose, describedBy, children }: SheetProps) {
  const reduced = useReducedMotion();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, panelRef, onClose);

  const slide = reduced ? { opacity: 0 } : { opacity: 0, y: -24 };

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="overlay"
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={describedBy}
            tabIndex={-1}
            className={styles.panel}
            initial={slide}
            animate={{ opacity: 1, y: 0 }}
            exit={slide}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
