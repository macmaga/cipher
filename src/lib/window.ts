import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface WindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  isMaximized(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  setFullscreen(on: boolean): Promise<void>;
  show(): Promise<void>;
  onFocusChanged(cb: (focused: boolean) => void): Promise<() => void>;
  onResized(cb: () => void): Promise<() => void>;
}

const noop: WindowControls = {
  minimize: () => Promise.resolve(),
  toggleMaximize: () => Promise.resolve(),
  isMaximized: () => Promise.resolve(false),
  isFullscreen: () => Promise.resolve(false),
  setFullscreen: () => Promise.resolve(),
  show: () => Promise.resolve(),
  onFocusChanged: () => Promise.resolve(() => {}),
  onResized: () => Promise.resolve(() => {}),
};

export function createWindowControls(): WindowControls {
  if (!isTauri()) return noop;
  // getCurrentWindow() is called lazily, only inside Tauri.
  return {
    minimize: () => getCurrentWindow().minimize(),
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
    isMaximized: () => getCurrentWindow().isMaximized(),
    isFullscreen: () => getCurrentWindow().isFullscreen(),
    setFullscreen: (on) => getCurrentWindow().setFullscreen(on),
    show: () => getCurrentWindow().show(),
    onFocusChanged: (cb) => getCurrentWindow().onFocusChanged(({ payload }) => cb(payload)),
    onResized: (cb) => getCurrentWindow().onResized(() => cb()),
  };
}
