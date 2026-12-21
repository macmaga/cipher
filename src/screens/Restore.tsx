import { useRef, useState } from "react";
import { History } from "lucide-react";
import { t } from "../i18n";
import { useClient } from "../lib/ClientContext";
import { errorMessage } from "../lib/errors";
import { Button } from "../components/ui/Button";
import styles from "./Onboarding.module.css";

export function Restore({ onRestored }: { onRestored: () => void }) {
  const client = useClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function restore() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await client.restoreBackup();
      onRestored();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <div className={styles.icon} aria-hidden="true">
          <History size={28} strokeWidth={2} />
        </div>
        <h1 className={styles.title}>{t.restore.title}</h1>
        <p className={`${styles.subtitle} ${styles.subtitleLast}`}>{t.restore.body}</p>
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        <Button
          variant="primary"
          disabled={pending}
          onClick={() => void restore()}
          className={styles.submit}
        >
          {t.restore.action}
        </Button>
      </div>
    </main>
  );
}
