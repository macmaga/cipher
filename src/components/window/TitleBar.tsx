import type { Platform } from "../../lib/platform";
import { TrafficLights } from "./TrafficLights";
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
      {platform === "macos" ? (
        <div className={styles.nativeSpacer} data-tauri-drag-region />
      ) : (
        <TrafficLights inactive={inactive} onClose={onClose} onMinimize={onMinimize} />
      )}
      <div className={styles.drag} data-tauri-drag-region />
    </div>
  );
}
