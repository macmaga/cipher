import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { KeyRound, Mail } from "lucide-react";
import { t } from "../i18n";
import { useClient } from "../lib/ClientContext";
import { errorMessage } from "../lib/errors";
import { passwordScore } from "../lib/strength";
import { useEmailStatus } from "../lib/useEmailStatus";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import { EmailSetup } from "../components/vault/EmailSetup";
import { RecoveryKeyPanel } from "../components/vault/RecoveryKeyPanel";
import { StrengthMeter } from "../components/vault/StrengthMeter";
import { OpenBackup } from "./OpenBackup";
import styles from "./Onboarding.module.css";

const MIN_SCORE = 3;

export function Onboarding({ onCreated }: { onCreated: () => void }) {
  const client = useClient();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Set once the vault exists: the key step replaces the form. */
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [keyDone, setKeyDone] = useState(false);
  const [openingBackup, setOpeningBackup] = useState(false);

  const inFlight = useRef(false);
  const hintId = useId();
  const score = useMemo(() => passwordScore(password), [password]);
  const tooWeak = password !== "" && score < MIN_SCORE;
  const mismatch = confirmation !== "" && confirmation !== password;
  const canCreate =
    !pending && score >= MIN_SCORE && password === confirmation && password !== "" && understood;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canCreate || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    const value = password;
    try {
      await client.createVault(value);
      setPassword("");
      setConfirmation("");
      try {
        setRecoveryKey(await client.beginRecoveryKey(null));
      } catch {
        // The vault exists: open it, the vault screen says that a key is missing.
        onCreated();
      }
    } catch (err) {
      setPassword("");
      setConfirmation("");
      setUnderstood(false);
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  if (openingBackup) {
    return <OpenBackup onBack={() => setOpeningBackup(false)} onOpened={onCreated} />;
  }

  if (keyDone) return <EmailStep onDone={onCreated} />;

  if (recoveryKey !== null) {
    return (
      <main className={styles.screen}>
        <div className={styles.card}>
          <div className={styles.icon} aria-hidden="true">
            <KeyRound size={28} strokeWidth={2} />
          </div>
          <h1 className={`${styles.title} ${styles.titleSpaced}`}>{t.recoveryKey.title}</h1>
          <RecoveryKeyPanel recoveryKey={recoveryKey} onConfirmed={() => setKeyDone(true)} />
        </div>
      </main>
    );
  }

  return (
    <main className={styles.screen}>
      <form className={styles.card} onSubmit={(e) => void submit(e)}>
        <div className={styles.icon} aria-hidden="true">
          <KeyRound size={28} strokeWidth={2} />
        </div>
        <h1 className={styles.title}>{t.onboarding.title}</h1>
        <p className={styles.subtitle}>{t.onboarding.subtitle}</p>

        <div className={styles.fields}>
          <TextField
            label={t.onboarding.password}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={tooWeak ? hintId : undefined}
          />
          <StrengthMeter score={score} />
          {tooWeak ? (
            <p id={hintId} className={styles.hint}>
              {t.onboarding.strengthHint}
            </p>
          ) : null}
          <TextField
            label={t.onboarding.confirm}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="off"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            error={mismatch ? t.onboarding.mismatch : undefined}
          />
        </div>

        <p className={styles.warning}>{t.onboarding.warning}</p>

        <label className={styles.check}>
          <input
            type="checkbox"
            checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)}
          />
          <span>{t.onboarding.understood}</span>
        </label>

        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}

        <Button variant="primary" type="submit" disabled={!canCreate} className={styles.submit}>
          {t.onboarding.create}
        </Button>
        <Button
          variant="plain"
          disabled={pending}
          className={styles.submit}
          onClick={() => {
            setPassword("");
            setConfirmation("");
            setOpeningBackup(true);
          }}
        >
          {t.onboarding.haveBackup}
        </Button>
      </form>
    </main>
  );
}

/** Last step: an address for the reset emails. Skipped when this build sends none. */
function EmailStep({ onDone }: { onDone: () => void }) {
  const { status, refresh } = useEmailStatus();
  const finished = status !== null && (!status.available || status.address !== null);
  useEffect(() => {
    if (finished) onDone();
  }, [finished, onDone]);
  if (status === null || finished) return <main className={styles.screen} aria-busy />;
  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <div className={styles.icon} aria-hidden="true">
          <Mail size={28} strokeWidth={2} />
        </div>
        <h1 className={styles.title}>{t.email.title}</h1>
        <p className={styles.subtitle}>{t.email.intro}</p>
        <EmailSetup
          status={status}
          refresh={refresh}
          extra={
            <Button variant="plain" onClick={onDone}>
              {t.email.later}
            </Button>
          }
        />
      </div>
    </main>
  );
}
