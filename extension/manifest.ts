import ids from "./ids.json";

import { PAGES } from "./src/access";

export type Mode = "release" | "test";
export type Browser = "chromium" | "firefox";

/** The relay Cipher registers; the test mode has its own, which never reaches a real vault. */
export const hostName = (mode: Mode) =>
  mode === "test" ? "com.macmaga.cipher.test" : "com.macmaga.cipher";

/** `key` is public: it only fixes the identifier. Its private half was never kept. */
const chromium = (mode: Mode) => ({
  key: ids[mode].key,
  minimum_chrome_version: "126",
  background: { service_worker: "background.js" },
});

/** 140 is the first version that shows the data declaration, which Mozilla requires. */
const firefox = (mode: Mode) => ({
  background: { scripts: ["background.js"] },
  browser_specific_settings: {
    gecko: {
      id: ids[mode].firefox,
      strict_min_version: "140.0",
      // For Mozilla, a program on the same computer is outside the browser: Cipher gets the address
      // of the login page.
      data_collection_permissions: { required: ["browsingActivity"] },
    },
  },
});

interface BrowserKeys {
  key?: string;
  minimum_chrome_version?: string;
  background: { service_worker: string } | { scripts: string[] };
  browser_specific_settings?: ReturnType<typeof firefox>["browser_specific_settings"];
}

export const manifest = (mode: Mode, version: string, browser: Browser = "chromium") => ({
  ...((browser === "firefox" ? firefox(mode) : chromium(mode)) as BrowserKeys),
  manifest_version: 3,
  name: mode === "test" ? "Cipher (test)" : "Cipher",
  version,
  description: "Remplit vos mots de passe enregistrés dans Cipher, sur cet ordinateur.",
  icons: { 32: "icon-32.png", 128: "icon-128.png" },
  action: { default_popup: "popup.html", default_icon: { 32: "icon-32.png" } },
  permissions: ["nativeMessaging"],
  host_permissions: PAGES,
  content_scripts: [
    { matches: PAGES, js: ["content.js"], run_at: "document_idle", all_frames: false },
  ],
  content_security_policy: {
    extension_pages:
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  },
});
