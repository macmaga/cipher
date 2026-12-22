import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { t } from "../../i18n";
import type { WindowButtonsLook } from "../../lib/api";
import { useWindowControls } from "../../lib/WindowControlsContext";
import styles from "./WindowButtons.module.css";

interface WindowButtonsProps {
  look: WindowButtonsLook;
  inactive: boolean;
  onClose: () => void;
  onMinimize: () => void;
}

type Action = "minimize" | "maximize" | "close";

/** Buttons in display order: close first on the left (Apple), close last on the right (Windows). */
const ORDER: Record<WindowButtonsLook, readonly Action[]> = {
  windows: ["minimize", "maximize", "close"],
  apple: ["close", "minimize", "maximize"],
};

const hidden = { "aria-hidden": "true", focusable: "false" } as const;

/** 10x10 line icons, half-pixel aligned so that the 1 px strokes stay sharp. */
function WindowsIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 10 10" width={10} height={10} fill="none" stroke="currentColor" {...hidden}>
      <path d={d} />
    </svg>
  );
}

const APPLE_STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 1.4 } as const;

/** Symbols of the round buttons, shown when the pointer is over the group. */
function AppleIcon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 12 12" width={12} height={12} strokeLinecap="round" {...hidden}>
      {children}
    </svg>
  );
}

function icon(look: WindowButtonsLook, action: Action, maximized: boolean) {
  if (look === "windows") {
    if (action === "minimize") return <WindowsIcon d="M0 5.5h10" />;
    if (action === "close") return <WindowsIcon d="M0.5 0.5l9 9M9.5 0.5l-9 9" />;
    return (
      <WindowsIcon d={maximized ? "M0.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" : "M0.5 0.5h9v9h-9z"} />
    );
  }
  if (action === "minimize") {
    return (
      <AppleIcon>
        <path d="M2.8 6h6.4" {...APPLE_STROKE} />
      </AppleIcon>
    );
  }
  if (action === "close") {
    return (
      <AppleIcon>
        <path d="M3.2 3.2l5.6 5.6M8.8 3.2L3.2 8.8" {...APPLE_STROKE} />
      </AppleIcon>
    );
  }
  // Two triangles pointing outwards (maximize) or inwards (restore).
  return (
    <AppleIcon>
      <path d={maximized ? "M5.6 5.6H1.8l3.8-3.8z" : "M2.6 2.6h4.2L2.6 6.8z"} fill="currentColor" />
      <path
        d={maximized ? "M6.4 6.4h3.8l-3.8 3.8z" : "M9.4 9.4H5.2l4.2-4.2z"}
        fill="currentColor"
      />
    </AppleIcon>
  );
}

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

/** Title bar buttons in the chosen look (Windows and Linux; macOS keeps its native ones). */
export function WindowButtons({ look, inactive, onClose, onMinimize }: WindowButtonsProps) {
  const controls = useWindowControls();
  const maximized = useMaximized();

  async function onMaximize(event: MouseEvent<HTMLButtonElement>) {
    if (event.altKey) {
      await controls.setFullscreen(!(await controls.isFullscreen()));
    } else {
      await controls.toggleMaximize();
    }
  }

  const actions: Record<
    Action,
    { label: string; run: (e: MouseEvent<HTMLButtonElement>) => void }
  > = {
    minimize: { label: t.window.minimize, run: onMinimize },
    maximize: {
      label: maximized ? t.window.restore : t.window.maximize,
      run: (e) => void onMaximize(e).catch((err: unknown) => console.error(err)),
    },
    close: { label: t.window.close, run: onClose },
  };

  return (
    <div
      className={styles.group}
      role="group"
      data-look={look}
      data-inactive={inactive ? "" : undefined}
    >
      {ORDER[look].map((action) => (
        <button
          key={action}
          type="button"
          className={styles.button}
          data-action={action}
          aria-label={actions[action].label}
          onClick={actions[action].run}
        >
          {icon(look, action, maximized)}
        </button>
      ))}
    </div>
  );
}
