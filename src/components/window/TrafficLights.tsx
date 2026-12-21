import type { MouseEvent } from "react";
import fr from "../../i18n/fr.json";
import { useWindowControls } from "../../lib/WindowControlsContext";
import styles from "./TrafficLights.module.css";

interface TrafficLightsProps {
  inactive: boolean;
  onClose: () => void;
  onMinimize: () => void;
}

const svgProps = {
  viewBox: "0 0 12 12",
  width: 12,
  height: 12,
  fill: "none",
  stroke: "rgba(0, 0, 0, 0.5)",
  strokeWidth: 1.4,
  strokeLinecap: "round",
  "aria-hidden": "true",
  focusable: "false",
} as const;

export function TrafficLights({ inactive, onClose, onMinimize }: TrafficLightsProps) {
  const controls = useWindowControls();

  async function onMaximize(event: MouseEvent<HTMLButtonElement>) {
    if (event.altKey) {
      await controls.setFullscreen(!(await controls.isFullscreen()));
    } else {
      await controls.toggleMaximize();
    }
  }

  return (
    <div className={styles.group} role="group" data-inactive={inactive ? "" : undefined}>
      <button
        type="button"
        className={`${styles.light} ${styles.close}`}
        aria-label={fr.window.close}
        onClick={onClose}
      >
        <svg {...svgProps}>
          <path d="M3.2 3.2l5.6 5.6M8.8 3.2L3.2 8.8" />
        </svg>
      </button>
      <button
        type="button"
        className={`${styles.light} ${styles.minimize}`}
        aria-label={fr.window.minimize}
        onClick={onMinimize}
      >
        <svg {...svgProps}>
          <path d="M2.8 6h6.4" />
        </svg>
      </button>
      <button
        type="button"
        className={`${styles.light} ${styles.maximize}`}
        aria-label={fr.window.maximize}
        onClick={(e) => void onMaximize(e).catch((err) => console.error(err))}
      >
        <svg {...svgProps} stroke="none">
          <path d="M2.6 2.6h4.2L2.6 6.8z" fill="rgba(0, 0, 0, 0.5)" />
          <path d="M9.4 9.4H5.2l4.2-4.2z" fill="rgba(0, 0, 0, 0.5)" />
        </svg>
      </button>
    </div>
  );
}
