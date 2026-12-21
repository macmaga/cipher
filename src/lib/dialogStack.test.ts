import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { hasOpenDialog, isTopDialog, popDialog, pushDialog } from "./dialogStack";

describe("dialogStack", () => {
  it("tracks_open_dialogs_and_the_top_one", () => {
    expect(hasOpenDialog()).toBe(false);
    const a = pushDialog();
    const b = pushDialog();
    expect(hasOpenDialog()).toBe(true);
    expect(isTopDialog(b)).toBe(true);
    expect(isTopDialog(a)).toBe(false);
    // Closing a dialog out of order keeps the other one on top.
    popDialog(a);
    expect(isTopDialog(b)).toBe(true);
    popDialog(b);
    popDialog(b);
    expect(hasOpenDialog()).toBe(false);
  });

  it("shortcuts_do_not_import_from_components", () => {
    const source = readFileSync(resolve(__dirname, "shortcuts.ts"), "utf8");
    expect(source).not.toMatch(/from\s+["'][^"']*components\//);
  });
});
