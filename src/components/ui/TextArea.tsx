import { useId } from "react";
import type { TextareaHTMLAttributes } from "react";
import styles from "./TextField.module.css";

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
}

export function TextArea({
  label,
  error,
  id,
  className,
  "aria-describedby": describedBy,
  ...rest
}: TextAreaProps) {
  const generated = useId();
  const areaId = id ?? generated;
  const errorId = `${areaId}-error`;
  return (
    <div className={styles.field}>
      <label htmlFor={areaId} className={styles.label}>
        {label}
      </label>
      <textarea
        id={areaId}
        className={[styles.input, styles.area, error ? styles.invalid : "", className]
          .filter(Boolean)
          .join(" ")}
        {...rest}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          [describedBy, error ? errorId : undefined].filter(Boolean).join(" ") || undefined
        }
      />
      {error ? (
        <span id={errorId} role="alert" className={styles.error}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
