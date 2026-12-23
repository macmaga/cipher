import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "../../i18n";
import { Button } from "../ui/Button";
import { useDialogFocus } from "../ui/useDialogFocus";
import { settingsSections, type SettingsSectionId } from "./sections";
import styles from "./SettingsPanel.module.css";

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  /** Section shown when the panel opens (default: General). */
  initialSection?: SettingsSectionId;
}

/**
 * Full-frame panel inside the window (not a Sheet): sections on the left, content on the right.
 * Positioned against the nearest positioned ancestor (Main's shell).
 */
export function SettingsPanel({ open, onClose, initialSection = "general" }: SettingsPanelProps) {
  const reduced = useReducedMotion();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  useDialogFocus(open, panelRef, onClose);

  // Each opening starts on the requested section.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSection(initialSection);
  }

  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    contentRef.current?.scrollTo?.({ top: 0 });
  }, [section]);

  const sections = settingsSections();
  const current = sections.find((s) => s.id === section) ?? sections[0];
  const Current = current.Component;
  const rise = reduced ? { opacity: 0 } : { opacity: 0, y: 12 };

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          ref={panelRef}
          key="settings"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className={styles.panel}
          initial={rise}
          animate={{ opacity: 1, y: 0 }}
          exit={rise}
          transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
        >
          <header className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {t.settings.title}
            </h2>
            <Button variant="primary" onClick={onClose}>
              {t.settings.done}
            </Button>
          </header>
          <div className={styles.body}>
            <nav className={styles.nav} aria-label={t.settings.sectionsLabel}>
              {sections.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={styles.navItem}
                  data-active={s.id === section}
                  aria-current={s.id === section ? "true" : undefined}
                  onClick={() => setSection(s.id)}
                >
                  {s.label()}
                </button>
              ))}
            </nav>
            <div ref={contentRef} className={styles.content}>
              <h3 className={styles.sectionTitle}>{current.label()}</h3>
              <Current />
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
