import { useEffect, useState, type FormEvent } from "react";
import { format, t } from "../../i18n";
import type { ImportResult } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { useVault } from "../../store/VaultStore";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { TextField } from "../ui/TextField";
import { CsvCard } from "./CsvCard";
import sectionStyles from "./Section.module.css";
import styles from "./SecuritySection.module.css";
import { Hint, Messages } from "./TransferParts";
import { useAction } from "./useAction";

/** Encrypted backups, CSV import, readable export. Rust opens the file dialogs. */
export function TransferSection() {
  const client = useClient();
  // Leaving the section forgets a file chosen but not imported.
  useEffect(() => () => void client.cancelImport().catch(() => {}), [client]);
  return (
    <div className={sectionStyles.section}>
      <BackupCard />
      <CsvCard />
      <PlainExportCard />
    </div>
  );
}

const resultText = (result: ImportResult) => format(t.settings.transfer.imported, { ...result });

function BackupCard() {
  const client = useClient();
  const { refreshEntries } = useVault();
  const { pending, error, run } = useAction();
  const [done, setDone] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [password, setPassword] = useState("");

  const start = (action: () => Promise<void>) => {
    setDone(null);
    void run(action);
  };

  const exportBackup = () =>
    start(async () => {
      const name = await client.exportBackup();
      if (name !== null) setDone(format(t.settings.transfer.exported, { name }));
    });

  const choose = () =>
    start(async () => {
      const name = await client.chooseBackup();
      if (name !== null) setFileName(name);
    });

  const cancel = () => {
    setPassword("");
    setFileName(null);
    start(() => client.cancelImport());
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (password === "") return;
    start(async () => {
      try {
        const result = await client.importBackup(password);
        setFileName(null);
        setDone(resultText(result));
      } finally {
        setPassword("");
      }
      await refreshEntries();
    });
  }

  return (
    <section className={styles.card}>
      <h4 className={styles.title}>{t.settings.transfer.backupTitle}</h4>
      {fileName === null ? (
        <>
          <Hint>{t.settings.transfer.backupHint}</Hint>
          <div className={styles.actions}>
            <Button variant="secondary" disabled={pending} onClick={choose}>
              {t.settings.transfer.backupImport}
            </Button>
            <Button variant="secondary" disabled={pending} onClick={exportBackup}>
              {t.settings.transfer.backupExport}
            </Button>
          </div>
        </>
      ) : (
        <form className={styles.form} onSubmit={submit}>
          <Hint>{format(t.settings.transfer.backupChosen, { name: fileName })}</Hint>
          <TextField
            label={t.settings.transfer.backupPassword}
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className={styles.actions}>
            <Button variant="plain" disabled={pending} onClick={cancel}>
              {t.settings.transfer.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={password === "" || pending}>
              {t.settings.transfer.import}
            </Button>
          </div>
        </form>
      )}
      <Messages error={error} done={done} />
    </section>
  );
}

function PlainExportCard() {
  const client = useClient();
  const { pending, error, run } = useAction();
  const [understood, setUnderstood] = useState(false);
  const [password, setPassword] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const valid = understood && password !== "" && !pending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setDone(null);
    setConfirming(true);
  }

  function exportCsv() {
    const typed = password;
    setConfirming(false);
    setPassword("");
    setUnderstood(false);
    void run(async () => {
      const name = await client.exportCsv(typed);
      if (name !== null) setDone(format(t.settings.transfer.exported, { name }));
    });
  }

  return (
    <form className={styles.card} onSubmit={submit}>
      <h4 className={styles.title}>{t.settings.transfer.plainTitle}</h4>
      <p className={sectionStyles.error}>{t.settings.transfer.plainWarning}</p>
      <Hint>{t.settings.transfer.plainMissing}</Hint>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
        />
        <span>{t.settings.transfer.plainUnderstood}</span>
      </label>
      <TextField
        label={t.settings.transfer.plainPassword}
        type="password"
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <div className={styles.actions}>
        <Button variant="danger" type="submit" disabled={!valid}>
          {t.settings.transfer.plainExport}
        </Button>
      </div>
      <Messages error={error} done={done} />
      <ConfirmDialog
        open={confirming}
        title={t.settings.transfer.plainConfirmTitle}
        message={t.settings.transfer.plainConfirm}
        confirmLabel={t.settings.transfer.plainConfirmAction}
        danger
        onConfirm={exportCsv}
        onCancel={() => setConfirming(false)}
      />
    </form>
  );
}
