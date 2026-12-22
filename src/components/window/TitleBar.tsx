import type { WindowButtonsLook } from "../../lib/api";
import type { Platform } from "../../lib/platform";
import { WindowButtons } from "./WindowButtons";
import styles from "./TitleBar.module.css";

interface TitleBarProps {
  platform: Platform;
  buttons: WindowButtonsLook;
  inactive: boolean;
  onClose: () => void;
  onMinimize: () => void;
}

// Double-click-to-maximize is handled natively by Tauri on `data-tauri-drag-region`
// elements (buttons are excluded), so no custom handler here.
export function TitleBar({ platform, buttons, inactive, onClose, onMinimize }: TitleBarProps) {
  // macOS draws its own buttons over the left of the bar.
  const controls =
    platform === "macos" ? null : (
      <WindowButtons look={buttons} inactive={inactive} onClose={onClose} onMinimize={onMinimize} />
    );
  return (
    <div className={styles.bar} data-tauri-drag-region>
      {buttons === "apple" ? controls : null}
      <div className={styles.drag} data-tauri-drag-region />
      {buttons === "windows" ? controls : null}
    </div>
  );
}
