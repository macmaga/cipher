import { useEffect, useState } from "react";
import { RestartBanner } from "./components/window/RestartBanner";
import { WindowFrame } from "./components/window/WindowFrame";
import { useWindowStyleApi } from "./lib/WindowStyleApiContext";
import { isWindowStyleShortcut, toggleStyle, type WindowStyle } from "./lib/windowStyle";

function App() {
  const api = useWindowStyleApi();
  // The window was created with this style; it only changes after a restart.
  const [windowStyle, setWindowStyle] = useState<WindowStyle>("opaque");
  const [showBanner, setShowBanner] = useState(false);
  // Style the next launch will use (differs from windowStyle once toggled).
  const [pendingStyle, setPendingStyle] = useState<WindowStyle | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get()
      .then((s) => {
        if (!cancelled) setWindowStyle(s);
      })
      .catch((err) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, [api]);

  // TEMPORARY (phase 2): replaced by the Appearance panel in phase 7
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isWindowStyleShortcut(e)) return;
      e.preventDefault();
      const next = toggleStyle(pendingStyle ?? windowStyle);
      api
        .set(next)
        .then((restartNeeded) => {
          setPendingStyle(next);
          if (restartNeeded) setShowBanner(true);
        })
        .catch((err) => console.error(err));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [api, windowStyle, pendingStyle]);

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
