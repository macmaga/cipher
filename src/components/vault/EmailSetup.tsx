import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { format, t } from "../../i18n";
import type { EmailStatus } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import styles from "./EmailSetup.module.css";

interface EmailSetupProps {
  status: EmailStatus;
  refresh: () => Promise<void>;
  /** Extra button beside the main one. */
  extra?: ReactNode;
}

/** Asks for an address, then waits for its link to be opened. The parent polls the status. */
export function EmailSetup({ status, refresh, extra }: EmailSetupProps) {
  const client = useClient();
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const replacing = status.address !== null;
  const link = status.pending?.purpose === "verify" && !editing ? status.pending : null;
  const valid = address.trim() !== "" && (!replacing || password !== "");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await client.sendVerificationEmail(address.trim(), replacing ? password : null);
      await refresh();
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPassword("");
      inFlight.current = false;
      setPending(false);
    }
  }

  if (link !== null) {
    // The full address when it was just typed here: a typo must be visible.
    const shown = address.trim() || link.address;
    return (
      <div className={styles.form}>
        <p role="status" className={styles.text}>
          {format(link.expired ? t.email.expired : t.email.waiting, { address: shown })}
        </p>
        <div className={styles.actions}>
          {extra}
          <Button variant="secondary" onClick={() => setEditing(true)}>
            {t.email.again}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)}>
      <TextField
        label={t.email.address}
        type="text"
        inputMode="email"
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        value={address}
        onChange={(e) => setAddress(e.target.value)}
      />
      {replacing ? (
        <TextField
          label={t.email.current}
          type="password"
          autoComplete="current-password"
          spellCheck={false}
          autoCapitalize="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      ) : null}
      {error !== null ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      <div className={styles.actions}>
        {extra}
        <Button variant="secondary" type="submit" disabled={!valid || pending}>
          {t.email.send}
        </Button>
      </div>
    </form>
  );
}
