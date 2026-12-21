import type { ReactNode } from "react";
import styles from "./Card.module.css";

export function Card({ children }: { children: ReactNode }) {
  return <div className={styles.card}>{children}</div>;
}

interface CardRowProps {
  label: string;
  /** Allow breaks anywhere in the value (URLs, usernames: no spaces to wrap on). */
  breakAnywhere?: boolean;
  children: ReactNode;
}

export function CardRow({ label, breakAnywhere = false, children }: CardRowProps) {
  const valueClass = breakAnywhere ? `${styles.value} ${styles.anywhere}` : styles.value;
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <span className={valueClass}>{children}</span>
    </div>
  );
}
