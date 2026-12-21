import { AlertTriangle } from "lucide-react";
import fr from "../../i18n/fr.json";
import { Button } from "./Button";
import styles from "./AlertBanner.module.css";

interface AlertBannerProps {
  title: string;
  message: string;
  onRetry: () => void;
  className?: string;
}

/** Blocking load failure, announced to assistive tech, with a retry action. */
export function AlertBanner({ title, message, onRetry, className }: AlertBannerProps) {
  return (
    <div role="alert" className={[styles.banner, className].filter(Boolean).join(" ")}>
      <AlertTriangle size={16} className={styles.icon} aria-hidden="true" />
      <p className={styles.text}>
        <strong className={styles.title}>{title}</strong> {message}
      </p>
      <Button variant="secondary" onClick={onRetry}>
        {fr.ui.retry}
      </Button>
    </div>
  );
}
