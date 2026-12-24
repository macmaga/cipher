// The user can take the access to web pages back, in Firefox and in the others.
export const PAGES = ["http://*/*", "https://*/*"];

export const hasAccess = () => chrome.permissions.contains({ origins: PAGES });
/** Only from a click. */
export const askAccess = () => chrome.permissions.request({ origins: PAGES });
