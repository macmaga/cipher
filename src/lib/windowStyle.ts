import { invoke, isTauri } from "@tauri-apps/api/core";
import { currentPlatform } from "./platform";

export type WindowStyle = "transparent" | "opaque";

export interface WindowStyleApi {
  get(): Promise<WindowStyle>;
  /** Resolves true when a restart is required to apply the new style. */
  set(style: WindowStyle): Promise<boolean>;
  restart(): Promise<void>;
}

const noop: WindowStyleApi = {
  get: () => Promise.resolve("opaque"),
  set: () => Promise.resolve(false),
  restart: () => Promise.resolve(),
};

export function createWindowStyleApi(): WindowStyleApi {
  if (!isTauri()) return noop;
  return {
    get: () => invoke<WindowStyle>("get_window_style"),
    set: (style) => invoke<boolean>("set_window_style", { style }),
    restart: () => invoke<void>("restart_app"),
  };
}

export function toggleStyle(s: WindowStyle): WindowStyle {
  return s === "transparent" ? "opaque" : "transparent";
}

// TEMPORARY (phase 2): replaced by the Appearance panel in phase 7
// Windows/Linux: Ctrl+Alt+Shift+W. macOS: Cmd+Ctrl+Shift+W (Option rewrites `e.key`, so it is avoided).
export function isWindowStyleShortcut(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== "w" || !e.shiftKey) return false;
  return currentPlatform() === "macos" ? e.metaKey && e.ctrlKey : e.ctrlKey && e.altKey;
}
