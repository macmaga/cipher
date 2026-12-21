import { createWindowStyleApi } from "./windowStyle";

it("createWindowStyleApi returns opaque and no restart outside Tauri", async () => {
  const api = createWindowStyleApi();
  await expect(api.get()).resolves.toBe("opaque");
  await expect(api.set("transparent")).resolves.toBe(false);
  await expect(api.restart()).resolves.toBeUndefined();
});
