import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface WindowControls {
  close(): Promise<void>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  isFullscreen(): Promise<boolean>;
  setFullscreen(on: boolean): Promise<void>;
  show(): Promise<void>;
  onFocusChanged(cb: (focused: boolean) => void): Promise<() => void>;
}

const noop: WindowControls = {
  close: () => Promise.resolve(),
  minimize: () => Promise.resolve(),
  toggleMaximize: () => Promise.resolve(),
  isFullscreen: () => Promise.resolve(false),
  setFullscreen: () => Promise.resolve(),
  show: () => Promise.resolve(),
  onFocusChanged: () => Promise.resolve(() => {}),
};

export function createWindowControls(): WindowControls {
  if (!isTauri()) return noop;
  // getCurrentWindow() is called lazily, only inside Tauri.
  return {
    close: () => getCurrentWindow().close(),
    minimize: () => getCurrentWindow().minimize(),
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
    isFullscreen: () => getCurrentWindow().isFullscreen(),
    setFullscreen: (on) => getCurrentWindow().setFullscreen(on),
    show: () => getCurrentWindow().show(),
    onFocusChanged: (cb) => getCurrentWindow().onFocusChanged(({ payload }) => cb(payload)),
  };
}
