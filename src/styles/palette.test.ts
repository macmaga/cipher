/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCENTS, BACKGROUNDS } from "../lib/theme";
import {
  composite,
  contrast,
  hueSaturation,
  parseColor,
  parseTokens,
  resolveTokens,
} from "./tokenResolver";

const rules = parseTokens(readFileSync(resolve(__dirname, "tokens.css"), "utf8"));
const THEMES = ["light", "dark"] as const;
const WHITE = parseColor("#ffffff");
const BLACK = parseColor("#000000");

function tokensFor(theme: string, accent: string, background: string) {
  return resolveTokens(rules, { attrs: { theme, accent, background }, systemDark: false });
}

function ratio(fg: string, bg: string): number {
  return contrast(parseColor(fg), parseColor(bg));
}

describe("palette", () => {
  // Rule: every text colour reaches 4.5:1 on its surfaces, for every combination.
  // Two spec values are binding (PROMPT §5.5, approved by the owner) and are exempt on the
  // default palette only: light --text-secondary #86868b on #f5f5f7 (~3.3:1), and white text on
  // the default blue #007AFF / #0A84FF (~4.0:1 / ~3.7:1). Every new background and accent meets
  // the rule, including --text-secondary (backgrounds override it in light mode).
  it("all_accent_background_combinations_meet_contrast", () => {
    const failures: string[] = [];
    const check = (label: string, value: number) => {
      if (value < 4.5) failures.push(`${label}: ${value.toFixed(2)}`);
    };
    for (const theme of THEMES) {
      for (const { id: accent } of ACCENTS) {
        for (const { id: background } of BACKGROUNDS) {
          const tk = tokensFor(theme, accent, background);
          const where = `${theme}/${accent}/${background}`;
          for (const surface of ["--window-bg", "--bg", "--sidebar-bg", "--card"]) {
            check(`${where} --text on ${surface}`, ratio(tk["--text"], tk[surface]));
            if (!(background === "default" && theme === "light")) {
              check(
                `${where} --text-secondary on ${surface}`,
                ratio(tk["--text-secondary"], tk[surface]),
              );
            }
          }
          // Transparent window style: the tint sits over an unknown system effect.
          for (const backdrop of [WHITE, BLACK]) {
            const tint = composite(parseColor(tk["--window-bg-translucent"]), backdrop);
            check(`${where} --text on translucent`, contrast(parseColor(tk["--text"]), tint));
          }
          if (accent !== "blue") {
            check(`${where} accent text`, ratio(tk["--accent-contrast"], tk["--accent"]));
            // --accent is also used as a text colour (links, selected labels, icon buttons).
            for (const surface of ["--bg", "--card"]) {
              check(`${where} --accent as text on ${surface}`, ratio(tk["--accent"], tk[surface]));
            }
          }
          // Tag chips follow the accent (blue included).
          check(`${where} tag text`, ratio(tk["--tag-text"], tk["--tag-bg"]));
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("default_palette_matches_spec", () => {
    const light = tokensFor("system", "blue", "default");
    expect(light["--window-bg"]).toBe("#f5f5f7");
    expect(light["--card"]).toBe("#ffffff");
    expect(light["--text"]).toBe("#1d1d1f");
    expect(light["--text-secondary"]).toBe("#86868b");
    expect(light["--accent"]).toBe("#007aff");
    const dark = resolveTokens(rules, { attrs: {}, systemDark: true });
    expect(dark["--window-bg"]).toBe("#1e1e1e");
    expect(dark["--card"]).toBe("#2c2c2e");
    expect(dark["--text"]).toBe("#f5f5f7");
    expect(dark["--text-secondary"]).toBe("#98989d");
    expect(dark["--accent"]).toBe("#0a84ff");
  });

  it("every_accent_and_background_changes_the_palette", () => {
    for (const theme of THEMES) {
      const accents = new Set(ACCENTS.map(({ id }) => tokensFor(theme, id, "default")["--accent"]));
      expect(accents.size).toBe(ACCENTS.length);
      const tags = new Set(ACCENTS.map(({ id }) => tokensFor(theme, id, "default")["--tag-bg"]));
      expect(tags.size).toBe(ACCENTS.length);
      const backgrounds = new Set(
        BACKGROUNDS.map(({ id }) => tokensFor(theme, "blue", id)["--window-bg"]),
      );
      expect(backgrounds.size).toBe(BACKGROUNDS.length);
    }
  });

  // "Purple" = HSL hue in [250°, 320°] with saturation above 10% (near-greys are fine).
  it("no_purple_hues", () => {
    const purple: string[] = [];
    for (const theme of THEMES) {
      for (const { id: accent } of ACCENTS) {
        for (const { id: background } of BACKGROUNDS) {
          const tk = tokensFor(theme, accent, background);
          for (const name of [
            "--accent",
            "--selection",
            "--focus-ring",
            "--window-bg",
            "--window-bg-translucent",
            "--bg",
            "--sidebar-bg",
            "--tag-bg",
          ]) {
            const { hue, saturation } = hueSaturation(parseColor(tk[name]));
            if (hue >= 250 && hue <= 320 && saturation > 0.1) {
              purple.push(`${theme}/${accent}/${background} ${name} ${tk[name]}`);
            }
          }
        }
      }
    }
    expect(purple).toEqual([]);
  });
});
