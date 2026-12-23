import ids from "./ids.json";

export type Mode = "release" | "test";

const PAGES = ["http://*/*", "https://*/*"];

/** The relay Cipher registers; the test mode has its own, which never reaches a real vault. */
export const hostName = (mode: Mode) =>
  mode === "test" ? "com.macmaga.cipher.test" : "com.macmaga.cipher";

/** `key` is public: it only fixes the identifier. Its private half was never kept. */
export const manifest = (mode: Mode, version: string) => ({
  manifest_version: 3,
  name: mode === "test" ? "Cipher (test)" : "Cipher",
  version,
  description: "Remplit vos mots de passe enregistrés dans Cipher, sur cet ordinateur.",
  key: ids[mode].key,
  minimum_chrome_version: "126",
  icons: { 32: "icon-32.png", 128: "icon-128.png" },
  action: { default_popup: "popup.html", default_icon: { 32: "icon-32.png" } },
  background: { service_worker: "background.js" },
  permissions: ["nativeMessaging", "storage"],
  host_permissions: PAGES,
  content_scripts: [
    { matches: PAGES, js: ["content.js"], run_at: "document_idle", all_frames: false },
  ],
  content_security_policy: {
    extension_pages:
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  },
});
