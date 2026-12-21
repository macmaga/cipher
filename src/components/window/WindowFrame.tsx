import { useAnimate } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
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
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const reduced = useSyncExternalStore(subscribeReduced, getReduced, () => false);
  const [focused, setFocused] = useState(true);
  const exiting = useRef(false);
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
    void controls.show();
    void play("open");
  }, [controls, play]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void controls
      .onFocusChanged((isFocused) => {
        setFocused(isFocused);
        if (isFocused && minimized.current) {
          minimized.current = false;
          void play("restore");
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [controls, play]);

  async function onClose() {
    if (exiting.current) return;
    exiting.current = true;
    await play("close");
    await controls.close();
  }

  async function onMinimize() {
    if (exiting.current) return;
    exiting.current = true;
    try {
      await play("minimize");
      minimized.current = true;
      await controls.minimize();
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
