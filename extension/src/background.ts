import { createBackground, type RelayPort } from "./background-core";
import { browserName } from "./browser-name";

/** Set by the build: the relay of Cipher, or the one of its test mode. */
declare const __HOST_NAME__: string;

const TOKEN = "token";

// Web pages run our content script in their own process: it must not be able to read the token.
const ready = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const background = createBackground({
  connect: (): RelayPort => {
    const port = chrome.runtime.connectNative(__HOST_NAME__);
    // Read, so that the browser does not log it: a relay that is not there is expected.
    port.onDisconnect.addListener(() => void chrome.runtime.lastError);
    return port;
  },
  getToken: async () => {
    await ready;
    const { [TOKEN]: token } = await chrome.storage.local.get(TOKEN);
    return typeof token === "string" ? token : null;
  },
  setToken: async (token) => {
    await ready;
    await (token === null
      ? chrome.storage.local.remove(TOKEN)
      : chrome.storage.local.set({ [TOKEN]: token }));
  },
  browserName: browserName(navigator),
  ownUrl: chrome.runtime.getURL(""),
});

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  // `null` on failure: no detail of an error leaves this file.
  background.handle(message, sender).then(respond, () => respond(null));
  return true;
});
