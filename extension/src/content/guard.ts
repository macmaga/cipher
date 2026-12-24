// A trapped page may hide the menu, or cover it, to steal a click. Such a menu is not trusted.

/** A real gesture of the user, not one played by the page. In an object so that tests replace it. */
export const events = { isReal: (event: Event) => event.isTrusted };

export interface Shown {
  host: HTMLElement;
  /** Where the menu was put. */
  rect: { left: number; top: number; width: number; height: number };
  /** Its own style, as we wrote it: the page may add to it, and blank the text for example. */
  style: string | null;
  /** What the browser says it really draws; null while unknown or where it cannot tell. */
  seen: boolean | null;
}

const NEUTRAL: [string, string[]][] = [
  ["opacity", ["1", ""]],
  ["filter", ["none", ""]],
  ["transform", ["none", ""]],
  ["translate", ["none", ""]],
  ["scale", ["none", ""]],
  ["rotate", ["none", ""]],
  ["perspective", ["none", ""]],
  ["clip-path", ["none", ""]],
  ["mask-image", ["none", ""]],
  ["mix-blend-mode", ["normal", ""]],
  ["visibility", ["visible", ""]],
  ["zoom", ["1", "normal", ""]],
];

function isPlain(el: Element): boolean {
  const style = getComputedStyle(el);
  return NEUTRAL.every(([name, values]) => values.includes(style.getPropertyValue(name)));
}

/** The style of a page can add text to the host itself, over the menu. */
const hasAddedText = (el: Element) =>
  ["::before", "::after"].some(
    (pseudo) => !["none", "normal", ""].includes(getComputedStyle(el, pseudo).content),
  );

/**
 * The page and the hidden parts of its elements. Firefox shows the closed ones to extensions, and
 * does not say what it draws; the others do (see `watchDrawing`).
 */
function* scopes(from: Document | ShadowRoot): Generator<Document | ShadowRoot> {
  yield from;
  if (canWatchDrawing()) return;
  for (const el of from.querySelectorAll<Element & { openOrClosedShadowRoot?: ShadowRoot | null }>(
    "*",
  )) {
    const root = el.openOrClosedShadowRoot ?? el.shadowRoot;
    if (root) yield* scopes(root);
  }
}

/** During such a transition, pictures of the page are drawn over everything. */
function inTransition(): boolean {
  try {
    return document.documentElement.matches(":active-view-transition");
  } catch {
    // A browser without them.
    return false;
  }
}

/** Rounded corners are not part of the menu. */
const INSET = 6;

export function isTrustworthy({ host, rect, style, seen }: Shown): boolean {
  if (document.visibilityState !== "visible" || seen === false) return false;
  if (!host.isConnected || !host.matches(":popover-open")) return false;
  if (host.getAttribute("style") !== style) return false;
  if (![document.documentElement, document.body, host].every(isPlain)) return false;
  if (hasAddedText(host) || inTransition() || document.fullscreenElement) return false;
  for (const scope of scopes(document)) {
    for (const other of scope.querySelectorAll(":popover-open, :modal")) {
      if (other !== host) return false;
    }
  }
  const { left, top, right, bottom, width, height } = host.getBoundingClientRect();
  const moved = [left - rect.left, top - rect.top, width - rect.width, height - rect.height];
  if (moved.some((distance) => Math.abs(distance) > 1)) return false;
  const points = [
    [left + INSET, top + INSET],
    [right - INSET, top + INSET],
    [left + INSET, bottom - INSET],
    [right - INSET, bottom - INSET],
    [(left + right) / 2, (top + bottom) / 2],
  ];
  return points.every(([x, y]) => document.elementsFromPoint(x, y)[0] === host);
}

/** Follows whether the browser really draws `el`: also sees what lets clicks through. */
export function watchDrawing(el: Element, onChange: (seen: boolean) => void): () => void {
  if (typeof IntersectionObserverEntry === "undefined") return () => {};
  if (!("isVisible" in IntersectionObserverEntry.prototype)) return () => {};
  const options = { trackVisibility: true, delay: 100, threshold: [0, 1] };
  const observer = new IntersectionObserver((entries) => {
    const entry = entries.at(-1) as
      (IntersectionObserverEntry & { isVisible: boolean }) | undefined;
    if (entry) onChange(entry.isVisible);
  }, options);
  observer.observe(el);
  return () => observer.disconnect();
}

/** True when `watchDrawing` will answer in this browser. */
export const canWatchDrawing = () =>
  typeof IntersectionObserverEntry !== "undefined" &&
  "isVisible" in IntersectionObserverEntry.prototype;
