import { useId, type ReactNode } from "react";
import styles from "./controls.module.css";

/** Group of rows inside a card, macOS Réglages style. */
export function SettingsGroup({ children }: { children: ReactNode }) {
  return <div className={styles.group}>{children}</div>;
}

interface SettingRowProps {
  label: string;
  hint?: string;
  /** Receives the id to put on the control (for the label's `for`). */
  children: (controlId: string) => ReactNode;
}

/** Label (and optional hint) on the left, control on the right. */
export function SettingRow({ label, hint, children }: SettingRowProps) {
  const id = useId();
  return (
    <div className={styles.row}>
      <div className={styles.text}>
        <label htmlFor={id} id={`${id}-label`} className={styles.label}>
          {label}
        </label>
        {hint ? <span className={styles.hint}>{hint}</span> : null}
      </div>
      <div className={styles.control}>{children(id)}</div>
    </div>
  );
}

/** Read-only row: the label is plain text (the value is not a labelable control). */
export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

interface SelectProps<T extends string | number> {
  id: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

export function SelectControl<T extends string | number>({
  id,
  value,
  options,
  onChange,
}: SelectProps<T>) {
  return (
    <select
      id={id}
      className={styles.select}
      value={String(value)}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value);
        if (picked) onChange(picked.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

interface SwitchProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** On/off switch, named by the row's label (`<label for>` works on buttons). */
export function SwitchControl({ id, checked, onChange }: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      className={styles.switch}
      data-on={checked}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.thumb} aria-hidden="true" />
    </button>
  );
}
