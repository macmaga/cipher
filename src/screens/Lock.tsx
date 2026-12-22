import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { format, t } from "../i18n";
import { useClient } from "../lib/ClientContext";
import { isApiError } from "../lib/api";
import { errorMessage, retryAfter } from "../lib/errors";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import { AppIcon } from "../components/ui/AppIcon";
import { AutoBackup } from "./AutoBackup";
import { ForgotPassword } from "./ForgotPassword";
import onboarding from "./Onboarding.module.css";
import styles from "./Lock.module.css";

/** Wrong passwords in a row before the screen offers a backup. */
const DAMAGE_OFFER_AFTER = 2;

interface LockProps {
  onUnlocked: () => void;
  /** The master password was changed just before this lock: say so once. */
  passwordChanged?: boolean;
}

export function Lock({ onUnlocked, passwordChanged = false }: LockProps) {
  const client = useClient();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [forgot, setForgot] = useState(false);
  const [reset, setReset] = useState(false);
  const [refused, setRefused] = useState(0);
  const [backup, setBackup] = useState(false);
  const lockedAfterReset = useCallback(() => {
    setForgot(false);
    setReset(true);
  }, []);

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
      if (isApiError(err) && err.code === "too_many_attempts") {
        const wait = retryAfter(err) ?? 0;
        setSecondsLeft(Math.max(1, Math.ceil(wait / 1000)));
      } else {
        if (isApiError(err) && err.code === "wrong_password") {
          setShake(true);
          setRefused((n) => n + 1);
        }
        setError(errorMessage(err));
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  if (forgot) {
    return (
      <ForgotPassword
        onBack={() => setForgot(false)}
        onLocked={lockedAfterReset}
        onDone={onUnlocked}
      />
    );
  }

  if (backup) {
    return (
      <AutoBackup
        onBack={() => setBackup(false)}
        onDone={() => {
          setBackup(false);
          setRefused(0);
          onUnlocked();
        }}
      />
    );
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
        <AppIcon className={onboarding.appIcon} />
        <h1 className={onboarding.title}>{t.lock.title}</h1>
        <p className={onboarding.subtitle}>{t.lock.subtitle}</p>
        {passwordChanged || reset ? (
          <p role="status" className={styles.notice}>
            {t.lock.passwordChanged}
          </p>
        ) : null}

        <div ref={fieldWrap}>
          <TextField
            label={t.lock.password}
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
          <>
            <span role="status" className={styles.srOnly}>
              {t.lock.tooMany}
            </span>
            <p className={onboarding.error} aria-hidden="true">
              {format(t.lock.retryIn, { seconds: secondsLeft })}
            </p>
          </>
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
          {t.lock.unlock}
        </Button>
        <Button
          variant="plain"
          className={styles.forgot}
          onClick={() => {
            setPassword("");
            setError(null);
            setForgot(true);
          }}
        >
          {t.lock.forgot}
        </Button>
        {refused >= DAMAGE_OFFER_AFTER ? (
          <Button
            variant="plain"
            className={styles.forgot}
            onClick={() => {
              setPassword("");
              setError(null);
              setBackup(true);
            }}
          >
            {t.autoBackup.offer}
          </Button>
        ) : null}
      </form>
    </main>
  );
}
