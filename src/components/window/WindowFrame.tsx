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
      // Rust locks the vault and clears the clipboard, then quits or hides the window.
      const outcome = await client.closeMainWindow();
      if (outcome === "quit") return; // process ending: keep ignoring further clicks
      if (outcome === "hidden") {
        // Shown again from the tray or a second launch: focus/visibility restores the content.
        minimized.current = true;
        return;
      }
      exiting.current = false;
      await play("restore");
    } catch (e) {
      console.error("close failed", e);
      exiting.current = false;
      await play("restore");
    }
  }

  async function lockOnMinimize(): Promise<boolean> {
    try {
      return (await client.getPreferences()).lockOnMinimize;
    } catch (e) {
      console.error("preferences unavailable", e);
      return false;
    }
  }

  async function onMinimize() {
    if (exiting.current) return;
    exiting.current = true;
    try {
      if (await lockOnMinimize()) await client.lockVault();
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
