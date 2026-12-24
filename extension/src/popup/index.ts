import { askAccess, hasAccess } from "../access";
import type { FillResult, FillTab, OwnMessage } from "../protocol";
import { startPopup } from "./popup";

const LINK = "#relier";

void startPopup(document.body, {
  send: (message: OwnMessage) => chrome.runtime.sendMessage(message),
  activeTab: async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id !== undefined && tab.url !== undefined ? { id: tab.id, url: tab.url } : null;
  },
  fillTab: (tabId, id) => {
    const message: FillTab = { type: "fill_from_toolbar", id };
    return chrome.tabs
      .sendMessage<FillTab, { type: FillResult }>(tabId, message, { frameId: 0 })
      .catch(() => ({ type: "no_script" }));
  },
  openLinkPage: () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html${LINK}`) });
    window.close();
  },
  hasAccess,
  askAccess,
  close: () => window.close(),
  linking: location.hash === LINK,
});
if (location.hash === LINK) document.documentElement.classList.add("tab");
