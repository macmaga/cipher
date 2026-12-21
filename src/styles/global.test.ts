/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// jsdom cannot render native controls: this only checks that the rules exist.
describe("global.css", () => {
  const css = readFileSync(resolve(__dirname, "global.css"), "utf8").replace(/\s+/g, " ");

  it("native_controls_follow_the_chosen_theme", () => {
    // Set on <body>, not on the root: the root canvas stays transparent (transparent window).
    expect(css).toContain("body { color-scheme: light dark; }");
    expect(css).toContain(':root[data-theme="light"] body { color-scheme: light; }');
    expect(css).toContain(':root[data-theme="dark"] body { color-scheme: dark; }');
    expect(css).not.toMatch(/(^|[\s}]):root\s*\{[^}]*color-scheme/);
    expect(css).not.toMatch(/(^|[\s},])html\s*\{[^}]*color-scheme/);
  });

  it("select_options_use_theme_colours", () => {
    expect(css).toContain("option { background: var(--card); color: var(--text); }");
  });
});
