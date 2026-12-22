import { useEffect, useRef, useState, type FormEvent } from "react";
import { t } from "../../i18n";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { RecoveryKeyPanel } from "../vault/RecoveryKeyPanel";
import sectionStyles from "./Section.module.css";
import styles from "./SecuritySection.module.css";

interface RecoveryCardProps {
  /** Key made right after a master password change (which retired the previous one). */
  keyAfterChange: string | null;
  onKeyAfterChangeDone: () => void;
}

/** Adds or replaces the recovery key; the master password is asked again. */
export function RecoveryCard({ keyAfterChange, onKeyAfterChangeDone }: RecoveryCardProps) {
  const client = useClient();
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [ownKey, setOwnKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  // A password change makes Rust forget any key being confirmed here: its own wins.
  const shownKey = keyAfterChange ?? ownKey;

  useEffect(() => {
    let alive = true;
    client.hasRecoveryKey().then(
      (has) => alive && setHasKey(has),
      () => alive && setError(t.settings.security.recovery.loadError),
    );
    return () => {
      alive = false;
    };
  }, [client, keyAfterChange]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password === "" || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    setDone(false);
    try {
      setOwnKey(await client.beginRecoveryKey(password));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPassword("");
      inFlight.current = false;
      setPending(false);
    }
  }

  const text = t.settings.security.recovery;
  return (
    <div className={styles.card}>
      <h4 className={styles.title}>{text.title}</h4>
      {shownKey !== null ? (
        <>
          {keyAfterChange !== null ? <p className={styles.hint}>{text.afterChange}</p> : null}
          <RecoveryKeyPanel
            key={shownKey}
            recoveryKey={shownKey}
            onConfirmed={() => {
              setOwnKey(null);
              onKeyAfterChangeDone();
              setHasKey(true);
              setDone(true);
            }}
          />
        </>
      ) : (
        <form className={styles.form} onSubmit={(e) => void submit(e)}>
          {hasKey !== null ? (
            <p className={styles.hint}>{hasKey ? text.present : text.absent}</p>
          ) : null}
          <TextField
            label={text.current}
            type="password"
            autoComplete="current-password"
            spellCheck={false}
            autoCapitalize="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className={styles.actions}>
            <Button variant="secondary" type="submit" disabled={password === "" || pending}>
              {hasKey ? text.replace : text.create}
            </Button>
          </div>
        </form>
      )}
      {error !== null ? (
        <p role="alert" className={sectionStyles.error}>
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className={styles.success}>
          {text.done}
        </p>
      ) : null}
    </div>
  );
}
