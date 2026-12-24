// The menu under a login field. The page cannot read it (closed root) nor make it lie
// (see `guard.ts`). Styles are set one by one: a site may refuse style tags.
import { canWatchDrawing, events, isTrustworthy, watchDrawing, type Shown } from "./guard";

export interface MenuItem {
  title: string;
  details: string[];
}

export interface MenuContent {
  label: string;
  /** Text above the items. */
  message?: string;
  items: MenuItem[];
}

export interface Menu {
  host: HTMLElement;
  root: ShadowRoot;
  close: () => void;
}

/** A click that was already on its way when the menu appeared is not an answer. */
const SETTLE_MS = 300;
const CHECK_MS = 100;
const MARGIN = 4;

let current: Menu | null = null;
export const currentMenu = () => current;

const LIGHT = { card: "#ffffff", text: "#1d1d1f", soft: "#636368", line: "#d9d9dc", on: "#e5f0fc" };
const DARK = { card: "#2a2a2c", text: "#f5f5f7", soft: "#a1a1a6", line: "#48484a", on: "#24425f" };

function css(el: HTMLElement, styles: Record<string, string>) {
  // Important: no style of the page wins.
  for (const [name, value] of Object.entries(styles))
    el.style.setProperty(name, value, "important");
}

function line(text: string, styles: Record<string, string>): HTMLElement {
  const el = document.createElement("div");
  el.textContent = text;
  css(el, { overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap", ...styles });
  return el;
}

export function openMenu(
  anchor: HTMLElement,
  content: MenuContent,
  onPick: (index: number) => void,
): Menu {
  current?.close();
  const colors = matchMedia?.("(prefers-color-scheme: dark)").matches ? DARK : LIGHT;
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  host.setAttribute("popover", "manual");

  const field = anchor.getBoundingClientRect();
  const width = Math.min(Math.max(field.width, 240), 380, innerWidth - 2 * MARGIN);
  const left = Math.max(MARGIN, Math.min(field.left, innerWidth - width - MARGIN));
  css(host, {
    all: "initial",
    position: "fixed",
    inset: "auto",
    left: `${left}px`,
    top: `${field.bottom + MARGIN}px`,
    width: `${width}px`,
    height: "auto",
    margin: "0",
    padding: "0",
    border: "0",
    // Not a block: "::first-line" in the style of the page would blank the first title.
    display: "grid",
    "grid-template-columns": "100%",
    background: "transparent",
    overflow: "visible",
    "color-scheme": "light dark",
  });

  const panel = document.createElement("div");
  panel.setAttribute("role", "listbox");
  panel.setAttribute("aria-label", content.label);
  css(panel, {
    "box-sizing": "border-box",
    "max-height": "264px",
    "overflow-y": "auto",
    "overscroll-behavior": "contain",
    font: '13px/1.4 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    "text-align": "left",
    color: colors.text,
    background: colors.card,
    border: `1px solid ${colors.line}`,
    "border-radius": "8px",
    "box-shadow": "0 6px 20px rgba(0, 0, 0, 0.22)",
    cursor: "default",
    "user-select": "none",
  });
  if (content.message !== undefined) {
    panel.append(
      line(content.message, { padding: "9px 12px", color: colors.soft, "white-space": "normal" }),
    );
  }

  let active = -1;
  const rows = content.items.map((item, index) => {
    const row = document.createElement("div");
    row.setAttribute("role", "option");
    css(row, { padding: "8px 12px" });
    if (index > 0 || content.message !== undefined)
      css(row, { "border-top": `1px solid ${colors.line}` });
    row.append(line(item.title, { "font-weight": "600" }));
    for (const detail of item.details) {
      row.append(line(detail, { "font-size": "12px", color: colors.soft }));
    }
    row.addEventListener("mousemove", () => paint(index));
    row.addEventListener("click", (event) => pick(index, event));
    panel.append(row);
    return row;
  });
  root.append(panel);

  /** Only shows the row. `active` is the one Enter takes: chosen with the arrows, never by passing over. */
  function paint(index: number) {
    rows.forEach((row, i) => {
      row.setAttribute("aria-selected", String(i === index));
      css(row, { background: i === index ? colors.on : "transparent" });
    });
  }

  const shown: Shown = { host, rect: { left, top: 0, width, height: 0 }, style: null, seen: null };
  const stops: (() => void)[] = [];
  const menu: Menu = {
    host,
    root,
    close: () => {
      if (current !== menu) return;
      current = null;
      stops.forEach((stop) => stop());
      host.remove();
    },
  };

  function check(): boolean {
    if (isTrustworthy(shown)) return true;
    menu.close();
    return false;
  }

  function pick(index: number, event: Event) {
    if (!events.isReal(event)) return;
    if (current !== menu || !check()) return;
    if (performance.now() - shownAt < SETTLE_MS) return;
    // Where the browser can tell, it must have said that the menu is really drawn.
    if (canWatchDrawing() && shown.seen !== true) return;
    menu.close();
    onPick(index);
  }

  const listen = (target: EventTarget, type: string, handler: (event: Event) => void) => {
    target.addEventListener(type, handler, true);
    stops.push(() => target.removeEventListener(type, handler, true));
  };

  // The focus stays in the field.
  panel.addEventListener("mousedown", (event) => event.preventDefault());
  listen(window, "keydown", (event) => {
    if (!events.isReal(event)) return;
    const { key } = event as KeyboardEvent;
    const step = { ArrowDown: 1, ArrowUp: -1 }[key];
    if (key === "Escape") menu.close();
    else if (step !== undefined && rows.length > 0) {
      const start = active === -1 && step === -1 ? 0 : active;
      active = (start + step + rows.length) % rows.length;
      paint(active);
      rows[active].scrollIntoView?.({ block: "nearest" });
    } else if (key === "Enter" && active !== -1) pick(active, event);
    else return;
    // The page must not send its form, nor close its own window, with this key.
    event.preventDefault();
    event.stopImmediatePropagation();
  });
  listen(window, "pointerdown", (event) => {
    if (event.target !== host && event.target !== anchor) menu.close();
  });
  // Typed by hand: the menu is not wanted.
  listen(window, "input", (event) => {
    if (events.isReal(event)) menu.close();
  });
  listen(window, "scroll", menu.close);
  listen(window, "resize", menu.close);
  listen(window, "blur", (event) => {
    if (event.target === window || event.target === anchor) menu.close();
  });

  document.documentElement.append(host);
  host.showPopover();
  // Above the field when there is no room below.
  const { height } = host.getBoundingClientRect();
  const below = field.bottom + MARGIN;
  const fits = below + height <= innerHeight - MARGIN;
  shown.rect.top = fits ? below : Math.max(MARGIN, field.top - MARGIN - height);
  css(host, { top: `${shown.rect.top}px` });
  shown.rect.height = height;
  shown.style = host.getAttribute("style");
  const shownAt = performance.now();
  current = menu;

  stops.push(
    watchDrawing(panel, (seen) => {
      shown.seen = seen;
      check();
    }),
  );
  const timer = setInterval(check, CHECK_MS);
  stops.push(() => clearInterval(timer));
  check();
  return menu;
}
