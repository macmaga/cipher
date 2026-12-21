/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCENTS, BACKGROUNDS } from "../../lib/theme";
import { parseTokens, resolveTokens } from "../../styles/tokenResolver";
import { ACCENT_SWATCHES, BACKGROUND_SWATCHES } from "./swatches";

const rules = parseTokens(readFileSync(resolve(__dirname, "../../styles/tokens.css"), "utf8"));
const tokens = (theme: "light" | "dark", accent: string, background: string) =>
  resolveTokens(rules, { attrs: { theme, accent, background }, systemDark: false });

describe("appearance swatches", () => {
  it("swatches_match_tokens_css", () => {
    for (const { id } of ACCENTS) {
      expect(ACCENT_SWATCHES[id]).toEqual([
        tokens("light", id, "default")["--accent"],
        tokens("dark", id, "default")["--accent"],
      ]);
    }
    for (const { id } of BACKGROUNDS) {
      const light = tokens("light", "blue", id);
      const dark = tokens("dark", "blue", id);
      expect(BACKGROUND_SWATCHES[id]).toEqual({
        window: [light["--window-bg"], dark["--window-bg"]],
        sidebar: [light["--sidebar-bg"], dark["--sidebar-bg"]],
      });
    }
  });
});
