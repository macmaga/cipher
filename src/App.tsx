import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { RestartBanner } from "./components/window/RestartBanner";
import { WindowFrame } from "./components/window/WindowFrame";
import { startActivityReporter } from "./lib/activity";
import { reportActivity } from "./lib/api";
import { useWindowStyleApi } from "./lib/WindowStyleApiContext";
import { isWindowStyleShortcut, toggleStyle, type WindowStyle } from "./lib/windowStyle";

function App() {
  const api = useWindowStyleApi();
  // The window was created with this style; it only changes after a restart.
  const [windowStyle, setWindowStyle] = useState<WindowStyle>("opaque");
  const [showBanner, setShowBanner] = useState(false);
  // Style the next launch will use; null until get() has resolved.
  const pendingStyle = useRef<WindowStyle | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get()
      .then((s) => {
        if (cancelled) return;
        pendingStyle.current = s;
        setWindowStyle(s);
      })
      .catch((err) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Lets global.css paint an opaque backdrop behind the frame (no white flash, no square corners).
  useEffect(() => {
    document.documentElement.dataset.windowStyle = windowStyle;
  }, [windowStyle]);

  // TEMPORARY (phase 2): replaced by the Appearance panel in phase 7
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isWindowStyleShortcut(e)) return;
      e.preventDefault();
      if (pendingStyle.current === null) return;
      const next = toggleStyle(pendingStyle.current);
      pendingStyle.current = next;
      api
        .set(next)
        .then((restartNeeded) => setShowBanner(restartNeeded))
        .catch((err) => {
          pendingStyle.current = toggleStyle(next);
          console.error(err);
        });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [api]);

  useEffect(() => {
    if (!isTauri()) return;
    return startActivityReporter(reportActivity);
  }, []);

  return (
    <WindowFrame windowStyle={windowStyle}>
      <main style={{ height: "100%", display: "grid", placeItems: "center" }}>Cipher</main>
      {showBanner && (
        <RestartBanner
          onRestart={() => void api.restart().catch((err) => console.error(err))}
          onDismiss={() => setShowBanner(false)}
        />
      )}
    </WindowFrame>
  );
}

export default App;
