import { format, t } from "../../i18n";
import { AUTO_LOCK_CHOICES, CLIPBOARD_CLEAR_CHOICES, type CloseBehavior } from "../../lib/api";
import { SelectControl, SettingRow, SettingsGroup, SwitchControl } from "./controls";
import styles from "./Section.module.css";
import { useSavePreference } from "./useSavePreference";

export function GeneralSection() {
  const { preferences, save, error } = useSavePreference();
  const closeOptions: { value: CloseBehavior; label: string }[] = [
    { value: "quit", label: t.settings.general.closeQuit },
    { value: "hide", label: t.settings.general.closeHide },
  ];
  return (
    <div className={styles.section}>
      <SettingsGroup>
        <SettingRow label={t.settings.general.closeWindow}>
          {(id) => (
            <SelectControl
              id={id}
              value={preferences.closeBehavior}
              options={closeOptions}
              onChange={(closeBehavior) => save({ closeBehavior })}
            />
          )}
        </SettingRow>
        <SettingRow
          label={t.settings.general.lockOnMinimize}
          hint={t.settings.general.lockOnMinimizeHint}
        >
          {(id) => (
            <SwitchControl
              id={id}
              checked={preferences.lockOnMinimize}
              onChange={(lockOnMinimize) => save({ lockOnMinimize })}
            />
          )}
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup>
        <SettingRow label={t.settings.general.autoLock}>
          {(id) => (
            <SelectControl
              id={id}
              value={preferences.autoLockMinutes}
              options={AUTO_LOCK_CHOICES.map((minutes) => ({
                value: minutes,
                label: format(t.settings.general.autoLockOption, { minutes }),
              }))}
              onChange={(autoLockMinutes) => save({ autoLockMinutes })}
            />
          )}
        </SettingRow>
        <SettingRow label={t.settings.general.clipboardClear}>
          {(id) => (
            <SelectControl
              id={id}
              value={preferences.clipboardClearSeconds}
              options={CLIPBOARD_CLEAR_CHOICES.map((seconds) => ({
                value: seconds,
                label: format(t.settings.general.clipboardClearOption, { seconds }),
              }))}
              onChange={(clipboardClearSeconds) => save({ clipboardClearSeconds })}
            />
          )}
        </SettingRow>
      </SettingsGroup>
      {error !== null ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
