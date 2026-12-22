import { useEffect, useRef, useState, type ReactNode } from "react";
import type { WindowButtonsLook } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { useWindowControls } from "../../lib/WindowControlsContext";
import { currentPlatform, type Platform } from "../../lib/platform";
import { TitleBar } from "./TitleBar";
import styles from "./WindowFrame.module.css";

interface WindowFrameProps {
  platform?: Platform;
  windowStyle?: "transparent" | "opaque";
  buttons?: WindowButtonsLook;
  children: ReactNode;
}

/**
 * Window chrome around the app. The content is never faded or scaled when the window opens,
 * minimizes, hides or comes back: that would show the empty page behind it (a white flash with
 * the light theme). The system animates its windows itself.
 */
export function WindowFrame({
  platform = currentPlatform(),
  windowStyle = "opaque",
  buttons = "windows",
  children,
}: WindowFrameProps) {
  const controls = useWindowControls();
  const client = useClient();
  const [focused, setFocused] = useState(true);
  const leaving = useRef(false);

  useEffect(() => {
    controls.show().catch((e: unknown) => console.error("show failed", e));
  }, [controls]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    controls
      .onFocusChanged(setFocused)
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((e: unknown) => console.error("focus subscription failed", e));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [controls]);

  /** One exit at a time: further clicks are ignored until Rust or the system answers. */
  async function leave(name: string, action: () => Promise<unknown>) {
    if (leaving.current) return;
    leaving.current = true;
    try {
      await action();
    } catch (e) {
      console.error(`${name} failed`, e);
    } finally {
      leaving.current = false;
    }
  }

  return (
    <div className={styles.frame} data-window-style={windowStyle}>
      <TitleBar
        platform={platform}
        buttons={buttons}
        inactive={!focused}
        // Rust locks the vault and clears the clipboard, then quits or hides the window.
        onClose={() => void leave("close", () => client.closeMainWindow())}
        // Lock on minimize is done by Rust for every minimize (button, keyboard, taskbar).
        onMinimize={() => void leave("minimize", () => controls.minimize())}
      />
      <div className={styles.content}>{children}</div>
    </div>
  );
}
