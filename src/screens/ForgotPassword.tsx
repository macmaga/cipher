import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { KeyRound, TriangleAlert } from "lucide-react";
import { format, intlLocale, t } from "../i18n";
import { useClient } from "../lib/ClientContext";
import { isApiError, type EmailStatus } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useEmailStatus } from "../lib/useEmailStatus";
import { passwordScore } from "../lib/strength";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import { RecoveryKeyPanel } from "../components/vault/RecoveryKeyPanel";
import { StrengthMeter } from "../components/vault/StrengthMeter";
import onboarding from "./Onboarding.module.css";
import styles from "./ForgotPassword.module.css";

const MIN_SCORE = 3;

interface ForgotPasswordProps {
  onBack: () => void;
  /** The password was reset, then the vault locked before the new key was confirmed. */
  onLocked: () => void;
  /** The vault is open again, or was set aside: the app must read its status. */
  onDone: () => void;
}

/** Lock screen, password forgotten: reset with the recovery key, or start an empty vault. */
export function ForgotPassword({ onBack, onLocked, onDone }: ForgotPasswordProps) {
  const client = useClient();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [erasing, setErasing] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  // While Rust resets the password, leaving would lose the new key and the open session.
  const [resetting, setResetting] = useState(false);
  const wasReset = useRef(false);
  const { status: email, refresh: refreshEmail } = useEmailStatus();
  const needsLink =
    email !== null && email.address !== null && !email.resetConfirmed && !email.keyAlone;

  useEffect(() => {
    let alive = true;
    client.hasRecoveryKey().then(
      (has) => alive && setAvailable(has),
      // Unknown: offer the form, Rust decides.
      () => alive && setAvailable(true),
    );
    return () => {
      alive = false;
    };
  }, [client]);

  // An auto-lock while the new key is on screen: hide it, it was never activated.
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;
    // The event also comes when the vault was locked already: nothing to say then.
    const onEvent = () => {
      if (wasReset.current) onLocked();
    };
    client.onVaultLocked(onEvent).then(
      (fn) => {
        if (alive) unlisten = fn;
        else fn();
      },
      () => {},
    );
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [client, onLocked]);

  let content;
  if (newKey !== null) {
    content = (
      <>
        <h1 className={`${onboarding.title} ${onboarding.titleSpaced}`}>{t.recoveryKey.title}</h1>
        <RecoveryKeyPanel recoveryKey={newKey} onConfirmed={onDone} />
      </>
    );
  } else if (erasing) {
    content = <EraseForm onBack={() => setErasing(false)} onDone={onDone} />;
  } else {
    content = (
      <>
        <h1 className={onboarding.title}>{t.forgot.title}</h1>
        {available === false ? (
          <p className={onboarding.subtitle}>{t.forgot.unavailable}</p>
        ) : (
          <>
            {needsLink ? null : <p className={onboarding.subtitle}>{t.forgot.subtitle}</p>}
            {email?.resetConfirmed || email?.keyAlone ? (
              <p role="status" className={styles.kept}>
                {email.resetConfirmed ? t.email.resetConfirmed : t.email.keyAlone}
              </p>
            ) : null}
            {available && email !== null && needsLink ? (
              <LinkStep status={email} refresh={refreshEmail} />
            ) : null}
            {available && email !== null && !needsLink ? (
              <ResetForm
                onLinkNeeded={refreshEmail}
                onPending={setResetting}
                onReset={() => (wasReset.current = true)}
                onNewKey={setNewKey}
                onDone={onDone}
              />
            ) : null}
          </>
        )}
        <div className={styles.links}>
          <Button variant="plain" disabled={resetting} onClick={onBack}>
            {t.forgot.back}
          </Button>
          <Button variant="plain" disabled={resetting} onClick={() => setErasing(true)}>
            {t.forgot.noKey}
          </Button>
        </div>
      </>
    );
  }

  return (
    <main className={onboarding.screen}>
      <div className={onboarding.card}>
        <div className={onboarding.icon} aria-hidden="true">
          {erasing ? <TriangleAlert size={28} /> : <KeyRound size={28} strokeWidth={2} />}
        </div>
        {content}
      </div>
    </main>
  );
}

const dateTime = (ms: number) =>
  new Intl.DateTimeFormat(intlLocale(), { dateStyle: "long", timeStyle: "short" }).format(ms);

/** First step when an address is registered: the emailed link. */
function LinkStep({ status, refresh }: { status: EmailStatus; refresh: () => Promise<void> }) {
  const client = useClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = status.pending?.purpose === "reset" ? status.pending : null;
  const text =
    link === null ? t.email.resetIntro : link.expired ? t.email.expired : t.email.waiting;
  const { keyAloneAt } = status;

  async function send() {
    setPending(true);
    setError(null);
    try {
      await client.sendResetEmail();
    } catch (err) {
      setError(errorMessage(err));
    }
    try {
      // After a failure too: a long outage leads to the key alone.
      await refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p role="status" className={onboarding.subtitle}>
        {keyAloneAt !== null
          ? format(t.email.outage, { date: dateTime(keyAloneAt) })
          : format(text, { address: status.address ?? "" })}
      </p>
      {error !== null ? (
        <p role="alert" className={onboarding.error}>
          {error}
        </p>
      ) : null}
      <Button
        variant={link === null || link.expired ? "primary" : "secondary"}
        className={onboarding.submit}
        disabled={pending}
        onClick={() => void send()}
      >
        {link === null ? t.email.send : t.email.resend}
      </Button>
    </>
  );
}

function ResetForm({
  onLinkNeeded,
  onPending,
  onReset,
  onNewKey,
  onDone,
}: {
  /** The confirmed link is too old: back to the first step. */
  onLinkNeeded: () => Promise<void>;
  onPending: (pending: boolean) => void;
  onReset: () => void;
  onNewKey: (key: string) => void;
  onDone: () => void;
}) {
  const client = useClient();
  const [key, setKey] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const hintId = useId();
  const score = useMemo(() => passwordScore(next), [next]);
  const tooWeak = next !== "" && score < MIN_SCORE;
  const mismatch = confirmation !== "" && confirmation !== next;
  const valid = key.trim() !== "" && score >= MIN_SCORE && next !== "" && confirmation === next;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    onPending(true);
    setError(null);
    try {
      await client.recoverVault(key, next);
      onReset();
    } catch (err) {
      // The key stays: one mistyped character should not mean typing 32 again.
      setError(errorMessage(err));
      inFlight.current = false;
      setPending(false);
      onPending(false);
      if (isApiError(err) && err.code === "email_link_required") void onLinkNeeded();
      return;
    } finally {
      setNext("");
      setConfirmation("");
    }
    setKey("");
    try {
      onNewKey(await client.beginRecoveryKey(null));
    } catch {
      // The password is reset; the vault screen says that a key is missing.
      onDone();
    }
  }

  const field = { type: "password", autoComplete: "new-password", spellCheck: false } as const;
  return (
    <form onSubmit={(e) => void submit(e)}>
      <div className={onboarding.fields}>
        <TextField
          label={t.forgot.key}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="characters"
          autoFocus
          placeholder="XXXX-XXXX-XXXX-XXXX-…"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <TextField
          {...field}
          label={t.forgot.next}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-describedby={tooWeak ? hintId : undefined}
        />
        <StrengthMeter score={score} />
        {tooWeak ? (
          <p id={hintId} className={onboarding.hint}>
            {t.onboarding.strengthHint}
          </p>
        ) : null}
        <TextField
          {...field}
          label={t.forgot.confirm}
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          error={mismatch ? t.onboarding.mismatch : undefined}
        />
      </div>
      {error !== null ? (
        <p role="alert" className={onboarding.error}>
          {error}
        </p>
      ) : null}
      <Button
        variant="primary"
        type="submit"
        disabled={!valid || pending}
        className={onboarding.submit}
      >
        {t.forgot.submit}
      </Button>
    </form>
  );
}

function EraseForm({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const client = useClient();
  const [understood, setUnderstood] = useState(false);
  const [word, setWord] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const valid = understood && word.trim() === t.forgot.erase.word;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await client.archiveVault();
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <h1 className={onboarding.title}>{t.forgot.erase.title}</h1>
      <p className={onboarding.warning}>{t.forgot.erase.warning}</p>
      <p className={styles.kept}>{t.forgot.erase.kept}</p>
      <div className={onboarding.fields}>
        <label className={onboarding.check}>
          <input
            type="checkbox"
            checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)}
          />
          <span>{t.forgot.erase.understood}</span>
        </label>
        <TextField
          label={format(t.forgot.erase.typeLabel, { word: t.forgot.erase.word })}
          autoComplete="off"
          spellCheck={false}
          value={word}
          onChange={(e) => setWord(e.target.value)}
        />
      </div>
      {error !== null ? (
        <p role="alert" className={onboarding.error}>
          {error}
        </p>
      ) : null}
      <Button
        variant="danger"
        type="submit"
        disabled={!valid || pending}
        className={onboarding.submit}
      >
        {t.forgot.erase.submit}
      </Button>
      <div className={styles.links}>
        <Button variant="plain" onClick={onBack}>
          {t.forgot.back}
        </Button>
      </div>
    </form>
  );
}
