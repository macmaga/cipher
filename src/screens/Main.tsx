import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { EntryDetail } from "../lib/api";
import { useClient } from "../lib/ClientContext";
import { filterEntries, searchEntries } from "../lib/entries";
import { errorMessage } from "../lib/errors";
import { hasTextSelection, useGlobalShortcuts } from "../lib/shortcuts";
import { DetailPane, type DetailPaneHandle } from "../components/layout/DetailPane";
import { ItemList } from "../components/layout/ItemList";
import { Sidebar } from "../components/layout/Sidebar";
import { AlertBanner } from "../components/ui/AlertBanner";
import type { SettingsSectionId } from "../components/settings/sections";
import { SettingsPanel } from "../components/settings/SettingsPanel";
import { ToastProvider } from "../components/ui/Toast";
import { BrowserRequestDialog } from "../components/vault/BrowserRequestDialog";
import { EntrySheet, type EntrySheetMode } from "../components/vault/EntrySheet";
import { OldBackupsBanner } from "../components/vault/OldBackupsBanner";
import { RecoveryBanner } from "../components/vault/RecoveryBanner";
import { GeneratorSheet } from "../components/vault/GeneratorSheet";
import { useVault } from "../store/VaultStore";
import styles from "./Main.module.css";

/** Unlocked vault: sidebar | list | detail, plus the create/edit sheet. */
export function Main() {
  const {
    status,
    filter,
    query,
    refreshEntries,
    select,
    setFilter,
    setQuery,
    lock,
    forgetPasswordChanged,
  } = useVault();
  const [open, setOpen] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("general");
  /** What a forgotten password would need and this vault lacks. */
  const [missing, setMissing] = useState<"key" | "email" | null>(null);
  const [dismissed, setDismissed] = useState<"key" | "email" | null>(null);
  const [oldBackups, setOldBackups] = useState(false);
  const client = useClient();
  const [prevStatus, setPrevStatus] = useState(status);
  // Leaving "unlocked" closes the sheets: Main stays mounted during the lock animation,
  // and a sheet left open would reappear after the next unlock.
  if (prevStatus !== status) {
    setPrevStatus(status);
    if (status !== "unlocked") {
      setGeneratorOpen(false);
      setSettingsOpen(false);
      setOpen(false);
      setMissing(null);
      setDismissed(null);
    }
  }
  const [mode, setMode] = useState<EntrySheetMode>({ kind: "create" });
  const [loadError, setLoadError] = useState<string | null>(null);

  // The copy and trash shortcuts need the focus in the list or the detail. After a sidebar
  // filter click, a sheet or the settings closing, or an unlock, the focus would sit in the
  // sidebar (or on nothing) while an entry is visibly selected: give it back to the list.
  // Bumped to request it; the effect runs after the dialogs' own focus restore (all effect
  // cleanups of a commit run before its new effects).
  const listRef = useRef<HTMLUListElement>(null);
  const [listFocusRequest, setListFocusRequest] = useState(0);
  const focusListLater = useCallback(() => setListFocusRequest((n) => n + 1), []);
  useEffect(() => {
    if (listFocusRequest > 0) listRef.current?.focus();
  }, [listFocusRequest]);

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
    if (status !== "unlocked") return;
    void loadEntries().then((ok) => {
      // Right after an unlock nothing has the focus yet (the lock screen is gone).
      const active = document.activeElement;
      if (ok && (active === null || active === document.body)) focusListLater();
    });
  }, [status, loadEntries, focusListLater]);

  // Asked again when the settings close: it may have been added there. An unreadable
  // answer hides the banner, the settings show the error.
  useEffect(() => {
    if (status !== "unlocked" || settingsOpen) return;
    let alive = true;
    Promise.all([client.hasRecoveryKey(), client.emailStatus()]).then(
      ([hasKey, email]) => {
        if (!alive) return;
        if (!hasKey) setMissing("key");
        else setMissing(email.available && email.address === null ? "email" : null);
        // A key lost later (password change) must be reported again.
        if (hasKey) setDismissed((d) => (d === "key" ? null : d));
      },
      () => alive && setMissing(null),
    );
    return () => {
      alive = false;
    };
  }, [client, status, settingsOpen]);

  // Same moments: after an unlock, and after a change of password or key in the settings.
  useEffect(() => {
    if (status !== "unlocked" || settingsOpen) return;
    let alive = true;
    client.oldBackupsRemain().then(
      (remain) => alive && setOldBackups(remain),
      (e: unknown) => console.error("old backups check failed", e),
    );
    return () => {
      alive = false;
    };
  }, [client, status, settingsOpen]);

  function openSettings(section: SettingsSectionId = "general") {
    setSettingsSection(section);
    setSettingsOpen(true);
  }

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
      settings: () => openSettings(),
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
        <div className={styles.vault} data-covered={settingsOpen}>
          <div className={styles.main}>
            <Sidebar onOpenSettings={() => openSettings()} onFilterSelected={focusListLater} />
            <ItemList
              onCreate={() => openSheet({ kind: "create" })}
              onOpenGenerator={() => setGeneratorOpen(true)}
              searchRef={searchRef}
              listRef={listRef}
            />
            <DetailPane
              ref={detailRef}
              onEdit={(entry) => openSheet({ kind: "edit", entry })}
              onEntryGone={focusListLater}
            />
          </div>
          {status === "unlocked" && oldBackups ? (
            <OldBackupsBanner onDismiss={() => setOldBackups(false)} />
          ) : null}
          {status === "unlocked" && missing !== null && missing !== dismissed ? (
            <RecoveryBanner
              missing={missing}
              onOpen={() => openSettings("security")}
              onDismiss={() => setDismissed(missing)}
            />
          ) : null}
        </div>
        {/* Unmounted (not just closed) once locked: the typed form leaves the DOM at once. */}
        {status === "unlocked" ? (
          <EntrySheet
            open={open}
            mode={mode}
            onClose={() => {
              setOpen(false);
              focusListLater();
            }}
            onSaved={(detail) => void onSaved(detail)}
          />
        ) : null}
        {/* Same for the generator: a generated password never outlives the session. */}
        {status === "unlocked" ? (
          <GeneratorSheet
            open={generatorOpen}
            onClose={() => {
              setGeneratorOpen(false);
              focusListLater();
            }}
          />
        ) : null}
        {/* Same for the settings: closed (and unmounted) at once when the vault locks. */}
        {status === "unlocked" ? (
          <SettingsPanel
            open={settingsOpen}
            initialSection={settingsSection}
            onClose={() => {
              setSettingsOpen(false);
              forgetPasswordChanged();
              focusListLater();
            }}
          />
        ) : null}
        {status === "unlocked" ? <BrowserRequestDialog /> : null}
      </ToastProvider>
    </div>
  );
}
