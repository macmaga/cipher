import { useCallback, useState } from "react";
import { t } from "../../i18n";
import { isApiError, type PreferencesPatch } from "../../lib/api";
import { usePreferences } from "../../lib/PreferencesContext";

/**
 * Saves a preference through `update()` (optimistic, reverted on failure) and keeps the error
 * message to show inline.
 */
export function useSavePreference() {
  const { preferences, update } = usePreferences();
  const [error, setError] = useState<string | null>(null);
  const save = useCallback(
    (patch: PreferencesPatch) => {
      setError(null);
      update(patch).catch((e: unknown) =>
        setError(isApiError(e) && e.message ? e.message : t.settings.saveError),
      );
    },
    [update],
  );
  return { preferences, save, error };
}
