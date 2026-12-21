import { colorOf, initialOf } from "../../lib/avatar";
import styles from "./Avatar.module.css";

export function Avatar({ title, size = 32 }: { title: string; size?: number }) {
  return (
    <span
      className={styles.avatar}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.44),
        background: `var(--avatar-${colorOf(title)})`,
      }}
    >
      {initialOf(title)}
    </span>
  );
}
