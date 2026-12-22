import { useRef, useState, type FormEvent } from "react";
import { History } from "lucide-react";
import { format, intlLocale, t } from "../i18n";
import { useClient } from "../lib/ClientContext";
import { errorMessage } from "../lib/errors";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import styles from "./Onboarding.module.css";

interface AutoBackupProps {
  onBack: () => void;
  /** A vault is open: the app must read its status. */
  onDone: () => void;
}

/** The vault refuses a password the user is sure of: open the latest automatic backup instead. */
export function AutoBackup({ onBack, onDone }: AutoBackupProps) {
  const client = useClient();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const inFlight = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current || password === "") return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const saved = await client.openAutomaticBackup(password);
      if (saved === null) onDone();
      else setSavedAt(saved);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPassword("");
      inFlight.current = false;
      setPending(false);
    }
  }

  const icon = (
    <div className={styles.icon} aria-hidden="true">
      <History size={28} strokeWidth={2} />
    </div>
  );

  if (savedAt !== null) {
    const date = new Intl.DateTimeFormat(intlLocale(), {
      dateStyle: "long",
      timeStyle: "short",
    }).format(savedAt);
    return (
      <main className={styles.screen}>
        <div className={styles.card}>
          {icon}
          <h1 className={styles.title}>{t.autoBackup.done}</h1>
          <p role="status" className={styles.subtitle}>
            {format(t.autoBackup.doneBody, { date })}
          </p>
          <Button variant="primary" autoFocus className={styles.submit} onClick={onDone}>
            {t.autoBackup.continue}
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.screen}>
      <form className={styles.card} onSubmit={(e) => void submit(e)}>
        {icon}
        <h1 className={styles.title}>{t.autoBackup.title}</h1>
        <p className={styles.subtitle}>{t.autoBackup.body}</p>
        <p className={styles.subtitle}>{t.autoBackup.kept}</p>
        <TextField
          label={t.lock.password}
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        <Button
          variant="primary"
          type="submit"
          disabled={pending || password === ""}
          className={styles.submit}
        >
          {t.autoBackup.open}
        </Button>
        <Button variant="plain" disabled={pending} className={styles.submit} onClick={onBack}>
          {t.autoBackup.back}
        </Button>
      </form>
    </main>
  );
}
