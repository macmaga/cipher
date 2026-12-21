import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { EntryDetail } from "../lib/api";
import { filterEntries, searchEntries } from "../lib/entries";
import { errorMessage } from "../lib/errors";
import { hasTextSelection, useGlobalShortcuts } from "../lib/shortcuts";
import { DetailPane, type DetailPaneHandle } from "../components/layout/DetailPane";
import { ItemList } from "../components/layout/ItemList";
import { Sidebar } from "../components/layout/Sidebar";
import { AlertBanner } from "../components/ui/AlertBanner";
import { SettingsPanel } from "../components/settings/SettingsPanel";
import { ToastProvider } from "../components/ui/Toast";
import { EntrySheet, type EntrySheetMode } from "../components/vault/EntrySheet";
import { GeneratorSheet } from "../components/vault/GeneratorSheet";
import { useVault } from "../store/VaultStore";
import styles from "./Main.module.css";

/** Unlocked vault: sidebar | list | detail, plus the create/edit sheet. */
export function Main() {
  const { status, filter, query, refreshEntries, select, setFilter, setQuery, lock } = useVault();
  const [open, setOpen] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prevStatus, setPrevStatus] = useState(status);
  // Leaving "unlocked" closes the sheets: Main stays mounted during the lock animation,
  // and a sheet left open would reappear after the next unlock.
  if (prevStatus !== status) {
    setPrevStatus(status);
    if (status !== "unlocked") {
      setGeneratorOpen(false);
      setSettingsOpen(false);
      setOpen(false);
    }
  }
  const [mode, setMode] = useState<EntrySheetMode>({ kind: "create" });
  const [loadError, setLoadError] = useState<string | null>(null);

  // The error (and its banner) is cleared only once a load succeeds.
  const loadEntries = useCallback(
    () =>
      refreshEntries().then(
        () => {
          setLoadError(null);
          return true;
        },
        (e: unknown) => {
          setLoadError(errorMessage(e));
          return false;
        },
      ),
    [refreshEntries],
  );

  useEffect(() => {
    if (status === "unlocked") void loadEntries();
  }, [status, loadEntries]);

  function openSheet(next: EntrySheetMode) {
    setMode(next);
    setOpen(true);
  }

  const searchRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<DetailPaneHandle>(null);
  // Copy and trash act on the selection only when the list or the detail has the focus;
  // Cmd/Ctrl+C also needs no selected text, otherwise the native copy wins.
  const focusInEntries = () =>
    document.activeElement?.closest('[data-shortcut-scope="entries"]') != null;
  useGlobalShortcuts(
    {
      newEntry: () => openSheet({ kind: "create" }),
      search: () => {
        searchRef.current?.focus();
        searchRef.current?.select();
      },
      lock: () => {
        void lock().catch((e: unknown) => console.error("lock failed", e));
      },
      copyPassword: () =>
        focusInEntries() && !hasTextSelection() && (detailRef.current?.copy("password") ?? false),
      copyUsername: () =>
        focusInEntries() && !hasTextSelection() && (detailRef.current?.copy("username") ?? false),
      generator: () => setGeneratorOpen(true),
      settings: () => setSettingsOpen(true),
      trash: () => focusInEntries() && (detailRef.current?.trash() ?? false),
    },
    status === "unlocked",
  );

  async function onSaved(detail: EntryDetail) {
    if (!(await loadEntries())) return;
    // The current view could hide what was just saved: show everything instead.
    const visible = searchEntries(filterEntries([detail], filter), query).length > 0;
    if (!visible) {
      setFilter({ kind: "all" });
      setQuery("");
    }
    select(detail.id);
  }

  return (
    <div className={styles.shell}>
      <ToastProvider>
        {loadError !== null ? (
          <AlertBanner
            className={styles.banner}
            title={t.list.loadError}
            message={loadError}
            onRetry={() => void loadEntries()}
          />
        ) : null}
        <div className={styles.main}>
          <Sidebar onOpenSettings={() => setSettingsOpen(true)} />
          <ItemList
            onCreate={() => openSheet({ kind: "create" })}
            onOpenGenerator={() => setGeneratorOpen(true)}
            searchRef={searchRef}
          />
          <DetailPane ref={detailRef} onEdit={(entry) => openSheet({ kind: "edit", entry })} />
        </div>
        {/* Unmounted (not just closed) once locked: the typed form leaves the DOM at once. */}
        {status === "unlocked" ? (
          <EntrySheet
            open={open}
            mode={mode}
            onClose={() => setOpen(false)}
            onSaved={(detail) => void onSaved(detail)}
          />
        ) : null}
        {/* Same for the generator: a generated password never outlives the session. */}
        {status === "unlocked" ? (
          <GeneratorSheet open={generatorOpen} onClose={() => setGeneratorOpen(false)} />
        ) : null}
        {/* Same for the settings: closed (and unmounted) at once when the vault locks. */}
        {status === "unlocked" ? (
          <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        ) : null}
      </ToastProvider>
    </div>
  );
}
