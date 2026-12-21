import { t } from "../../i18n";
import styles from "./RestartBanner.module.css";

interface RestartBannerProps {
  onRestart: () => void;
  onDismiss: () => void;
}

export function RestartBanner({ onRestart, onDismiss }: RestartBannerProps) {
  return (
    <div role="status" className={styles.banner}>
      <span>{t.windowStyle.restartToApply}</span>
      <button type="button" className={styles.primary} onClick={onRestart}>
        {t.windowStyle.restart}
      </button>
      <button type="button" onClick={onDismiss}>
        {t.windowStyle.later}
      </button>
    </div>
  );
}
