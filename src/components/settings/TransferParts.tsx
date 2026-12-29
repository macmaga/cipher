import type { ReactNode } from "react";
import sectionStyles from "./Section.module.css";
import styles from "./SecuritySection.module.css";

export function Messages({ error, done }: { error: string | null; done: string | null }) {
  return (
    <>
      {error !== null ? (
        <p role="alert" className={sectionStyles.error}>
          {error}
        </p>
      ) : null}
      {done !== null ? (
        <p role="status" className={styles.success}>
          {done}
        </p>
      ) : null}
    </>
  );
}

export const Hint = ({ children }: { children: ReactNode }) => (
  <p className={styles.hint}>{children}</p>
);
