import { useEffect, useState, type MouseEvent } from "react";
import { t } from "../../i18n";
import { useWindowControls } from "../../lib/WindowControlsContext";
import styles from "./WindowButtons.module.css";

interface WindowButtonsProps {
  inactive: boolean;
  onClose: () => void;
  onMinimize: () => void;
}

// 10x10 line icons, half-pixel aligned so that the 1 px strokes stay sharp.
const svgProps = {
  viewBox: "0 0 10 10",
  width: 10,
  height: 10,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1,
  "aria-hidden": "true",
  focusable: "false",
} as const;

/** Whether the window is maximized, whatever maximized it (button, double-click, Win+Up). */
function useMaximized(): boolean {
  const controls = useWindowControls();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    const read = () => {
      controls.isMaximized().then(
        (value) => alive && setMaximized(value),
        (e: unknown) => console.error("isMaximized failed", e),
      );
    };
    read();
    controls.onResized(read).then(
      (fn) => {
        if (alive) unlisten = fn;
        else fn();
      },
      (e: unknown) => console.error("resize subscription failed", e),
    );
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [controls]);
  return maximized;
}

/** Windows-style caption buttons, top right (Windows and Linux; macOS keeps its native ones). */
export function WindowButtons({ inactive, onClose, onMinimize }: WindowButtonsProps) {
  const controls = useWindowControls();
  const maximized = useMaximized();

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
        className={styles.button}
        aria-label={t.window.minimize}
        onClick={onMinimize}
      >
        <svg {...svgProps}>
          <path d="M0 5.5h10" />
        </svg>
      </button>
      <button
        type="button"
        className={styles.button}
        aria-label={maximized ? t.window.restore : t.window.maximize}
        onClick={(e) => void onMaximize(e).catch((err: unknown) => console.error(err))}
      >
        <svg {...svgProps}>
          {maximized ? (
            <path d="M0.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" />
          ) : (
            <path d="M0.5 0.5h9v9h-9z" />
          )}
        </svg>
      </button>
      <button
        type="button"
        className={`${styles.button} ${styles.close}`}
        aria-label={t.window.close}
        onClick={onClose}
      >
        <svg {...svgProps}>
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </svg>
      </button>
    </div>
  );
}
