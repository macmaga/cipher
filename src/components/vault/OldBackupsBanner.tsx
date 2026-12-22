import { t } from "../../i18n";
import { Button } from "../ui/Button";
import styles from "./RecoveryBanner.module.css";

/** A backup could not follow a change of password or key (file in use): one line at the bottom. */
export function OldBackupsBanner({ onDismiss }: { onDismiss: () => void }) {
  return (
    <section className={styles.banner} aria-label={t.oldBackups.label}>
      <p className={styles.text}>{t.oldBackups.text}</p>
      <Button variant="secondary" onClick={onDismiss}>
        {t.oldBackups.dismiss}
      </Button>
    </section>
  );
}
