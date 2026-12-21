import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import fr from "../i18n/fr.json";
import { useClient } from "../lib/ClientContext";
import { errorMessage } from "../lib/errors";
import { passwordScore } from "../lib/strength";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import { StrengthMeter } from "../components/vault/StrengthMeter";
import styles from "./Onboarding.module.css";

const MIN_SCORE = 3;

export function Onboarding({ onCreated }: { onCreated: () => void }) {
  const client = useClient();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      onCreated();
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

  return (
    <main className={styles.screen}>
      <form className={styles.card} onSubmit={(e) => void submit(e)}>
        <div className={styles.icon} aria-hidden="true">
          <KeyRound size={28} strokeWidth={2} />
        </div>
        <h1 className={styles.title}>{fr.onboarding.title}</h1>
        <p className={styles.subtitle}>{fr.onboarding.subtitle}</p>

        <div className={styles.fields}>
          <TextField
            label={fr.onboarding.password}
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
              {fr.onboarding.strengthHint}
            </p>
          ) : null}
          <TextField
            label={fr.onboarding.confirm}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="off"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            error={mismatch ? fr.onboarding.mismatch : undefined}
          />
        </div>

        <p className={styles.warning}>{fr.onboarding.warning}</p>

        <label className={styles.check}>
          <input
            type="checkbox"
            checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)}
          />
          <span>{fr.onboarding.understood}</span>
        </label>

        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}

        <Button variant="primary" type="submit" disabled={!canCreate} className={styles.submit}>
          {fr.onboarding.create}
        </Button>
      </form>
    </main>
  );
}
