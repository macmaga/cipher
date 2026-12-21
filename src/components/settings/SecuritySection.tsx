import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { t } from "../../i18n";
import { isApiError } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { passwordScore } from "../../lib/strength";
import { useVault } from "../../store/VaultStore";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { StrengthMeter } from "../vault/StrengthMeter";
import sectionStyles from "./Section.module.css";
import styles from "./SecuritySection.module.css";

const MIN_SCORE = 3;

/**
 * Master password change. The three fields live only in this component's state: they are
 * emptied after every submit and vanish when the panel closes or the vault locks (unmount).
 */
export function SecuritySection() {
  const client = useClient();
  const { markPasswordChanged } = useVault();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  const hintId = useId();

  const score = useMemo(() => passwordScore(next), [next]);
  const tooWeak = next !== "" && score < MIN_SCORE;
  const mismatch = confirmation !== "" && confirmation !== next;
  const valid = current !== "" && next !== "" && score >= MIN_SCORE && confirmation === next;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    setDone(false);
    const [oldValue, newValue] = [current, next];
    try {
      await client.changeMasterPassword(oldValue, newValue);
      // Recorded in the store too: a lock can unmount this panel before the message shows.
      markPasswordChanged();
      setDone(true);
    } catch (err) {
      setError(isApiError(err) && err.message ? err.message : t.settings.security.genericError);
    } finally {
      setCurrent("");
      setNext("");
      setConfirmation("");
      inFlight.current = false;
      setPending(false);
    }
  }

  const field = {
    type: "password",
    spellCheck: false,
    autoCapitalize: "off",
  } as const;

  return (
    <form className={sectionStyles.section} onSubmit={(e) => void submit(e)}>
      <div className={styles.card}>
        <h4 className={styles.title}>{t.settings.security.changePassword}</h4>
        <TextField
          {...field}
          label={t.settings.security.current}
          autoComplete="current-password"
          value={current}
          onChange={(e) => {
            setDone(false);
            setCurrent(e.target.value);
          }}
        />
        <TextField
          {...field}
          label={t.settings.security.next}
          autoComplete="new-password"
          value={next}
          onChange={(e) => {
            setDone(false);
            setNext(e.target.value);
          }}
          aria-describedby={tooWeak ? hintId : undefined}
        />
        <StrengthMeter score={score} />
        {tooWeak ? (
          <p id={hintId} className={styles.hint}>
            {t.settings.security.strengthHint}
          </p>
        ) : null}
        <TextField
          {...field}
          label={t.settings.security.confirm}
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => {
            setDone(false);
            setConfirmation(e.target.value);
          }}
          error={mismatch ? t.settings.security.mismatch : undefined}
        />
        <div className={styles.actions}>
          <Button
            variant="primary"
            type="submit"
            disabled={!valid}
            aria-disabled={pending || undefined}
            aria-busy={pending}
          >
            {t.settings.security.submit}
          </Button>
        </div>
      </div>
      {error !== null ? (
        <p role="alert" className={sectionStyles.error}>
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className={styles.success}>
          {t.settings.security.success}
        </p>
      ) : null}
    </form>
  );
}
