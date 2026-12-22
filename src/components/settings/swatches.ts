import type { AccentChoice, BackgroundChoice } from "../../lib/api";

/**
 * Colours drawn in the Appearance previews: [light, dark]. A preview cannot read the tokens
 * (they only exist on `<html>`), so they are copied here; `swatches.test.ts` checks them against
 * `src/styles/tokens.css`, so they cannot drift.
 */
export const ACCENT_SWATCHES: Record<AccentChoice, readonly [string, string]> = {
  blue: ["#0071e3", "#0071e3"],
  graphite: ["#636368", "#98989d"],
  green: ["#1b7030", "#30d158"],
  orange: ["#a04800", "#ff9f0a"],
  red: ["#c8001a", "#ff6961"],
  pink: ["#c4004b", "#ff6482"],
  teal: ["#007080", "#40c8e0"],
};

/** Window tint and sidebar tint, each [light, dark]. */
export const BACKGROUND_SWATCHES: Record<
  BackgroundChoice,
  { window: readonly [string, string]; sidebar: readonly [string, string] }
> = {
  default: { window: ["#f5f5f7", "#1e1e1e"], sidebar: ["#ececef", "#252526"] },
  mist: { window: ["#eef2f6", "#1c2127"], sidebar: ["#e3e9ef", "#232a31"] },
  slate: { window: ["#e8ebee", "#202429"], sidebar: ["#dbdfe4", "#292e34"] },
  sand: { window: ["#f6f1e7", "#24211c"], sidebar: ["#ede5d6", "#2b2721"] },
  forest: { window: ["#edf3ee", "#1a221c"], sidebar: ["#e0eae2", "#202a23"] },
  dawn: { window: ["#f8efea", "#261f1c"], sidebar: ["#f0e2da", "#2e2522"] },
};
