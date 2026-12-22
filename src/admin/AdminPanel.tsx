import { useRef, useState } from "react";
import { KeyRound, TriangleAlert } from "lucide-react";
import { Button } from "../components/ui/Button";
import { useDialogFocus } from "../components/ui/useDialogFocus";
import type { ApiError } from "../lib/api";
import { useClient } from "../lib/ClientContext";
import { errorMessage } from "../lib/errors";
import { ForgotPassword } from "../screens/ForgotPassword";
import onboarding from "../screens/Onboarding.module.css";
import type { AdminApi } from "./adminApi";
import { s } from "./strings";
import styles from "./AdminPanel.module.css";

type LinkState = keyof typeof s.link;

interface AdminPanelProps {
  api: AdminApi;
  /** Reads everything again from Rust, as after a launch. */
  restart: () => void;
}

/** Test mode only: a badge in the title bar and its panel. Never part of a release. */
export function AdminPanel({ api, restart }: AdminPanelProps) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<ApiError[] | null>(null);
  const [link, setLink] = useState<LinkState | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, panelRef, () => setOpen(false));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const rebuild = (action: () => Promise<void>) =>
    void run(async () => {
      await action();
      restart();
    });

  const autoLock = () =>
    void run(async () => {
      if ((await client.vaultStatus()) !== "unlocked") {
        setError(s.autoLockClosed);
        return;
      }
      await api.autoLock();
      setOpen(false);
    });

  const simulateLink = (state: LinkState) =>
    void run(async () => {
      // A link is only used from the lock screen.
      await client.lockVault();
      setOpen(false);
      setLink(state);
    });

  return (
    <>
      <button type="button" className={styles.badge} onClick={() => setOpen((o) => !o)}>
        {s.open}
      </button>
      {link !== null ? (
        <LinkSimulation state={link} onBack={() => setLink(null)} onDone={restart} />
      ) : null}
      {open ? (
        <div
          ref={panelRef}
          className={styles.panel}
          role="dialog"
          aria-modal="true"
          aria-label={s.title}
          tabIndex={-1}
        >
          <p className={styles.hint}>{s.intro}</p>
          <div className={styles.row}>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run(api.openCredentials)}
            >
              {s.credentials}
            </Button>
            <Button variant="plain" onClick={() => setOpen(false)}>
              {s.close}
            </Button>
          </div>
          {busy ? (
            <p role="status" className={styles.hint}>
              {s.working}
            </p>
          ) : null}
          {error !== null ? (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          ) : null}

          <h2 className={styles.heading}>{s.vault}</h2>
          <Action
            label={s.fill}
            hint={s.fillHint}
            disabled={busy}
            onClick={() => rebuild(() => api.reset(true))}
          />
          <Action
            label={s.empty}
            hint={s.emptyHint}
            disabled={busy}
            onClick={() => rebuild(() => api.reset(false))}
          />
          <Action
            label={s.firstRun}
            hint={s.firstRunHint}
            disabled={busy}
            onClick={() => rebuild(api.firstRun)}
          />

          <h2 className={styles.heading}>{s.session}</h2>
          <Action label={s.autoLock} hint={s.autoLockHint} disabled={busy} onClick={autoLock} />

          <h2 className={styles.heading}>{s.forgot}</h2>
          <p className={styles.hint}>{s.forgotHint}</p>
          <div className={styles.row}>
            {(Object.keys(s.link) as LinkState[]).map((state) => (
              <Button
                key={state}
                variant="secondary"
                disabled={busy}
                onClick={() => simulateLink(state)}
              >
                {s.link[state]}
              </Button>
            ))}
          </div>

          <h2 className={styles.heading}>{s.errors}</h2>
          <div className={styles.row}>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run(async () => setErrors(await api.errors()))}
            >
              {s.showErrors}
            </Button>
          </div>
          {errors !== null ? (
            <ul className={styles.errors}>
              {errors.map((e) => (
                <li key={e.code}>
                  <span>{e.message}</span>
                  <code>{e.code}</code>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

interface ActionProps {
  label: string;
  hint: string;
  disabled: boolean;
  onClick: () => void;
}

function Action({ label, hint, disabled, onClick }: ActionProps) {
  return (
    <div className={styles.action}>
      <Button variant="secondary" disabled={disabled} onClick={onClick}>
        {label}
      </Button>
      <span className={styles.hint}>{hint}</span>
    </div>
  );
}

interface LinkSimulationProps {
  state: LinkState;
  onBack: () => void;
  onDone: () => void;
}

/** What opening the emailed link will show. A valid one leads to the real reset, with the key. */
function LinkSimulation({ state, onBack, onDone }: LinkSimulationProps) {
  const [accepted, setAccepted] = useState(false);
  const text = { valid: s.linkValid, expired: s.linkExpired, used: s.linkUsed }[state];
  return (
    <div className={styles.cover}>
      {accepted ? (
        <ForgotPassword onBack={onBack} onLocked={onDone} onDone={onDone} />
      ) : (
        <main className={onboarding.screen}>
          <div className={onboarding.card}>
            <div className={onboarding.icon} aria-hidden="true">
              {state === "valid" ? <KeyRound size={28} /> : <TriangleAlert size={28} />}
            </div>
            <h1 className={onboarding.title}>{s.link[state]}</h1>
            <p className={styles.simulated}>{s.linkBadge}</p>
            <p className={onboarding.subtitle}>{text}</p>
            <div className={styles.column}>
              {state === "valid" ? (
                <Button variant="primary" onClick={() => setAccepted(true)}>
                  {s.linkContinue}
                </Button>
              ) : null}
              <Button variant={state === "valid" ? "plain" : "primary"} onClick={onBack}>
                {s.linkBack}
              </Button>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
