import { useCallback, useEffect, useState } from "react";
import type { EmailStatus } from "./api";
import { useClient } from "./ClientContext";

export const EMAIL_POLL_MS = 2000;

/** Email state, asked again every two seconds while a sent link can still be opened. */
export function useEmailStatus() {
  const client = useClient();
  /** Null until the first answer. */
  const [status, setStatus] = useState<EmailStatus | null>(null);

  const refresh = useCallback(
    () =>
      client.emailStatus().then(setStatus, () => {
        // Unreadable: offer nothing about emails. Rust still refuses a reset without the link.
        setStatus(
          (s) =>
            s ?? {
              available: false,
              address: null,
              pending: null,
              resetConfirmed: false,
              keyAlone: false,
              keyAloneAt: null,
            },
        );
      }),
    [client],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const waiting = status?.pending != null && !status.pending.expired;
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => void refresh(), EMAIL_POLL_MS);
    return () => clearInterval(id);
  }, [waiting, refresh]);

  return { status, refresh };
}
