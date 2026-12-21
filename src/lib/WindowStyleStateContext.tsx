import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWindowStyleApi } from "./WindowStyleApiContext";
import type { WindowStyle } from "./windowStyle";

export interface WindowStyleState {
  /** Style the window was created with; null until known. */
  effective: WindowStyle | null;
  /** Style saved for the next launch; null until known. */
  saved: WindowStyle | null;
  /** A restart is needed to apply the saved style. */
  restartPending: boolean;
  /** The "Plus tard" button hid the banner (until the choice changes). */
  bannerDismissed: boolean;
  dismissBanner: () => void;
  /** Saves `next`; rejects with the error if saving failed (and reverts unless superseded). */
  choose: (next: WindowStyle) => Promise<void>;
  restart: () => Promise<void>;
}

const Ctx = createContext<WindowStyleState | null>(null);

/** App-level window style state, so a pending restart outlives the settings panel. */
export function WindowStyleStateProvider({ children }: { children: ReactNode }) {
  const api = useWindowStyleApi();
  const [effective, setEffective] = useState<WindowStyle | null>(null);
  const [saved, setSaved] = useState<WindowStyle | null>(null);
  const [bannerDismissed, setDismissed] = useState(false);
  const latest = useRef<WindowStyle | null>(null);
  // Identifies the most recent choice: an older failure must not undo a newer one.
  const ticket = useRef(0);

  useEffect(() => {
    let cancelled = false;
    api
      .get()
      .then((s) => {
        if (cancelled) return;
        setEffective(s);
        if (latest.current === null) {
          latest.current = s;
          setSaved(s);
        }
      })
      .catch((err: unknown) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, [api]);

  const choose = useCallback(
    async (next: WindowStyle) => {
      const previous = latest.current;
      if (previous === null || next === previous) return;
      const mine = ++ticket.current;
      latest.current = next;
      setSaved(next);
      setDismissed(false);
      try {
        await api.set(next);
      } catch (err) {
        if (ticket.current === mine) {
          latest.current = previous;
          setSaved(previous);
        }
        throw err;
      }
    },
    [api],
  );

  const value = useMemo<WindowStyleState>(
    () => ({
      effective,
      saved,
      restartPending: effective !== null && saved !== null && effective !== saved,
      bannerDismissed,
      dismissBanner: () => setDismissed(true),
      choose,
      restart: () => api.restart(),
    }),
    [effective, saved, bannerDismissed, choose, api],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWindowStyleState(): WindowStyleState {
  const value = useContext(Ctx);
  if (value === null) {
    throw new Error("useWindowStyleState must be used inside WindowStyleStateProvider");
  }
  return value;
}
