import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { RestartBanner } from "./components/window/RestartBanner";
import { WindowFrame } from "./components/window/WindowFrame";
import fr from "./i18n/fr.json";
import { startActivityReporter } from "./lib/activity";
import { useClient } from "./lib/ClientContext";
import { errorMessage } from "./lib/errors";
import { useWindowStyleApi } from "./lib/WindowStyleApiContext";
import { isWindowStyleShortcut, toggleStyle, type WindowStyle } from "./lib/windowStyle";
import { Lock } from "./screens/Lock";
import { Main } from "./screens/Main";
import { Onboarding } from "./screens/Onboarding";
import { Restore } from "./screens/Restore";
import { AlertBanner } from "./components/ui/AlertBanner";
import { VaultProvider, useVault } from "./store/VaultStore";
import styles from "./App.module.css";

/** Lock transition: blur 0 -> 20 px on the vault UI, lock screen fades in (spec 5.3). */
const LOCK_MS = 250;
const LOCK_S = LOCK_MS / 1000;

function VaultScreens() {
  const { status, refreshStatus } = useVault();
  const reduced = useReducedMotion();
  const [error, setError] = useState<string | null>(null);

  // True while the (already emptied) vault UI blurs out behind the lock screen.
  const [locking, setLocking] = useState(false);
  const [prevStatus, setPrevStatus] = useState(status);
  if (prevStatus !== status) {
    setPrevStatus(status);
    setLocking(prevStatus === "unlocked" && status === "locked");
  }

  // Unmount the vault UI once the transition is over.
  useEffect(() => {
    if (!locking) return;
    const id = setTimeout(() => setLocking(false), LOCK_MS);
    return () => clearTimeout(id);
  }, [locking]);

  // The error (and its banner) is cleared only once a refresh succeeds.
  const reload = useCallback(() => {
    refreshStatus().then(
      () => setError(null),
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [refreshStatus]);

  useEffect(() => {
    reload();
  }, [reload]);

  if (status === null) {
    return (
      <main className={styles.splash} aria-busy={error === null}>
        {fr.app.name}
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
      </main>
    );
  }

  let screen = null;
  if (status === "no_vault") screen = <Onboarding onCreated={reload} />;
  else if (status === "restorable") screen = <Restore onRestored={reload} />;
  else if (status === "locked") screen = <Lock onUnlocked={reload} />;

  const showMain = status === "unlocked" || locking;
  const lockedOut = reduced ? { opacity: 0 } : { filter: "blur(20px)" };

  return (
    <div className={styles.stage}>
      {showMain ? (
        <motion.div
          key="main"
          className={styles.layer}
          inert={locking}
          aria-hidden={locking ? true : undefined}
          initial={false}
          animate={locking ? lockedOut : { opacity: 1, filter: "blur(0px)" }}
          transition={{ duration: LOCK_S, ease: "easeOut" }}
        >
          <Main />
        </motion.div>
      ) : null}
      {screen !== null ? (
        <motion.div
          key={status}
          className={styles.layer}
          initial={locking ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: LOCK_S, ease: "easeOut" }}
        >
          {screen}
        </motion.div>
      ) : null}
      {/* A status refresh failed after the first load (unlock, create, restore). */}
      {error !== null ? (
        <AlertBanner
          className={styles.banner}
          title={fr.app.statusError}
          message={error}
          onRetry={reload}
        />
      ) : null}
    </div>
  );
}

function App() {
  const api = useWindowStyleApi();
  const client = useClient();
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

  useEffect(() => startActivityReporter(() => client.reportActivity()), [client]);

  return (
    <WindowFrame windowStyle={windowStyle}>
      <VaultProvider>
        <VaultScreens />
      </VaultProvider>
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
