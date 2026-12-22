import { t } from "../../i18n";
import { Button } from "../ui/Button";
import styles from "./RecoveryBanner.module.css";

/** Unlocked vault with something missing for a reset: one line at the bottom, until next unlock. */
export function RecoveryBanner({
  missing,
  onOpen,
  onDismiss,
}: {
  missing: "key" | "email";
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const key = missing === "key";
  return (
    <section className={styles.banner} aria-label={t.recoveryBanner.label}>
      <p className={styles.text}>{key ? t.recoveryBanner.text : t.email.bannerText}</p>
      <Button variant="secondary" onClick={onOpen}>
        {key ? t.recoveryBanner.create : t.email.bannerAction}
      </Button>
      <Button variant="plain" onClick={onDismiss}>
        {t.recoveryBanner.later}
      </Button>
    </section>
  );
}
