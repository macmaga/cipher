import { useEffect } from "react";
import { useClient } from "./ClientContext";

/** Calls `cb` (a stable function) each time a browser asks something or is answered. */
export function useBrowserRequests(cb: () => void): void {
  const client = useClient();
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    client.onBrowserRequest(cb).then(
      (fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      },
      (e: unknown) => console.error("browser requests unavailable", e),
    );
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [client, cb]);
}
