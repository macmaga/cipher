import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Preferences, PreferencesPatch } from "./api";
import { useClient } from "./ClientContext";
import { applyAppearance } from "./theme";

export interface PreferencesValue {
  preferences: Preferences;
  /**
   * Applies `patch` at once, then saves it. If saving fails, the changed keys go back to their
   * previous value (state and `<html>` attributes) and the promise rejects with the error, for
   * the caller to show. The window style is not part of it (separate restart flow).
   */
  update: (patch: PreferencesPatch) => Promise<Preferences>;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

export function PreferencesProvider({
  initial,
  children,
}: {
  /** Preferences read before the first render (see `bootstrapPreferences`). */
  initial: Preferences;
  children: ReactNode;
}) {
  const client = useClient();
  const [preferences, setPreferences] = useState(initial);
  // Latest value, so overlapping updates never revert each other's changes.
  const current = useRef(initial);

  const commit = useCallback((next: Preferences) => {
    current.current = next;
    applyAppearance(next);
    setPreferences(next);
  }, []);

  const update = useCallback(
    async (patch: PreferencesPatch) => {
      const before = current.current;
      const optimistic = { ...before, ...patch };
      commit(optimistic);
      const keys = Object.keys(patch) as (keyof PreferencesPatch)[];
      try {
        const saved = await client.updatePreferences(patch);
        // Keep Rust's view of the keys we sent; leave other in-flight changes alone.
        const next = { ...current.current };
        for (const key of keys) Object.assign(next, { [key]: saved[key] });
        commit(next);
        return next;
      } catch (err) {
        const next = { ...current.current };
        for (const key of keys) {
          // Only undo what is still ours (a later update may have changed it since).
          if (next[key] === optimistic[key]) Object.assign(next, { [key]: before[key] });
        }
        commit(next);
        throw err;
      }
    },
    [client, commit],
  );

  const value = useMemo(() => ({ preferences, update }), [preferences, update]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesValue {
  const value = useContext(PreferencesContext);
  if (value === null) throw new Error("usePreferences must be used inside PreferencesProvider");
  return value;
}
