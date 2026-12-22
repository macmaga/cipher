import { useRef, useState } from "react";
import { KeyRound, TriangleAlert } from "lucide-react";
import { Button } from "../components/ui/Button";
import { useDialogFocus } from "../components/ui/useDialogFocus";
import { useClient } from "../lib/ClientContext";
import { isApiError, type ApiError } from "../lib/api";
import { errorMessage } from "../lib/errors";
import onboarding from "../screens/Onboarding.module.css";
import type { AdminApi, LinkPage, Mail } from "./adminApi";
import { s } from "./strings";
import styles from "./AdminPanel.module.css";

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
  const [mails, setMails] = useState<Mail[]>([]);
  const [down, setDown] = useState(false);
  const [page, setPage] = useState<{ link: string; state: LinkPage } | null>(null);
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

  const ageOutage = () =>
    void run(() =>
      api.ageOutage().catch((e: unknown) => {
        if (!isApiError(e) || e.code !== "invalid_input") throw e;
        setError(s.noOutage);
      }),
    );

  const readMails = () => run(async () => setMails(await api.mailbox()));

  const openLink = (link: string, confirm: boolean) =>
    void run(async () => {
      setPage({ link, state: await api.openLink(link, confirm) });
      setOpen(false);
    });

  function toggle() {
    setOpen(!open);
    if (!open) void readMails();
  }

  return (
    <>
      <button type="button" className={styles.badge} onClick={toggle}>
        {s.open}
      </button>
      {page !== null ? (
        <WebPage
          state={page.state}
          onConfirm={() => openLink(page.link, true)}
          onBack={() => setPage(null)}
        />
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
          <Action
            label={s.damage}
            hint={s.damageHint}
            disabled={busy}
            onClick={() => rebuild(api.damage)}
          />

          <h2 className={styles.heading}>{s.session}</h2>
          <Action label={s.autoLock} hint={s.autoLockHint} disabled={busy} onClick={autoLock} />

          <h2 className={styles.heading}>{s.mail}</h2>
          <p className={styles.hint}>{s.mailHint}</p>
          <div className={styles.row}>
            <Button variant="secondary" disabled={busy} onClick={() => void readMails()}>
              {s.mailRefresh}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void run(api.expireLinks)}>
              {s.mailExpire}
            </Button>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={down}
                onChange={(e) => {
                  const next = e.target.checked;
                  void run(async () => {
                    await api.mailDown(next);
                    setDown(next);
                  });
                }}
              />
              {s.mailDown}
            </label>
            <Button variant="secondary" disabled={busy} onClick={ageOutage}>
              {s.ageOutage}
            </Button>
          </div>
          {mails.length === 0 ? <p className={styles.hint}>{s.mailEmpty}</p> : null}
          {mails.map((mail) => (
            <article key={mail.link} className={styles.mail} aria-label={mail.subject}>
              <p className={styles.hint}>
                {s.mailFrom} : {mail.from}
                <br />
                {s.mailTo} : {mail.to}
              </p>
              <h3 className={styles.heading}>{mail.subject}</h3>
              <p className={styles.mailBody}>{mail.body}</p>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => openLink(mail.link, false)}
              >
                {s.mailOpen}
              </Button>
            </article>
          ))}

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

interface WebPageProps {
  state: LinkPage;
  onConfirm: () => void;
  onBack: () => void;
}

/** What the browser will show behind an emailed link. */
function WebPage({ state, onConfirm, onBack }: WebPageProps) {
  const text = s.page[state];
  const good = state === "valid" || state === "confirmed";
  return (
    <div className={styles.cover}>
      <main className={onboarding.screen}>
        <div className={onboarding.card}>
          <div className={onboarding.icon} aria-hidden="true">
            {good ? <KeyRound size={28} /> : <TriangleAlert size={28} />}
          </div>
          <h1 className={onboarding.title}>{text.title}</h1>
          <p className={styles.simulated}>{s.pageBadge}</p>
          <p className={onboarding.subtitle}>{text.text}</p>
          <div className={styles.column}>
            {state === "valid" ? (
              <Button variant="primary" onClick={onConfirm}>
                {s.pageConfirm}
              </Button>
            ) : null}
            <Button variant={state === "valid" ? "plain" : "primary"} onClick={onBack}>
              {s.pageBack}
            </Button>
          </div>
        </div>
      </main>
    </div>
  );
}
