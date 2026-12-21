import { isTauri } from "@tauri-apps/api/core";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import fr from "./i18n/fr.json";
import { ClientProvider } from "./lib/ClientContext";
import { realClient, type ApiClient } from "./lib/client";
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
    console.info(`Cipher demo mode (fake data). Master password: ${DEMO_PASSWORD}`);
    return client;
  }
  return null;
}

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

void pickClient().then((client) => {
  if (client === null) {
    root.render(
      <p style={{ margin: 0, padding: 24, fontFamily: "var(--font-stack)" }}>
        {fr.app.tauriRequired}
      </p>,
    );
    return;
  }
  root.render(
    <React.StrictMode>
      <ClientProvider client={client}>
        <WindowControlsProvider controls={createWindowControls()}>
          <WindowStyleApiProvider api={createWindowStyleApi()}>
            <App />
          </WindowStyleApiProvider>
        </WindowControlsProvider>
      </ClientProvider>
    </React.StrictMode>,
  );
});
