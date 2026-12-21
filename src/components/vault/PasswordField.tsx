import { Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import fr from "../../i18n/fr.json";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import styles from "./PasswordField.module.css";

const MASK = "••••••••••";

/**
 * Masked password with a reveal toggle. The revealed value lives only in this
 * component's state: cleared on hide, on unmount and when `entryId` changes.
 */
export function PasswordField({ entryId }: { entryId: string }) {
  const client = useClient();
  const [revealed, setRevealed] = useState<{ id: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Bumped whenever a pending reveal must be discarded.
  const token = useRef(0);

  useEffect(() => {
    return () => {
      token.current += 1;
      setRevealed(null);
      setError(null);
      setBusy(false);
    };
  }, [entryId]);

  const visible = revealed !== null && revealed.id === entryId ? revealed.value : null;

  async function toggle() {
    if (visible !== null) {
      token.current += 1;
      setRevealed(null);
      return;
    }
    const mine = ++token.current;
    setBusy(true);
    setError(null);
    try {
      const value = await client.revealPassword(entryId);
      if (mine === token.current) setRevealed({ id: entryId, value });
    } catch (e) {
      if (mine === token.current) setError(errorMessage(e));
    } finally {
      if (mine === token.current) setBusy(false);
    }
  }

  const label = visible !== null ? fr.detail.hide : fr.detail.show;
  return (
    <span className={styles.field}>
      <span className={visible !== null ? styles.revealed : styles.masked}>
        {visible !== null ? visible : MASK}
      </span>
      <button
        type="button"
        className={styles.toggle}
        aria-label={label}
        aria-pressed={visible !== null}
        disabled={busy}
        onClick={() => void toggle()}
      >
        {visible !== null ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
      {error !== null ? (
        <span role="alert" className={styles.error}>
          {error}
        </span>
      ) : null}
    </span>
  );
}
