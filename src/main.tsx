import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { WindowControlsProvider } from "./lib/WindowControlsContext";
import { WindowStyleApiProvider } from "./lib/WindowStyleApiContext";
import { createWindowControls } from "./lib/window";
import { createWindowStyleApi } from "./lib/windowStyle";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./styles/global.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WindowControlsProvider controls={createWindowControls()}>
      <WindowStyleApiProvider api={createWindowStyleApi()}>
        <App />
      </WindowStyleApiProvider>
    </WindowControlsProvider>
  </React.StrictMode>,
);
