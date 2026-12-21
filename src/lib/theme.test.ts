/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n";
import { parseTokens, resolveTokens } from "../styles/tokenResolver";
import { createDemoClient } from "./demoClient";
import {
  ACCENTS,
  BACKGROUNDS,
  DEFAULT_PREFERENCES,
  THEMES,
  applyAppearance,
  bootstrapPreferences,
} from "./theme";

const rules = parseTokens(readFileSync(resolve(__dirname, "../styles/tokens.css"), "utf8"));

function clearRoot() {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.background;
}

afterEach(clearRoot);

describe("theme", () => {
  it("theme_attribute_overrides_system", () => {
    for (const accent of ACCENTS.map((a) => a.id)) {
      for (const background of BACKGROUNDS.map((b) => b.id)) {
        const followLight = resolveTokens(rules, {
          attrs: { theme: "system", accent, background },
          systemDark: false,
        });
        const followDark = resolveTokens(rules, {
          attrs: { theme: "system", accent, background },
          systemDark: true,
        });
        expect(followDark["--text"]).not.toBe(followLight["--text"]);
        // Forced dark on a light system = dark palette, and the reverse.
        expect(
          resolveTokens(rules, { attrs: { theme: "dark", accent, background }, systemDark: false }),
        ).toEqual(followDark);
        expect(
          resolveTokens(rules, { attrs: { theme: "light", accent, background }, systemDark: true }),
        ).toEqual(followLight);
        // No attribute at all (before the first apply) behaves like "system".
        expect(resolveTokens(rules, { attrs: { accent, background }, systemDark: true })).toEqual(
          followDark,
        );
      }
    }
  });

  it("apply_appearance_sets_attributes", () => {
    const root = document.createElement("html");
    applyAppearance({ theme: "dark", accent: "green", background: "forest" }, root);
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.accent).toBe("green");
    expect(root.dataset.background).toBe("forest");
    applyAppearance({ theme: "system", accent: "blue", background: "default" }, root);
    expect(root.dataset.theme).toBe("system");
    expect(root.dataset.accent).toBe("blue");
    expect(root.dataset.background).toBe("default");
    // Defaults to <html>.
    applyAppearance({ theme: "light", accent: "teal", background: "sand" });
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("choices_are_ordered_with_french_labels", () => {
    expect(THEMES.map((c) => c.id)).toEqual(["system", "light", "dark"]);
    expect(ACCENTS.map((c) => c.id)).toEqual([
      "blue",
      "graphite",
      "green",
      "orange",
      "red",
      "pink",
      "teal",
    ]);
    expect(BACKGROUNDS.map((c) => c.id)).toEqual([
      "default",
      "mist",
      "slate",
      "sand",
      "forest",
      "dawn",
    ]);
    expect(ACCENTS[0].label).toBe(t.appearance.accents.blue);
    expect(ACCENTS[6].label).toBe("Sarcelle");
    expect(BACKGROUNDS[0].label).toBe("Par défaut");
    expect(THEMES[0].label).toBe("Système");
  });

  it("preferences_applied_before_first_render", async () => {
    const client = createDemoClient({ delayMs: 0 });
    await client.updatePreferences({ theme: "dark", accent: "orange", background: "dawn" });
    const render = vi.fn(() => {
      // Attributes are already on <html> when React renders for the first time.
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.dataset.accent).toBe("orange");
      expect(document.documentElement.dataset.background).toBe("dawn");
    });
    await bootstrapPreferences(client, render);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ theme: "dark" }));
  });

  it("bootstrap_falls_back_to_defaults_when_preferences_fail", async () => {
    const client = createDemoClient({ delayMs: 0 });
    client.getPreferences = () => Promise.reject(new Error("boom"));
    document.documentElement.dataset.theme = "dark";
    const render = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await bootstrapPreferences(client, render);
    expect(render).toHaveBeenCalledWith(DEFAULT_PREFERENCES);
    expect(document.documentElement.dataset.theme).toBe("system");
    expect(document.documentElement.dataset.accent).toBe("blue");
    expect(document.documentElement.dataset.background).toBe("default");
    vi.restoreAllMocks();
  });
});
