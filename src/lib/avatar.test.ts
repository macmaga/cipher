/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

describe("avatar palette contrast", () => {
  const css = readFileSync(resolve(__dirname, "../styles/tokens.css"), "utf8");
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");

  function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  it.each([
    ["light", light],
    ["dark", dark],
  ])("initials_reach_4_5_contrast_%s", (_name, block) => {
    const text = /--avatar-text:\s*(#[0-9a-f]{6})/i.exec(block)?.[1];
    expect(text).toBeDefined();
    for (let i = 0; i < AVATAR_COLOR_COUNT; i += 1) {
      const bg = new RegExp(`--avatar-${i}:\\s*(#[0-9a-f]{6})`, "i").exec(block)?.[1];
      expect(bg).toBeDefined();
      const [a, b] = [luminance(text ?? "#000000"), luminance(bg ?? "#000000")].sort(
        (x, y) => y - x,
      );
      expect((a + 0.05) / (b + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
