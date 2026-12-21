import { format, t } from "../../i18n";
import { currentPlatform, type Platform } from "../../lib/platform";
import { SHORTCUT_IDS, shortcutLabel } from "../../lib/shortcuts";
import controls from "./controls.module.css";
import styles from "./Section.module.css";

/** Read-only list of every keyboard shortcut, labelled for the current OS. */
export function ShortcutsSection({ platform = currentPlatform() }: { platform?: Platform }) {
  return (
    <div className={styles.section}>
      <ul className={`${controls.group} ${styles.plainList}`} aria-label={t.shortcuts.listLabel}>
        {SHORTCUT_IDS.map((id) => (
          <li key={id} className={controls.row}>
            <span className={controls.label}>{t.shortcuts.actions[id]}</span>
            <kbd className={styles.kbd}>{shortcutLabel(id, platform)}</kbd>
          </li>
        ))}
      </ul>
      <p className={`${styles.hint} ${styles.muted}`}>
        {format(t.shortcuts.hint, { copy: shortcutLabel("copyPassword", platform) })}
      </p>
    </div>
  );
}
