import { createBackground, type RelayPort } from "./background-core";
import { browserName } from "./browser-name";
import { getToken, setToken } from "./token-store";

/** Set by the build: the relay of Cipher, or the one of its test mode. */
declare const __HOST_NAME__: string;

const background = createBackground({
  connect: (): RelayPort => {
    const port = chrome.runtime.connectNative(__HOST_NAME__);
    // Read, so that the browser does not log it: a relay that is not there is expected.
    port.onDisconnect.addListener(() => void chrome.runtime.lastError);
    return port;
  },
  getToken,
  setToken,
  browserName: browserName(navigator),
  ownUrl: chrome.runtime.getURL(""),
});

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  // `null` on failure: no detail of an error leaves this file.
  background.handle(message, sender).then(respond, () => respond(null));
  return true;
});
