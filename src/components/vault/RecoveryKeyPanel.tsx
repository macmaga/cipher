import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Copy } from "lucide-react";
import { format, t } from "../../i18n";
import { isApiError } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import styles from "./RecoveryKeyPanel.module.css";

/** How long the button says "copied". */
const COPIED_MS = 3000;

interface RecoveryKeyPanelProps {
  /** The key just made by `beginRecoveryKey`. It lives only in the caller's state. */
  recoveryKey: string;
  onConfirmed: () => void;
}

/** Shows a new recovery key, then hides it and asks for its end: only then is it active. */
export function RecoveryKeyPanel({ recoveryKey, onConfirmed }: RecoveryKeyPanelProps) {
  const client = useClient();
  const [checking, setChecking] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Seconds before Rust clears the copied key, null before any copy. */
  const [clearAfter, setClearAfter] = useState<number | null>(null);
  const [copied, setCopied] = useState(0);
  const inFlight = useRef(false);

  useEffect(() => {
    if (copied === 0) return;
    const id = setTimeout(() => setCopied(0), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);

  async function copy() {
    setError(null);
    try {
      const { clearAfterSeconds } = await client.copyRecoveryKey();
      setClearAfter(clearAfterSeconds);
      setCopied((n) => n + 1);
    } catch (err) {
      setCopied(0);
      setClearAfter(null);
      setError(errorMessage(err));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current || typed.trim() === "") return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await client.confirmRecoveryKey(typed);
      setTyped("");
      onConfirmed();
    } catch (err) {
      const mismatch = isApiError(err) && err.code === "invalid_input";
      setError(mismatch ? t.recoveryKey.mismatch : errorMessage(err));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  if (!checking) {
    return (
      <div className={styles.panel}>
        <p className={styles.text}>{t.recoveryKey.body}</p>
        <div className={styles.keyRow}>
          <p
            className={styles.key}
            data-testid="recovery-key"
            role="group"
            aria-label={t.recoveryKey.keyLabel}
          >
            {recoveryKey}
          </p>
          <Button variant="secondary" className={styles.copy} onClick={() => void copy()}>
            {copied > 0 ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            {copied > 0 ? t.recoveryKey.copied : t.recoveryKey.copy}
          </Button>
        </div>
        {clearAfter !== null ? (
          <p role="status" className={styles.warning}>
            {format(t.recoveryKey.copyNotice, { seconds: clearAfter })}
          </p>
        ) : null}
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        <p className={styles.warning}>{t.recoveryKey.warning}</p>
        <Button
          variant="primary"
          onClick={() => {
            setError(null);
            setChecking(true);
          }}
        >
          {t.recoveryKey.written}
        </Button>
      </div>
    );
  }

  return (
    <form className={styles.panel} onSubmit={(e) => void submit(e)}>
      <p className={styles.text}>{t.recoveryKey.checkBody}</p>
      <TextField
        label={t.recoveryKey.checkLabel}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="characters"
        autoFocus
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        error={error ?? undefined}
      />
      <Button variant="primary" type="submit" disabled={pending || typed.trim() === ""}>
        {t.recoveryKey.confirm}
      </Button>
      <Button
        variant="plain"
        onClick={() => {
          setChecking(false);
          setTyped("");
          setError(null);
        }}
      >
        {t.recoveryKey.showAgain}
      </Button>
    </form>
  );
}
