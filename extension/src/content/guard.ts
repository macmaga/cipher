// A trapped page may hide the menu, or cover it, to steal a click. Such a menu is not trusted.

/** A real gesture of the user, not one played by the page. In an object so that tests replace it. */
export const events = { isReal: (event: Event) => event.isTrusted };

export interface Shown {
  host: HTMLElement;
  /** Where the menu was put. */
  rect: { left: number; top: number; width: number };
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

/** Rounded corners are not part of the menu. */
const INSET = 6;

export function isTrustworthy({ host, rect, seen }: Shown): boolean {
  if (document.visibilityState !== "visible" || seen === false) return false;
  if (!host.isConnected || !host.matches(":popover-open")) return false;
  if (![document.documentElement, document.body, host].every(isPlain)) return false;
  for (const other of document.querySelectorAll(":popover-open, :modal")) {
    if (other !== host) return false;
  }
  if (document.fullscreenElement) return false;
  const { left, top, right, bottom, width } = host.getBoundingClientRect();
  const moved = [left - rect.left, top - rect.top, width - rect.width];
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
