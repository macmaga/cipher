import { useEffect, useRef, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import fr from "../i18n/fr.json";
import { useClient } from "../lib/ClientContext";
import { errorMessage, retryAfter } from "../lib/errors";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import onboarding from "./Onboarding.module.css";
import styles from "./Lock.module.css";

export function Lock({ onUnlocked }: { onUnlocked: () => void }) {
  const client = useClient();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const inFlight = useRef(false);
  const fieldWrap = useRef<HTMLDivElement>(null);
  const throttled = secondsLeft > 0;

  useEffect(() => {
    if (!throttled) return;
    const id = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [throttled]);

  // Give the field focus back once the countdown releases it.
  useEffect(() => {
    if (!throttled) fieldWrap.current?.querySelector("input")?.focus();
  }, [throttled]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current || throttled || password === "") return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    setShake(false);
    const value = password;
    try {
      await client.unlockVault(value);
      setPassword("");
      onUnlocked();
    } catch (err) {
      setPassword("");
      const wait = retryAfter(err);
      if (wait !== null && wait > 0) {
        setSecondsLeft(Math.ceil(wait / 1000));
      } else {
        setShake(true);
      }
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <main className={onboarding.screen}>
      <form
        className={`${onboarding.card} ${styles.card}`}
        data-testid="lock-card"
        data-shake={shake ? "true" : undefined}
        onAnimationEnd={() => setShake(false)}
        onSubmit={(e) => void submit(e)}
      >
        <div className={onboarding.icon} aria-hidden="true">
          <KeyRound size={28} strokeWidth={2} />
        </div>
        <h1 className={onboarding.title}>{fr.lock.title}</h1>
        <p className={onboarding.subtitle}>{fr.lock.subtitle}</p>

        <div ref={fieldWrap}>
          <TextField
            label={fr.lock.password}
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            autoFocus
            value={password}
            disabled={throttled}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        {throttled ? (
          <p className={onboarding.error} aria-live="polite">
            {fr.lock.retryIn.replace("{seconds}", String(secondsLeft))}
          </p>
        ) : error ? (
          <p role="alert" className={onboarding.error}>
            {error}
          </p>
        ) : null}

        <Button
          variant="primary"
          type="submit"
          disabled={pending || throttled}
          className={onboarding.submit}
        >
          {fr.lock.unlock}
        </Button>
      </form>
    </main>
  );
}
