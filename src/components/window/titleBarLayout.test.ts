import { readFileSync } from "node:fs";

const css = (path: string) => readFileSync(`src/${path}`, "utf8");

// jsdom has no layout: these rules are what keeps the bar thin and never covered.
describe("title bar layout", () => {
  it("bar_is_32px_everywhere", () => {
    expect(css("styles/tokens.css").match(/--titlebar-height:[^;]+/g)).toEqual([
      "--titlebar-height: 32px",
    ]);
    expect(css("components/window/TitleBar.module.css")).toContain(
      "height: var(--titlebar-height)",
    );
  });

  it("sheets_open_under_the_bar", () => {
    expect(css("components/ui/Sheet.module.css")).toContain("inset: var(--titlebar-height) 0 0");
  });
});
