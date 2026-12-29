import { useEffect, useState } from "react";
import { format, t } from "../../i18n";
import { isApiError, type CsvPreview, type ExportBrowser, type ImportResult } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { useVault } from "../../store/VaultStore";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import browserStyles from "./BrowsersSection.module.css";
import sectionStyles from "./Section.module.css";
import styles from "./SecuritySection.module.css";
import { Hint, Messages } from "./TransferParts";
import { useAction } from "./useAction";

/** Rejected lines listed one by one, at most. */
const SHOWN_LINES = 10;
/** Between two looks for the file of the browser. */
const LOOK_EVERY_MS = 1500;

function rejectedLines(lines: number[]) {
  const shown = lines.slice(0, SHOWN_LINES).join(", ");
  const count = lines.length - SHOWN_LINES;
  return count > 0 ? format(t.settings.transfer.csvMore, { lines: shown, count }) : shown;
}

function exportSteps(browser: ExportBrowser): string[] {
  const text = t.settings.transfer;
  const values = { name: text.browserNames[browser] };
  if (browser === "firefox") return [text.browserExportFirefox, text.browserSave];
  const action = browser === "edge" ? text.browserExportEdge : text.browserExport;
  return [format(text.browserPaste, values), format(action, values), text.browserSave];
}

/** Passwords exported by a browser or another program: found or chosen, shown, added, deleted. */
export function CsvCard() {
  const client = useClient();
  const text = t.settings.transfer;
  const { refreshEntries } = useVault();
  const { pending, error, run } = useAction();
  const [browsers, setBrowsers] = useState<ExportBrowser[]>([]);
  const [waitingFor, setWaitingFor] = useState<ExportBrowser | null>(null);
  /** Why the wait ended without a file. */
  const [waitError, setWaitError] = useState<string | null>(null);
  /** The last file read. Kept after the import, to delete it. */
  const [file, setFile] = useState<CsvPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removed, setRemoved] = useState(false);

  useEffect(() => {
    // Without them, a file can still be chosen.
    client.exportBrowsers().then(setBrowsers, () => {});
  }, [client]);

  function show(next: CsvPreview | null) {
    setWaitingFor(null);
    setWaitError(null);
    setResult(null);
    setRemoved(false);
    setFile(next);
  }

  useEffect(() => {
    if (waitingFor === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const later = () => {
      timer = setTimeout(() => {
        client.findBrowserExport().then(
          (found) => {
            if (stopped) return;
            if (found === null) later();
            else show(found);
          },
          (e: unknown) => {
            if (stopped) return;
            setWaitingFor(null);
            const over = isApiError(e) && e.code === "not_found";
            setWaitError(over ? t.settings.transfer.browserLate : errorMessage(e));
          },
        );
      }, LOOK_EVERY_MS);
    };
    later();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [client, waitingFor]);

  const open = (browser: ExportBrowser) =>
    void run(async () => {
      show(null);
      await client.openBrowserExport(browser);
      setWaitingFor(browser);
    });

  const choose = () =>
    void run(async () => {
      const chosen = await client.chooseCsv();
      if (chosen !== null) show(chosen);
    });

  const importCsv = () =>
    void run(async () => {
      setResult(await client.importCsv());
      await refreshEntries();
    });

  const cancel = () => {
    show(null);
    void run(() => client.cancelImport());
  };

  const remove = () => {
    setRemoving(false);
    void run(async () => {
      await client.deleteImportFile();
      show(null);
      setRemoved(true);
    });
  };

  const previewed = file !== null && result === null;
  const spent = file !== null && (result !== null || file.newEntries === 0);
  const chooseButton = (
    <Button variant="secondary" disabled={pending} onClick={choose}>
      {text.csvChoose}
    </Button>
  );
  const cancelButton = (
    <Button variant="plain" disabled={pending} onClick={cancel}>
      {text.cancel}
    </Button>
  );

  return (
    <section className={styles.card}>
      <h4 className={styles.title}>{text.csvTitle}</h4>
      {previewed ? (
        <>
          <p role="status" className={styles.hint}>
            {format(text.csvPreview, {
              name: file.fileName,
              source: text.sources[file.source],
              added: file.newEntries,
              known: file.duplicates,
            })}
          </p>
          {file.rejected.length > 0 ? (
            <p className={sectionStyles.error}>
              {format(text.csvRejected, { lines: rejectedLines(file.rejected) })}
            </p>
          ) : null}
          <div className={styles.actions}>
            {cancelButton}
            <Button
              variant="primary"
              disabled={pending || file.newEntries === 0}
              onClick={importCsv}
            >
              {text.import}
            </Button>
          </div>
        </>
      ) : waitingFor !== null ? (
        <>
          <ol className={browserStyles.steps}>
            {exportSteps(waitingFor).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p role="status" className={styles.hint}>
            {text.browserWaiting}
          </p>
          <div className={styles.actions}>
            {cancelButton}
            {chooseButton}
            <Button variant="secondary" disabled={pending} onClick={() => open(waitingFor)}>
              {format(text.browserAgain, { name: text.browserNames[waitingFor] })}
            </Button>
          </div>
        </>
      ) : (
        <>
          {browsers.length > 0 ? (
            <>
              <Hint>{text.browserHint}</Hint>
              <div className={styles.actions}>
                {browsers.map((browser) => (
                  <Button
                    key={browser}
                    variant="secondary"
                    disabled={pending}
                    onClick={() => open(browser)}
                  >
                    {text.browserNames[browser]}
                  </Button>
                ))}
              </div>
            </>
          ) : null}
          <Hint>{browsers.length > 0 ? text.csvOther : text.csvHint}</Hint>
          <div className={styles.actions}>{chooseButton}</div>
        </>
      )}
      <Messages
        error={error ?? waitError}
        done={
          removed ? text.csvRemoved : result !== null ? format(text.imported, { ...result }) : null
        }
      />
      {spent ? (
        <>
          <p className={sectionStyles.error}>{text.csvDelete}</p>
          <div className={styles.actions}>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => void run(() => client.openImportFolder())}
            >
              {text.csvFolder}
            </Button>
            <Button variant="danger" disabled={pending} onClick={() => setRemoving(true)}>
              {text.csvRemove}
            </Button>
          </div>
        </>
      ) : null}
      <ConfirmDialog
        open={removing}
        title={format(text.csvRemoveTitle, { name: file?.fileName ?? "" })}
        message={
          file !== null && file.rejected.length > 0
            ? format(text.csvRemoveRejected, { lines: rejectedLines(file.rejected) })
            : text.csvRemoveMessage
        }
        confirmLabel={text.csvRemoveAction}
        danger
        onConfirm={remove}
        onCancel={() => setRemoving(false)}
      />
    </section>
  );
}
