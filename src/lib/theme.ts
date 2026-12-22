import { t } from "../i18n";
import type { AccentChoice, BackgroundChoice, Preferences, ThemeChoice } from "./api";
import type { ApiClient } from "./client";

export interface Appearance {
  theme: ThemeChoice;
  accent: AccentChoice;
  background: BackgroundChoice;
}

export interface Choice<T extends string> {
  id: T;
  /** French label (read through the i18n module at access time). */
  readonly label: string;
}

function choices<T extends string>(ids: readonly T[], labels: () => Record<T, string>) {
  return ids.map((id): Choice<T> => ({
    id,
    get label() {
      return labels()[id];
    },
  }));
}

/** Choices in display order; colour values live in `src/styles/tokens.css`. */
export const THEMES = choices<ThemeChoice>(["system", "light", "dark"], () => t.appearance.themes);
export const ACCENTS = choices<AccentChoice>(
  ["blue", "graphite", "green", "orange", "red", "pink", "teal"],
  () => t.appearance.accents,
);
export const BACKGROUNDS = choices<BackgroundChoice>(
  ["default", "mist", "slate", "sand", "forest", "dawn"],
  () => t.appearance.backgrounds,
);

/**
 * Used when the preferences cannot be read (same defaults as Rust). Fallback only, not
 * authoritative: `windowStyle` here is a placeholder (Rust picks a per-platform default and the
 * window was already created with it); the real style is read with `WindowStyleApi.get()`.
 */
export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  accent: "blue",
  background: "default",
  windowStyle: "opaque",
  windowButtons: "windows",
  closeBehavior: "quit",
  lockOnMinimize: false,
  autoLockMinutes: 5,
  clipboardClearSeconds: 30,
};

/**
 * Sets `data-theme`, `data-accent` and `data-background` on `<html>`; tokens.css does the
 * rest (`system` follows `prefers-color-scheme`).
 */
export function applyAppearance(
  { theme, accent, background }: Appearance,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.theme = theme;
  root.dataset.accent = accent;
  root.dataset.background = background;
}

/**
 * Reads the preferences and applies the appearance, then calls `render`: the first React
 * render already has the right colours (no flash of the light theme). Never fails: if the
 * preferences cannot be read, the defaults are applied and the app starts anyway.
 */
export async function bootstrapPreferences(
  client: ApiClient,
  render: (preferences: Preferences) => void,
  root: HTMLElement = document.documentElement,
): Promise<void> {
  let preferences = DEFAULT_PREFERENCES;
  try {
    preferences = await client.getPreferences();
  } catch (err) {
    console.error(err);
  }
  applyAppearance(preferences, root);
  render(preferences);
}
