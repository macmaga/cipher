import { useEffect, useRef, useState, type FormEvent } from "react";
import { FolderOpen } from "lucide-react";
import { format, t } from "../i18n";
import { useClient } from "../lib/ClientContext";
import { errorMessage } from "../lib/errors";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import styles from "./Onboarding.module.css";

interface OpenBackupProps {
  onBack: () => void;
  onOpened: () => void;
}

/** First launch on a new computer: an encrypted backup becomes the vault. */
export function OpenBackup({ onBack, onOpened }: OpenBackupProps) {
  const client = useClient();
  const [fileName, setFileName] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  // Leaving forgets the chosen file.
  useEffect(() => () => void client.cancelImport().catch(() => {}), [client]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPassword("");
      inFlight.current = false;
      setPending(false);
    }
  }

  const choose = () =>
    run(async () => {
      const name = await client.chooseBackup();
      if (name !== null) setFileName(name);
    });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (password === "") return;
    void run(async () => {
      await client.openBackup(password);
      onOpened();
    });
  }

  return (
    <main className={styles.screen}>
      <form className={styles.card} onSubmit={submit}>
        <div className={styles.icon} aria-hidden="true">
          <FolderOpen size={28} strokeWidth={2} />
        </div>
        <h1 className={styles.title}>{t.openBackup.title}</h1>
        <p className={styles.subtitle}>
          {fileName === null ? t.openBackup.body : format(t.openBackup.chosen, { name: fileName })}
        </p>
        {fileName !== null ? (
          <div className={styles.fields}>
            <TextField
              label={t.openBackup.password}
              type="password"
              autoComplete="current-password"
              spellCheck={false}
              autoCapitalize="off"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        ) : null}
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        {fileName !== null ? (
          <Button
            variant="primary"
            type="submit"
            disabled={password === "" || pending}
            className={styles.submit}
          >
            {t.openBackup.open}
          </Button>
        ) : null}
        <Button
          variant={fileName === null ? "primary" : "secondary"}
          disabled={pending}
          className={styles.submit}
          onClick={() => void choose()}
        >
          {t.openBackup.choose}
        </Button>
        <Button variant="plain" disabled={pending} className={styles.submit} onClick={onBack}>
          {t.openBackup.back}
        </Button>
      </form>
    </main>
  );
}
