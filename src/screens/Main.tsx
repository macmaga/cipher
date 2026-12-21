import { useState } from "react";
import type { EntryDetail } from "../lib/api";
import { DetailPane } from "../components/layout/DetailPane";
import { ItemList } from "../components/layout/ItemList";
import { Sidebar } from "../components/layout/Sidebar";
import { EntrySheet, type EntrySheetMode } from "../components/vault/EntrySheet";
import { useVault } from "../store/VaultStore";
import styles from "./Main.module.css";

/** Unlocked vault: sidebar | list | detail, plus the create/edit sheet. */
export function Main() {
  const { status, refreshEntries, select } = useVault();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<EntrySheetMode>({ kind: "create" });

  function openSheet(next: EntrySheetMode) {
    setMode(next);
    setOpen(true);
  }

  async function onSaved(detail: EntryDetail) {
    try {
      await refreshEntries();
      select(detail.id);
    } catch (e) {
      console.error("refresh after save failed", e);
    }
  }

  return (
    <div className={styles.main}>
      <Sidebar />
      <ItemList onCreate={() => openSheet({ kind: "create" })} />
      <DetailPane onEdit={(entry) => openSheet({ kind: "edit", entry })} />
      {/* Unmounted (not just closed) once locked: the typed form leaves the DOM at once. */}
      {status === "unlocked" ? (
        <EntrySheet
          open={open}
          mode={mode}
          onClose={() => setOpen(false)}
          onSaved={(detail) => void onSaved(detail)}
        />
      ) : null}
    </div>
  );
}
