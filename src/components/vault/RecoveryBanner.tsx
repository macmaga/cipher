import { t } from "../../i18n";
import { Button } from "../ui/Button";
import styles from "./RecoveryBanner.module.css";

/** Unlocked vault without a recovery key: one line at the bottom, dismissed until next unlock. */
export function RecoveryBanner({
  onCreate,
  onDismiss,
}: {
  onCreate: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className={styles.banner}>
      <p className={styles.text}>{t.recoveryBanner.text}</p>
      <Button variant="secondary" onClick={onCreate}>
        {t.recoveryBanner.create}
      </Button>
      <Button variant="plain" onClick={onDismiss}>
        {t.recoveryBanner.later}
      </Button>
    </div>
  );
}
