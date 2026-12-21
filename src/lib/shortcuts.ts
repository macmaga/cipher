import { useEffect, useRef } from "react";
import { t } from "../i18n";
import { hasOpenDialog } from "../components/ui/useDialogFocus";
import { currentPlatform, type Platform } from "./platform";

/** Shortcuts handled by the global listener. */
export type ShortcutId =
  | "newEntry"
  | "search"
  | "lock"
  | "copyPassword"
  | "copyUsername"
  | "generator"
  | "settings"
  | "trash";

/** Also listed in Réglages but handled elsewhere (dialogs, list). */
export type ShortcutDisplayId = ShortcutId | "close" | "navigate";

/** Display order of the Raccourcis section. */
export const SHORTCUT_IDS: readonly ShortcutDisplayId[] = [
  "newEntry",
  "search",
  "lock",
  "copyPassword",
  "copyUsername",
  "generator",
  "settings",
  "trash",
  "close",
  "navigate",
];

/** Cmd/Ctrl + key. Keys are compared lower-cased (Caps Lock gives "N"). */
const MOD_KEYS: Record<string, ShortcutId> = {
  n: "newEntry",
  f: "search",
  l: "lock",
  c: "copyPassword",
  b: "copyUsername",
  g: "generator",
  ",": "settings",
};

/** Cmd on macOS, Ctrl elsewhere; any other modifier means it is not ours. */
export function matchShortcut(e: KeyboardEvent, platform: Platform): ShortcutId | null {
  if (e.altKey || e.shiftKey) return null;
  const mac = platform === "macos";
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const noMod = !e.metaKey && !e.ctrlKey;
  if (e.key === "Delete" && noMod) return "trash";
  // Mac laptops have no Delete key: Cmd+Backspace is the Finder "move to trash".
  if (mac && e.key === "Backspace" && mod) return "trash";
  if (!mod) return null;
  return MOD_KEYS[e.key.toLowerCase()] ?? null;
}

const LETTERS: Partial<Record<ShortcutId, string>> = {
  newEntry: "N",
  search: "F",
  lock: "L",
  copyPassword: "C",
  copyUsername: "B",
  generator: "G",
  settings: ",",
};

/** « ⌘N » on macOS, « Ctrl+N » elsewhere. */
export function shortcutLabel(id: ShortcutDisplayId, platform: Platform): string {
  const mac = platform === "macos";
  if (id === "trash") return mac ? "⌘⌫" : t.shortcuts.keys.delete;
  if (id === "close") return t.shortcuts.keys.escape;
  if (id === "navigate") return "↑ ↓";
  const letter = LETTERS[id] ?? "";
  return mac ? `⌘${letter}` : `Ctrl+${letter}`;
}

/** Value for `aria-keyshortcuts` (WAI-ARIA key names). */
export function ariaShortcut(id: ShortcutId, platform: Platform): string {
  const mod = platform === "macos" ? "Meta" : "Control";
  if (id === "trash") return platform === "macos" ? "Delete Meta+Backspace" : "Delete";
  return `${mod}+${LETTERS[id] ?? ""}`;
}

/** True when typing in a text field: shortcuts must not steal the keystroke. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** True when the user selected some text (a copy must then stay native). */
export function hasTextSelection(): boolean {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString() !== "";
}

/** A handler returns `false` when it did not act: the key then keeps its native behaviour. */
export type ShortcutHandlers = Partial<Record<ShortcutId, () => boolean | void>>;

/**
 * Global keyboard shortcuts. Ignored while `enabled` is false (vault not unlocked), while a
 * dialog, sheet or the settings panel is open (they handle Escape themselves), and while the
 * focus is in a text field. `preventDefault` only when a handler acted.
 */
export function useGlobalShortcuts(
  handlers: ShortcutHandlers,
  enabled: boolean,
  platform: Platform = currentPlatform(),
): void {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      const id = matchShortcut(event, platform);
      if (id === null) return;
      if (hasOpenDialog() || isEditableTarget(event.target)) return;
      const handler = handlersRef.current[id];
      if (!handler) return;
      if (handler() === false) return;
      event.preventDefault();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled, platform]);
}
