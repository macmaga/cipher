import { isTauri } from "@tauri-apps/api/core";
import React, { type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { t } from "./i18n";
import { ClientProvider } from "./lib/ClientContext";
import { realClient, type ApiClient } from "./lib/client";
import { PreferencesProvider } from "./lib/PreferencesContext";
import { bootstrapPreferences } from "./lib/theme";
import { WindowControlsProvider } from "./lib/WindowControlsContext";
import { WindowStyleApiProvider } from "./lib/WindowStyleApiContext";
import { createWindowControls } from "./lib/window";
import { createWindowStyleApi } from "./lib/windowStyle";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./styles/global.css";

// Fake master password of the browser-only demo vault (dev builds only).
const DEMO_PASSWORD = "demo-cipher-2026";

async function pickClient(): Promise<ApiClient | null> {
  if (isTauri()) return realClient;
  // `import.meta.env.DEV` is false in production builds: Vite drops this branch, so the
  // demo client and its sample data never reach dist/.
  if (import.meta.env.DEV) {
    const { startDemo } = await import("./lib/demoClient");
    // ?demo=new (onboarding) or ?demo=locked (lock screen); default: unlocked with fake data.
    const mode = new URLSearchParams(window.location.search).get("demo");
    const client = await startDemo(mode, DEMO_PASSWORD);
    // No password in any log, even a fake one.
    console.info("Cipher demo mode (fake data). Master password: DEMO_PASSWORD in src/main.tsx");
    return client;
  }
  return null;
}

/** Test mode panel (`pnpm admin`): dropped from production builds like the demo above. */
async function loadAdminPanel(): Promise<ReactNode> {
  if (import.meta.env.DEV && import.meta.env.MODE === "admin-test" && isTauri()) {
    const [{ AdminPanel }, { adminApi }] = await Promise.all([
      import("./admin/AdminPanel"),
      import("./admin/adminApi"),
    ]);
    return <AdminPanel api={adminApi} restart={() => window.location.reload()} />;
  }
  return null;
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

void pickClient().then(async (client) => {
  if (client === null) {
    root.render(
      <p style={{ margin: 0, padding: 24, fontFamily: "var(--font-stack)" }}>
        {t.app.tauriRequired}
      </p>,
    );
    return;
  }
  const adminPanel = await loadAdminPanel();
  // Theme, accent and background are applied before the first render (no flash).
  await bootstrapPreferences(client, (preferences) => {
    root.render(
      <React.StrictMode>
        <ClientProvider client={client}>
          <PreferencesProvider initial={preferences}>
            <WindowControlsProvider controls={createWindowControls()}>
              <WindowStyleApiProvider api={createWindowStyleApi()}>
                <App />
                {adminPanel}
              </WindowStyleApiProvider>
            </WindowControlsProvider>
          </PreferencesProvider>
        </ClientProvider>
      </React.StrictMode>,
    );
  });
});
