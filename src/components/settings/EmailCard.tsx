import { format, t } from "../../i18n";
import { useEmailStatus } from "../../lib/useEmailStatus";
import { EmailSetup } from "../vault/EmailSetup";
import styles from "./SecuritySection.module.css";

/** Adds or replaces the address of the reset emails. Nothing when this build sends none. */
export function EmailCard() {
  const { status, refresh } = useEmailStatus();
  if (!status?.available) return null;
  return (
    <div className={styles.card}>
      <h4 className={styles.title}>{t.email.title}</h4>
      <p className={styles.hint}>{t.email.intro}</p>
      <p className={styles.hint}>
        {status.address !== null
          ? format(t.email.registered, { address: status.address })
          : t.email.none}
      </p>
      {/* A new address: an empty form again. */}
      <EmailSetup key={status.address} status={status} refresh={refresh} />
    </div>
  );
}
