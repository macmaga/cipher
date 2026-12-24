import { useCallback, useEffect, useState } from "react";
import { format, intlLocale, t } from "../../i18n";
import type { BrowserStatus, LinkedBrowser } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { useBrowserRequests } from "../../lib/useBrowserRequests";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import styles from "./BrowsersSection.module.css";
import controls from "./controls.module.css";
import { SettingRow, SettingsGroup, SwitchControl } from "./controls";
import sectionStyles from "./Section.module.css";
import cardStyles from "./SecuritySection.module.css";
import { useAction } from "./useAction";

const formatDate = (ms: number) =>
  new Intl.DateTimeFormat(intlLocale(), { dateStyle: "long" }).format(ms);

/** Filling passwords in the browser: the option, the extension, the linked browsers. */
export function BrowsersSection() {
  const client = useClient();
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { pending, error, run } = useAction();

  const load = useCallback(() => {
    client.browserStatus().then(
      (next) => {
        setStatus(next);
        setLoadError(null);
      },
      (e: unknown) => setLoadError(errorMessage(e)),
    );
  }, [client]);
  useEffect(load, [load]);
  // A browser may be linked while this is on screen.
  useBrowserRequests(load);

  async function change(enabled: boolean) {
    try {
      setStatus(await client.setBrowserFill(enabled));
    } catch (e) {
      // Shows what is really on.
      load();
      throw e;
    }
  }

  const text = t.settings.browsers;
  const shownError = error ?? loadError;
  return (
    <div className={sectionStyles.section}>
      {status !== null ? (
        <SettingsGroup>
          <SettingRow label={text.option} hint={text.optionHint}>
            {(id) => (
              <SwitchControl
                id={id}
                checked={status.enabled}
                onChange={(enabled) => void run(() => change(enabled))}
              />
            )}
          </SettingRow>
        </SettingsGroup>
      ) : null}
      {shownError !== null ? (
        <p role="alert" className={sectionStyles.error}>
          {shownError}
        </p>
      ) : null}
      {status?.enabled ? (
        <>
          <InstallCard
            title={text.installTitle}
            steps={text.installSteps}
            action={text.openFolder}
            disabled={pending}
            onAction={() => void run(() => client.openExtensionFolder())}
          />
          <InstallCard
            title={text.firefoxTitle}
            steps={text.firefoxSteps}
            action={text.openPage}
            disabled={pending}
            onAction={() => void run(() => client.openSourcePage())}
          />
          <LinkedBrowsers
            browsers={status.browsers}
            disabled={pending}
            onRemove={(id) => void run(async () => setStatus(await client.unlinkBrowser(id)))}
          />
        </>
      ) : null}
    </div>
  );
}

interface InstallCardProps {
  title: string;
  steps: string[];
  action: string;
  disabled: boolean;
  onAction: () => void;
}

function InstallCard({ title, steps, action, disabled, onAction }: InstallCardProps) {
  return (
    <section className={cardStyles.card}>
      <h4 className={cardStyles.title}>{title}</h4>
      <ol className={styles.steps}>
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className={cardStyles.actions}>
        <Button variant="secondary" disabled={disabled} onClick={onAction}>
          {action}
        </Button>
      </div>
    </section>
  );
}

interface LinkedBrowsersProps {
  browsers: LinkedBrowser[];
  disabled: boolean;
  onRemove: (id: string) => void;
}

function LinkedBrowsers({ browsers, disabled, onRemove }: LinkedBrowsersProps) {
  const text = t.settings.browsers;
  const [removing, setRemoving] = useState<LinkedBrowser | null>(null);
  const [confirming, setConfirming] = useState(false);
  return (
    <section className={cardStyles.card}>
      <h4 className={cardStyles.title}>{text.linkedTitle}</h4>
      {browsers.length === 0 ? (
        <p className={cardStyles.hint}>{text.none}</p>
      ) : (
        <ul className={sectionStyles.plainList} aria-label={text.linkedTitle}>
          {browsers.map((browser) => (
            <li key={browser.id} className={`${controls.row} ${styles.browser}`}>
              <div className={controls.text}>
                <span className={controls.label}>{browser.name}</span>
                <span className={controls.hint}>
                  {format(text.linkedAt, { date: formatDate(browser.linkedAt) })}
                </span>
              </div>
              <Button
                variant="secondary"
                disabled={disabled}
                aria-label={format(text.removeNamed, { name: browser.name })}
                onClick={() => {
                  setRemoving(browser);
                  setConfirming(true);
                }}
              >
                {text.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirming}
        title={format(text.removeTitle, { name: removing?.name ?? "" })}
        message={text.removeMessage}
        confirmLabel={text.remove}
        danger
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          if (removing !== null) onRemove(removing.id);
        }}
      />
    </section>
  );
}
