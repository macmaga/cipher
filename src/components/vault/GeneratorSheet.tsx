import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import fr from "../../i18n/fr.json";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { GeneratorPanel } from "./GeneratorPanel";
import styles from "./GeneratorSheet.module.css";

type Tab = "generate" | "test";
const TABS: Tab[] = ["generate", "test"];

interface GeneratorSheetProps {
  open: boolean;
  onClose: () => void;
}

/** Tabs and panels; remounted on every opening so nothing survives a close. */
function GeneratorContent({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("generate");
  const baseId = useId();
  const tabRefs = useRef(new Map<Tab, HTMLButtonElement>());
  const labels: Record<Tab, string> = {
    generate: fr.generator.tabGenerate,
    test: fr.generator.tabTest,
  };
  const tabId = (t: Tab) => `${baseId}-tab-${t}`;
  const panelId = (t: Tab) => `${baseId}-panel-${t}`;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = TABS.indexOf(tab);
    let next: Tab | null = null;
    if (event.key === "ArrowRight") next = TABS[(index + 1) % TABS.length];
    else if (event.key === "ArrowLeft") next = TABS[(index - 1 + TABS.length) % TABS.length];
    else if (event.key === "Home") next = TABS[0];
    else if (event.key === "End") next = TABS[TABS.length - 1];
    if (next === null) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current.get(next)?.focus();
  }

  return (
    <div className={styles.content}>
      <div
        className={styles.tabs}
        role="tablist"
        aria-label={fr.generator.tabs}
        onKeyDown={onKeyDown}
      >
        {TABS.map((t) => (
          <button
            key={t}
            ref={(node) => {
              if (node) tabRefs.current.set(t, node);
              else tabRefs.current.delete(t);
            }}
            type="button"
            role="tab"
            id={tabId(t)}
            aria-selected={tab === t}
            aria-controls={tab === t ? panelId(t) : undefined}
            tabIndex={tab === t ? 0 : -1}
            className={styles.tab}
            onClick={() => setTab(t)}
          >
            {labels[t]}
          </button>
        ))}
      </div>
      <div className={styles.body}>
        <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)}>
          {/* The Tester tab is filled in by the password tester (phase 6, task 6). */}
          {tab === "generate" ? <GeneratorPanel /> : null}
        </div>
      </div>
      <div className={styles.footer}>
        <Button variant="secondary" onClick={onClose}>
          {fr.ui.close}
        </Button>
      </div>
    </div>
  );
}

export function GeneratorSheet({ open, onClose }: GeneratorSheetProps) {
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  // A new key on every opening: a sheet reopened during its exit animation starts clean.
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSession((s) => s + 1);
  }
  return (
    <Sheet open={open} title={fr.generator.title} onClose={onClose}>
      <GeneratorContent key={session} onClose={onClose} />
    </Sheet>
  );
}
