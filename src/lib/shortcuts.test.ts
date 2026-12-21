import { describe, expect, it } from "vitest";
import { matchShortcut, shortcutLabel, SHORTCUT_IDS } from "./shortcuts";

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

describe("shortcuts", () => {
  it("match_shortcut_per_platform", () => {
    // Ctrl on Windows/Linux, Cmd on macOS.
    expect(matchShortcut(key({ key: "n", ctrlKey: true }), "windows")).toBe("newEntry");
    expect(matchShortcut(key({ key: "n", ctrlKey: true }), "linux")).toBe("newEntry");
    expect(matchShortcut(key({ key: "n", metaKey: true }), "macos")).toBe("newEntry");
    expect(matchShortcut(key({ key: "n", ctrlKey: true }), "macos")).toBeNull();
    expect(matchShortcut(key({ key: "n", metaKey: true }), "windows")).toBeNull();

    const ctrl = (k: string) => matchShortcut(key({ key: k, ctrlKey: true }), "windows");
    expect(ctrl("f")).toBe("search");
    expect(ctrl("l")).toBe("lock");
    expect(ctrl("c")).toBe("copyPassword");
    expect(ctrl("b")).toBe("copyUsername");
    expect(ctrl("g")).toBe("generator");
    expect(ctrl(",")).toBe("settings");
    // Caps Lock gives an upper-case key: still the same shortcut.
    expect(ctrl("N")).toBe("newEntry");
    expect(ctrl("x")).toBeNull();

    // Extra modifiers are someone else's shortcut.
    expect(matchShortcut(key({ key: "n", ctrlKey: true, shiftKey: true }), "windows")).toBeNull();
    expect(matchShortcut(key({ key: "n", ctrlKey: true, altKey: true }), "windows")).toBeNull();
    // A plain letter is typing, not a shortcut.
    expect(matchShortcut(key({ key: "n" }), "windows")).toBeNull();

    // Delete: the plain key everywhere; Cmd+Backspace too on macOS (laptops have no Delete key).
    expect(matchShortcut(key({ key: "Delete" }), "windows")).toBe("trash");
    expect(matchShortcut(key({ key: "Delete" }), "macos")).toBe("trash");
    expect(matchShortcut(key({ key: "Backspace", metaKey: true }), "macos")).toBe("trash");
    expect(matchShortcut(key({ key: "Backspace", ctrlKey: true }), "windows")).toBeNull();
    expect(matchShortcut(key({ key: "Delete", ctrlKey: true }), "windows")).toBeNull();
    expect(matchShortcut(key({ key: "Backspace" }), "windows")).toBeNull();
  });

  it("shortcut_labels_per_platform", () => {
    expect(shortcutLabel("newEntry", "macos")).toBe("⌘N");
    expect(shortcutLabel("newEntry", "windows")).toBe("Ctrl+N");
    expect(shortcutLabel("newEntry", "linux")).toBe("Ctrl+N");
    expect(shortcutLabel("settings", "macos")).toBe("⌘,");
    expect(shortcutLabel("settings", "windows")).toBe("Ctrl+,");
    expect(shortcutLabel("copyPassword", "windows")).toBe("Ctrl+C");
    expect(shortcutLabel("trash", "windows")).toBe("Suppr");
    expect(shortcutLabel("trash", "macos")).toBe("⌘⌫");
    expect(shortcutLabel("close", "windows")).toBe("Échap");
    expect(shortcutLabel("navigate", "macos")).toBe("↑ ↓");
    // Every listed shortcut has a label on every platform.
    for (const id of SHORTCUT_IDS) {
      for (const p of ["macos", "windows", "linux"] as const) {
        expect(shortcutLabel(id, p)).not.toBe("");
      }
    }
  });
});
