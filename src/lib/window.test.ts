import { createWindowControls } from "./window";

describe("createWindowControls", () => {
  it("returns no-op controls outside Tauri", async () => {
    const c = createWindowControls();
    await expect(c.minimize()).resolves.toBeUndefined();
    await expect(c.isFullscreen()).resolves.toBe(false);
    await expect(c.isMaximized()).resolves.toBe(false);
    const unlisten = await c.onFocusChanged(() => {});
    expect(() => unlisten()).not.toThrow();
  });
});
