import type { MouseEvent } from "react";
import { useWindowControls } from "../../lib/WindowControlsContext";
import type { Platform } from "../../lib/platform";
import { TrafficLights } from "./TrafficLights";
import styles from "./TitleBar.module.css";

interface TitleBarProps {
  platform: Platform;
  inactive: boolean;
  onClose: () => void;
  onMinimize: () => void;
}

export function TitleBar({ platform, inactive, onClose, onMinimize }: TitleBarProps) {
  const controls = useWindowControls();

  function onDoubleClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as Element;
    // Only the empty bar (or an explicit drag region) toggles; never a button.
    const isEmptyArea =
      target === event.currentTarget || target.hasAttribute("data-tauri-drag-region");
    if (isEmptyArea && !target.closest("button")) void controls.toggleMaximize();
  }

  return (
    <div className={styles.bar} data-tauri-drag-region onDoubleClick={onDoubleClick}>
      {platform === "macos" ? (
        <div className={styles.nativeSpacer} data-tauri-drag-region />
      ) : (
        <TrafficLights inactive={inactive} onClose={onClose} onMinimize={onMinimize} />
      )}
      <div className={styles.drag} data-tauri-drag-region />
    </div>
  );
}
