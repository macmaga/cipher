import { createWindowStyleApi, isWindowStyleShortcut, toggleStyle } from "./windowStyle";

function key(init: KeyboardEventInit) {
  return new KeyboardEvent("keydown", init);
}

it("toggleStyle switches between transparent and opaque", () => {
  expect(toggleStyle("transparent")).toBe("opaque");
  expect(toggleStyle("opaque")).toBe("transparent");
});

it("isWindowStyleShortcut accepts Ctrl+Alt+Shift+W (non-macOS)", () => {
  expect(
    isWindowStyleShortcut(key({ key: "W", ctrlKey: true, altKey: true, shiftKey: true })),
  ).toBe(true);
  expect(
    isWindowStyleShortcut(key({ key: "w", ctrlKey: true, altKey: true, shiftKey: true })),
  ).toBe(true);
});

it("isWindowStyleShortcut rejects W without all modifiers", () => {
  expect(isWindowStyleShortcut(key({ key: "W", ctrlKey: true, shiftKey: true }))).toBe(false);
  expect(isWindowStyleShortcut(key({ key: "W", altKey: true, shiftKey: true }))).toBe(false);
  expect(isWindowStyleShortcut(key({ key: "W", ctrlKey: true, altKey: true }))).toBe(false);
  expect(
    isWindowStyleShortcut(key({ key: "X", ctrlKey: true, altKey: true, shiftKey: true })),
  ).toBe(false);
});

it("createWindowStyleApi returns opaque and no restart outside Tauri", async () => {
  const api = createWindowStyleApi();
  await expect(api.get()).resolves.toBe("opaque");
  await expect(api.set("transparent")).resolves.toBe(false);
  await expect(api.restart()).resolves.toBeUndefined();
});

describe("isWindowStyleShortcut on macOS", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it("accepts Cmd+Ctrl+Shift+W without Alt", () => {
    expect(
      isWindowStyleShortcut(key({ key: "W", metaKey: true, ctrlKey: true, shiftKey: true })),
    ).toBe(true);
  });

  it("rejects the Option-based combination", () => {
    expect(
      isWindowStyleShortcut(key({ key: "„", metaKey: true, altKey: true, shiftKey: true })),
    ).toBe(false);
  });

  it("rejects Cmd+Shift+W without Ctrl", () => {
    expect(isWindowStyleShortcut(key({ key: "W", metaKey: true, shiftKey: true }))).toBe(false);
  });
});
