import type { Platform } from "../../lib/platform";
import { WindowButtons } from "./WindowButtons";
import styles from "./TitleBar.module.css";

interface TitleBarProps {
  platform: Platform;
  inactive: boolean;
  onClose: () => void;
  onMinimize: () => void;
}

// Double-click-to-maximize is handled natively by Tauri on `data-tauri-drag-region`
// elements (buttons are excluded), so no custom handler here.
export function TitleBar({ platform, inactive, onClose, onMinimize }: TitleBarProps) {
  return (
    <div className={styles.bar} data-tauri-drag-region>
      <div className={styles.drag} data-tauri-drag-region />
      {/* macOS draws its own buttons over the left of the bar. */}
      {platform === "macos" ? null : (
        <WindowButtons inactive={inactive} onClose={onClose} onMinimize={onMinimize} />
      )}
    </div>
  );
}
