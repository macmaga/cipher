import fr from "../../i18n/fr.json";
import styles from "./RestartBanner.module.css";

interface RestartBannerProps {
  onRestart: () => void;
  onDismiss: () => void;
}

export function RestartBanner({ onRestart, onDismiss }: RestartBannerProps) {
  return (
    <div role="status" className={styles.banner}>
      <span>{fr.windowStyle.restartToApply}</span>
      <button type="button" className={styles.primary} onClick={onRestart}>
        {fr.windowStyle.restart}
      </button>
      <button type="button" className={styles.secondary} onClick={onDismiss}>
        {fr.windowStyle.later}
      </button>
    </div>
  );
}
