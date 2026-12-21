import { useAnimate } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useClient } from "../../lib/ClientContext";
import { useWindowControls } from "../../lib/WindowControlsContext";
import { currentPlatform, type Platform } from "../../lib/platform";
import { TitleBar } from "./TitleBar";
import { windowAnimations, type WindowAnimation } from "./windowAnimations";
import styles from "./WindowFrame.module.css";

interface WindowFrameProps {
  platform?: Platform;
  windowStyle?: "transparent" | "opaque";
  children: ReactNode;
}

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReduced(cb: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(REDUCED_QUERY);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
}

function getReduced() {
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_QUERY).matches;
}

export function WindowFrame({
  platform = currentPlatform(),
  windowStyle = "opaque",
  children,
}: WindowFrameProps) {
  const controls = useWindowControls();
  const client = useClient();
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const reduced = useSyncExternalStore(subscribeReduced, getReduced, () => false);
  const [focused, setFocused] = useState(true);
  const exiting = useRef(false);
  // Content faded out while the window is minimized or hidden in the tray.
  const minimized = useRef(false);

  const set = reduced ? windowAnimations.reducedMotion : windowAnimations;
  const setRef = useRef(set);
  useEffect(() => {
    setRef.current = set;
  }, [set]);

  const play = useCallback(
    async (name: "open" | "close" | "minimize" | "restore") => {
      const anim: WindowAnimation = setRef.current[name];
      await animate(scope.current, anim.keyframes, anim.options);
    },
    [animate, scope],
  );

  useEffect(() => {
    controls.show().catch((e: unknown) => console.error("show failed", e));
    void play("open");
  }, [controls, play]);

  const restore = useCallback(() => {
    if (!minimized.current) return;
    minimized.current = false;
    exiting.current = false;
    void play("restore");
  }, [play]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    controls
      .onFocusChanged((isFocused) => {
        setFocused(isFocused);
        if (isFocused) restore();
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((e: unknown) => console.error("focus subscription failed", e));
    const onVisibility = () => {
      if (document.visibilityState === "visible") restore();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      unlisten?.();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [controls, restore]);

  async function onClose() {
    if (exiting.current) return;
    exiting.current = true;
    try {
      await play("close");
      // Content faded out: from now on, a re-show (tray, second launch) restores it, even if it
      // happens before the command answers.
      minimized.current = true;
      // Rust locks the vault and clears the clipboard, then quits or hides the window.
      const outcome = await client.closeMainWindow();
      if (outcome === "quit") {
        // Process ending: stay faded and keep ignoring further clicks.
        minimized.current = false;
        exiting.current = true;
        return;
      }
      if (outcome === "hidden") return; // restored on re-show (or already restored)
      restoreAfterClose();
    } catch (e) {
      console.error("close failed", e);
      restoreAfterClose();
    }
  }

  /** The window stayed shown: bring the content back unless a re-show already did. */
  function restoreAfterClose() {
    if (minimized.current) restore();
    else exiting.current = false;
  }

  async function onMinimize() {
    if (exiting.current) return;
    exiting.current = true;
    try {
      // Lock on minimize is done by Rust for every minimize (button, keyboard, taskbar).
      await play("minimize");
      minimized.current = true;
      await controls.minimize();
    } catch (e) {
      console.error("minimize failed", e);
      minimized.current = false;
      exiting.current = false;
      await play("restore");
    } finally {
      exiting.current = false;
    }
  }

  return (
    <div
      ref={scope}
      className={styles.frame}
      data-motion={reduced ? "reduced" : "full"}
      data-window-style={windowStyle}
    >
      <TitleBar
        platform={platform}
        inactive={!focused}
        onClose={() => void onClose()}
        onMinimize={() => void onMinimize()}
      />
      <div className={styles.content}>{children}</div>
    </div>
  );
}
