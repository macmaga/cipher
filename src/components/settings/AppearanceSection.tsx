import { Check } from "lucide-react";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../../i18n";
import { isApiError } from "../../lib/api";
import { currentPlatform } from "../../lib/platform";
import { ACCENTS, BACKGROUNDS, THEMES } from "../../lib/theme";
import { useWindowStyleState } from "../../lib/WindowStyleStateContext";
import type { WindowStyle } from "../../lib/windowStyle";
import styles from "./AppearanceSection.module.css";
import { InfoRow, SettingsGroup } from "./controls";
import sectionStyles from "./Section.module.css";
import { ACCENT_SWATCHES, BACKGROUND_SWATCHES } from "./swatches";
import { useSavePreference } from "./useSavePreference";

interface OptionProps {
  name: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  /** Visual part (text or swatch); the radio input itself is visually hidden. */
  children: ReactNode;
  variant: "segment" | "tile" | "dot";
}

/** Native radio (keyboard arrows, focus) with a custom look; the accessible name is `label`. */
function Option({ name, label, checked, disabled, onSelect, children, variant }: OptionProps) {
  return (
    <label className={styles.option} data-variant={variant} data-disabled={disabled}>
      <input
        type="radio"
        className={styles.input}
        name={name}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
      />
      {children}
    </label>
  );
}

function Group({
  label,
  className,
  describedBy,
  children,
}: {
  label: string;
  className: string;
  describedBy?: string;
  children: ReactNode;
}) {
  return (
    <div role="radiogroup" aria-label={label} aria-describedby={describedBy} className={className}>
      {children}
    </div>
  );
}

export function AppearanceSection() {
  const { preferences, save, error } = useSavePreference();
  const { saved: style, restartPending, choose } = useWindowStyleState();
  const uid = useId();
  const hintId = `${uid}-style-hint`;
  const linux = currentPlatform() === "linux";
  const [styleError, setStyleError] = useState<string | null>(null);

  function chooseStyle(next: WindowStyle) {
    setStyleError(null);
    choose(next).catch((e: unknown) =>
      setStyleError(isApiError(e) && e.message ? e.message : t.settings.saveError),
    );
  }

  const styleOptions: WindowStyle[] = ["transparent", "opaque"];
  const shownError = error ?? styleError;

  return (
    <div className={sectionStyles.section}>
      <SettingsGroup>
        <InfoRow label={t.settings.appearance.theme}>
          <Group label={t.settings.appearance.theme} className={styles.segmented}>
            {THEMES.map(({ id, label }) => (
              <Option
                key={id}
                variant="segment"
                name={`${uid}-theme`}
                label={label}
                checked={preferences.theme === id}
                onSelect={() => save({ theme: id })}
              >
                <span className={styles.segmentText}>{label}</span>
              </Option>
            ))}
          </Group>
        </InfoRow>
        <div className={styles.styleRow}>
          <div className={styles.styleHead}>
            <span className={styles.styleLabel}>{t.settings.appearance.windowStyle}</span>
            <Group
              label={t.settings.appearance.windowStyle}
              className={styles.segmented}
              describedBy={linux ? hintId : undefined}
            >
              {styleOptions.map((id) => {
                const label = t.settings.appearance.windowStyleOptions[id];
                const unavailable = linux && id === "transparent";
                return (
                  <Option
                    key={id}
                    variant="segment"
                    name={`${uid}-style`}
                    label={label}
                    checked={style === id}
                    disabled={style === null || unavailable}
                    onSelect={() => chooseStyle(id)}
                  >
                    <span className={styles.segmentText}>{label}</span>
                  </Option>
                );
              })}
            </Group>
          </div>
          <span id={hintId} className={styles.styleHint}>
            {linux
              ? t.settings.appearance.transparentUnavailable
              : t.settings.appearance.windowStyleHint}
          </span>
          {restartPending ? (
            <span className={styles.restartHint}>{t.settings.appearance.restartNeeded}</span>
          ) : null}
        </div>
      </SettingsGroup>

      <div className={styles.block}>
        <h4 className={styles.blockTitle}>{t.settings.appearance.background}</h4>
        <Group label={t.settings.appearance.background} className={styles.tiles}>
          {BACKGROUNDS.map(({ id, label }) => {
            const sw = BACKGROUND_SWATCHES[id];
            return (
              <Option
                key={id}
                variant="tile"
                name={`${uid}-bg`}
                label={label}
                checked={preferences.background === id}
                onSelect={() => save({ background: id })}
              >
                <span
                  className={styles.preview}
                  aria-hidden="true"
                  style={
                    {
                      "--sw-window-light": sw.window[0],
                      "--sw-window-dark": sw.window[1],
                      "--sw-side-light": sw.sidebar[0],
                      "--sw-side-dark": sw.sidebar[1],
                    } as CSSProperties
                  }
                >
                  <span className={styles.previewSide} />
                </span>
                <span className={styles.tileLabel}>{label}</span>
              </Option>
            );
          })}
        </Group>
      </div>

      <div className={styles.block}>
        <h4 className={styles.blockTitle}>{t.settings.appearance.accent}</h4>
        <Group label={t.settings.appearance.accent} className={styles.dots}>
          {ACCENTS.map(({ id, label }) => (
            <Option
              key={id}
              variant="dot"
              name={`${uid}-accent`}
              label={label}
              checked={preferences.accent === id}
              onSelect={() => save({ accent: id })}
            >
              <span
                className={styles.dot}
                aria-hidden="true"
                style={
                  {
                    "--sw-light": ACCENT_SWATCHES[id][0],
                    "--sw-dark": ACCENT_SWATCHES[id][1],
                  } as CSSProperties
                }
              >
                {preferences.accent === id ? (
                  <Check className={styles.check} size={14} strokeWidth={3} aria-hidden="true" />
                ) : null}
              </span>
            </Option>
          ))}
        </Group>
      </div>

      {shownError !== null ? (
        <p role="alert" className={sectionStyles.error}>
          {shownError}
        </p>
      ) : null}
    </div>
  );
}
