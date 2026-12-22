import { motion, MotionConfig, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { RestartBanner } from "./components/window/RestartBanner";
import { WindowFrame } from "./components/window/WindowFrame";
import { t } from "./i18n";
import { startActivityReporter } from "./lib/activity";
import { useClient } from "./lib/ClientContext";
import { errorMessage } from "./lib/errors";
import { usePreferences } from "./lib/PreferencesContext";
import { useWindowStyleState, WindowStyleStateProvider } from "./lib/WindowStyleStateContext";
import { Lock } from "./screens/Lock";
import { Main } from "./screens/Main";
import { Onboarding } from "./screens/Onboarding";
import { Restore } from "./screens/Restore";
import { AlertBanner } from "./components/ui/AlertBanner";
import { Button } from "./components/ui/Button";
import { VaultProvider, useVault } from "./store/VaultStore";
import styles from "./App.module.css";

/** Lock transition: blur 0 -> 20 px on the vault UI, lock screen fades in (spec 5.3). */
const LOCK_MS = 250;
const LOCK_S = LOCK_MS / 1000;

function VaultScreens() {
  const { status, refreshStatus, passwordChanged } = useVault();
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
        {t.app.name}
        {error !== null ? (
          <>
            <p role="alert" className={styles.error}>
              {error}
            </p>
            <Button variant="secondary" onClick={reload}>
              {t.ui.retry}
            </Button>
          </>
        ) : null}
      </main>
    );
  }

  let screen = null;
  if (status === "no_vault") screen = <Onboarding onCreated={reload} />;
  else if (status === "restorable") screen = <Restore onRestored={reload} />;
  else if (status === "locked")
    screen = <Lock onUnlocked={reload} passwordChanged={passwordChanged} />;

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
          title={t.app.statusError}
          message={error}
          onRetry={reload}
        />
      ) : null}
    </div>
  );
}

function AppFrame() {
  const client = useClient();
  const { preferences } = usePreferences();
  const { effective, restartPending, bannerDismissed, dismissBanner, restart } =
    useWindowStyleState();
  // The window was created with this style; it only changes after a restart.
  const windowStyle = effective ?? "opaque";

  // Lets global.css paint an opaque backdrop behind the frame (no white flash, no square corners).
  useEffect(() => {
    document.documentElement.dataset.windowStyle = windowStyle;
  }, [windowStyle]);

  useEffect(() => startActivityReporter(() => client.reportActivity()), [client]);

  return (
    <WindowFrame windowStyle={windowStyle} buttons={preferences.windowButtons}>
      <VaultProvider>
        <VaultScreens />
      </VaultProvider>
      {restartPending && !bannerDismissed && (
        <RestartBanner
          onRestart={() => void restart().catch((err: unknown) => console.error(err))}
          onDismiss={dismissBanner}
        />
      )}
    </WindowFrame>
  );
}

function App() {
  return (
    // Slides and zooms are dropped when the system asks for less motion (fades stay).
    <MotionConfig reducedMotion="user">
      <WindowStyleStateProvider>
        <AppFrame />
      </WindowStyleStateProvider>
    </MotionConfig>
  );
}

export default App;
