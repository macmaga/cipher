import { useCallback, useEffect, useId, useRef, useState } from "react";
import { format, t } from "../../i18n";
import type { BrowserRequest } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { useBrowserRequests } from "../../lib/useBrowserRequests";
import { useVault } from "../../store/VaultStore";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { useToast } from "../ui/Toast";
import styles from "./BrowserRequestDialog.module.css";

/** Questions from a browser, one at a time. Mounted only while the vault is unlocked. */
export function BrowserRequestDialog() {
  const client = useClient();
  const { refreshEntries } = useVault();
  const { show } = useToast();
  // Kept after the answer, for the closing animation.
  const [request, setRequest] = useState<BrowserRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answering = useRef(false);

  const load = useCallback(
    () =>
      client.browserRequest().then((next) => {
        if (next !== null) {
          setRequest((shown) => (shown?.key === next.key ? shown : next));
        }
        setOpen(next !== null);
        return next;
      }),
    [client],
  );
  const reload = useCallback(() => {
    load().catch((e: unknown) => console.error("browser request unavailable", e));
  }, [load]);
  useEffect(reload, [reload]);
  useBrowserRequests(reload);

  async function answer({ key, kind }: BrowserRequest, accept: boolean) {
    if (answering.current) return;
    answering.current = true;
    setError(null);
    try {
      await client.answerBrowserRequest(key, accept);
      await load();
      if (accept && kind === "site") await refreshEntries();
    } catch (e) {
      // Too late, or another question took its place.
      const next = await load().catch(() => null);
      if (next?.key === key) setError(errorMessage(e));
      else show(t.browserRequest.expired);
    } finally {
      answering.current = false;
    }
  }

  if (request === null) return null;
  return (
    // A new question is a new dialog, with the focus on "Refuse" again.
    <RequestSheet
      key={request.key}
      request={request}
      open={open}
      error={error}
      onAnswer={(accept) => void answer(request, accept)}
    />
  );
}

interface RequestSheetProps {
  request: BrowserRequest;
  open: boolean;
  error: string | null;
  onAnswer: (accept: boolean) => void;
}

function RequestSheet({ request, open, error, onAnswer }: RequestSheetProps) {
  const messageId = useId();
  const text = t.browserRequest;
  const link = request.kind === "link";
  const title = link
    ? format(text.linkTitle, { name: request.name })
    : format(text.siteTitle, { title: request.title });
  return (
    <Sheet open={open} title={title} describedBy={messageId} onClose={() => onAnswer(false)}>
      <p id={messageId} className={styles.message}>
        {link ? text.linkMessage : text.siteMessage}
      </p>
      {link ? (
        <p className={styles.code}>{request.code.replace(/(\d{3})(?=\d)/g, "$1 ")}</p>
      ) : (
        <dl className={styles.addresses}>
          <dt>{text.from}</dt>
          <dd>{request.from}</dd>
          <dt>{text.to}</dt>
          <dd>{request.to}</dd>
        </dl>
      )}
      {error !== null ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {/* First, so that it gets the focus: a key pressed by mistake refuses. */}
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => onAnswer(false)}>
          {text.refuse}
        </Button>
        <Button variant="primary" onClick={() => onAnswer(true)}>
          {link ? text.link : text.replace}
        </Button>
      </div>
    </Sheet>
  );
}
