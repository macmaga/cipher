import { useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../../i18n";
import { isApiError } from "../../lib/api";
import { currentPlatform } from "../../lib/platform";
import { ACCENTS, BACKGROUNDS, THEMES } from "../../lib/theme";
import { useWindowStyleApi } from "../../lib/WindowStyleApiContext";
import type { WindowStyle } from "../../lib/windowStyle";
import { RestartBanner } from "../window/RestartBanner";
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
  children,
}: {
  label: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {children}
    </div>
  );
}

export function AppearanceSection() {
  const { preferences, save, error } = useSavePreference();
  const windowApi = useWindowStyleApi();
  const uid = useId();
  const linux = currentPlatform() === "linux";

  // Style the next launch will use (the window itself keeps its current one until a restart).
  const [style, setStyle] = useState<WindowStyle | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [styleError, setStyleError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    windowApi
      .get()
      .then((s) => {
        if (!cancelled) setStyle(s);
      })
      .catch((err: unknown) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, [windowApi]);

  function chooseStyle(next: WindowStyle) {
    if (style === null || next === style) return;
    const previous = style;
    setStyle(next);
    setStyleError(null);
    windowApi.set(next).then(
      (restartNeeded) => setShowBanner(restartNeeded),
      (e: unknown) => {
        setStyle(previous);
        setStyleError(isApiError(e) && e.message ? e.message : t.settings.saveError);
      },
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
            <Group label={t.settings.appearance.windowStyle} className={styles.segmented}>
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
          <span className={styles.styleHint}>
            {linux
              ? t.settings.appearance.transparentUnavailable
              : t.settings.appearance.windowStyleHint}
          </span>
        </div>
      </SettingsGroup>

      <section aria-label={t.settings.appearance.background} className={styles.block}>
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
      </section>

      <section aria-label={t.settings.appearance.accent} className={styles.block}>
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
              />
            </Option>
          ))}
        </Group>
      </section>

      {shownError !== null ? (
        <p role="alert" className={sectionStyles.error}>
          {shownError}
        </p>
      ) : null}
      {showBanner ? (
        <RestartBanner
          onRestart={() => void windowApi.restart().catch((err: unknown) => console.error(err))}
          onDismiss={() => setShowBanner(false)}
        />
      ) : null}
    </div>
  );
}
