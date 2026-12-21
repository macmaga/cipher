import { isTauri } from "@tauri-apps/api/core";
import { getWindowStyle, restartApp, setWindowStyle } from "./api";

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
    get: getWindowStyle,
    set: setWindowStyle,
    restart: restartApp,
  };
}
