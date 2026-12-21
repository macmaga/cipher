import { Eye, EyeOff } from "lucide-react";
import { useId, useMemo, useState } from "react";
import fr from "../../i18n/fr.json";
import { evaluatePassword } from "../../lib/strength";
import { StrengthMeter } from "./StrengthMeter";
import styles from "./PasswordTester.module.css";

/**
 * Offline strength tester. The text lives only in this component's state (it
 * unmounts with the sheet) and is never sent to the ApiClient or logged.
 */
export function PasswordTester() {
  const id = useId();
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const evaluation = useMemo(() => evaluatePassword(value), [value]);

  return (
    <div className={styles.tester}>
      <div className={styles.field}>
        <label htmlFor={id} className={styles.label}>
          {fr.tester.field}
        </label>
        <div className={styles.inputRow}>
          <input
            id={id}
            className={styles.input}
            type={shown ? "text" : "password"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="button"
            className={styles.toggle}
            aria-label={shown ? fr.detail.hide : fr.detail.show}
            aria-pressed={shown}
            onClick={() => setShown((s) => !s)}
          >
            {shown ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>
      {evaluation !== null ? (
        <div className={styles.result}>
          <StrengthMeter score={evaluation.score} />
          <p className={styles.line}>
            {fr.tester.entropy.replace("{bits}", String(Math.round(evaluation.entropyBits)))}
          </p>
          <p className={styles.line}>
            {fr.tester.crackTime} <span className={styles.value}>{evaluation.crackTime}</span>
          </p>
          {evaluation.warning !== "" || evaluation.suggestions.length > 0 ? (
            <div data-testid="tester-feedback" className={styles.feedback}>
              {evaluation.warning !== "" ? (
                <p className={styles.warning}>{evaluation.warning}</p>
              ) : null}
              {evaluation.suggestions.length > 0 ? (
                <ul className={styles.suggestions}>
                  {evaluation.suggestions.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <p className={styles.note}>{fr.tester.local}</p>
    </div>
  );
}
