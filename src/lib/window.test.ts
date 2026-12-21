import { createWindowControls } from "./window";

describe("createWindowControls", () => {
  it("returns no-op controls outside Tauri", async () => {
    const c = createWindowControls();
    await expect(c.close()).resolves.toBeUndefined();
    await expect(c.isFullscreen()).resolves.toBe(false);
    const unlisten = await c.onFocusChanged(() => {});
    expect(() => unlisten()).not.toThrow();
  });
});
