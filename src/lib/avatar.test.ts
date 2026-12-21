import { describe, expect, it } from "vitest";
import { AVATAR_COLOR_COUNT, colorOf, initialOf } from "./avatar";

describe("avatar", () => {
  it("initial_and_color_are_deterministic", () => {
    expect(initialOf("banque")).toBe("B");
    expect(initialOf("  éclair")).toBe("É");
    expect(colorOf("Banque")).toBe(colorOf("Banque"));
    const seen = new Set<number>();
    for (const t of [
      "a",
      "bb",
      "Banque",
      "Courriel",
      "Impôts",
      "Wi-Fi",
      "Netflix",
      "GitHub",
      "x1",
    ]) {
      const c = colorOf(t);
      expect(Number.isInteger(c)).toBe(true);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(AVATAR_COLOR_COUNT);
      seen.add(c);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it("initial_handles_emoji_and_empty", () => {
    expect(initialOf("🔐 Coffre")).toBe("🔐");
    expect(initialOf("👨‍👩‍👧 Famille")).toBe("👨‍👩‍👧");
    expect(initialOf("")).toBe("?");
    expect(initialOf("   ")).toBe("?");
    expect(initialOf("— ")).toBe("?");
    expect(colorOf("")).toBeLessThan(AVATAR_COLOR_COUNT);
  });
});
