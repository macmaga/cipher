import type { Answer, FillTab, PageMessage } from "../protocol";
import { fillFromToolbar, startContent } from "./content";

const send = (message: PageMessage) =>
  chrome.runtime.sendMessage<PageMessage, Answer | null>(message);

startContent(send);

// Only our own toolbar window can send this: web pages have no way to reach it.
chrome.runtime.onMessage.addListener((message: FillTab, _sender, respond) => {
  if (message.type !== "fill_from_toolbar") return false;
  fillFromToolbar(message.id, send).then(respond, () => respond({ type: "refused" }));
  return true;
});
