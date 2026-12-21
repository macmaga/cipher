import { t } from "../../i18n";
import type { Score } from "../../lib/strength";
import styles from "./StrengthMeter.module.css";

export function StrengthMeter({ score }: { score: Score }) {
  const label = t.strength.levels[score];
  return (
    <div
      role="meter"
      aria-label={t.strength.label}
      aria-valuemin={0}
      aria-valuemax={4}
      aria-valuenow={score}
      aria-valuetext={label}
      className={styles.meter}
      data-score={score}
    >
      <div className={styles.segments} aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={[styles.segment, score >= i ? styles.on : ""].join(" ")} />
        ))}
      </div>
      <span className={styles.text}>{label}</span>
    </div>
  );
}
