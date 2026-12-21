/**
 * Test helper: a tiny cascade for `tokens.css`, so tests can check the real token values of
 * every theme × accent × background combination (jsdom evaluates neither media queries nor
 * custom properties). Only the selector shapes used by tokens.css are supported:
 * `:root` followed by `[data-x="v"]` and `:not([data-x="v"])`, optionally inside
 * `@media (prefers-color-scheme: dark)`. Anything else throws, so a new shape is noticed.
 */

interface Condition {
  attr: string;
  value: string;
  negated: boolean;
}

interface Rule {
  conditions: Condition[];
  darkOnly: boolean;
  specificity: number;
  order: number;
  decls: Record<string, string>;
}

export interface RootState {
  /** Attributes on `<html>`, without the `data-` prefix (e.g. `{ theme: "dark" }`). */
  attrs: Record<string, string | undefined>;
  /** Whether the OS asks for a dark colour scheme. */
  systemDark: boolean;
}

function parseSelector(selector: string): Condition[] {
  const s = selector.trim();
  if (!s.startsWith(":root")) throw new Error(`Unsupported selector: ${s}`);
  const conditions: Condition[] = [];
  const part = /^(:not\()?\[data-([a-z-]+)="([a-z-]+)"\](\))?/;
  let rest = s.slice(":root".length);
  while (rest.length > 0) {
    const m = part.exec(rest);
    if (m === null || Boolean(m[1]) !== Boolean(m[4])) {
      throw new Error(`Unsupported selector: ${s}`);
    }
    conditions.push({ attr: m[2], value: m[3], negated: Boolean(m[1]) });
    rest = rest.slice(m[0].length);
  }
  return conditions;
}

function parseDecls(body: string): Record<string, string> {
  const decls: Record<string, string> = {};
  for (const raw of body.split(";")) {
    const idx = raw.indexOf(":");
    if (idx < 0) continue;
    const name = raw.slice(0, idx).trim();
    const value = raw
      .slice(idx + 1)
      .replace(/\s+/g, " ")
      .trim();
    if (name !== "") decls[name] = value;
  }
  return decls;
}

/** Splits `a { b } c { d { e } }` into top-level `[prelude, body]` pairs. */
function blocks(css: string): [string, string][] {
  const out: [string, string][] = [];
  let depth = 0;
  let start = 0;
  let prelude = "";
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === "{") {
      if (depth === 0) {
        prelude = css.slice(start, i).trim();
        start = i + 1;
      }
      depth += 1;
    } else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        out.push([prelude, css.slice(start, i)]);
        start = i + 1;
      }
    }
  }
  return out;
}

export function parseTokens(css: string): Rule[] {
  const rules: Rule[] = [];
  const add = (selectorList: string, body: string, darkOnly: boolean) => {
    for (const selector of selectorList.split(",")) {
      const conditions = parseSelector(selector);
      rules.push({
        conditions,
        darkOnly,
        specificity: 1 + conditions.length,
        order: rules.length,
        decls: parseDecls(body),
      });
    }
  };
  for (const [prelude, body] of blocks(css.replace(/\/\*[\s\S]*?\*\//g, ""))) {
    if (prelude.startsWith("@media")) {
      if (prelude.replace(/\s+/g, " ") !== "@media (prefers-color-scheme: dark)") {
        throw new Error(`Unsupported media query: ${prelude}`);
      }
      for (const [inner, innerBody] of blocks(body)) add(inner, innerBody, true);
    } else {
      add(prelude, body, false);
    }
  }
  return rules;
}

/** Custom properties of `:root` for the given state, after the cascade. */
export function resolveTokens(rules: Rule[], state: RootState): Record<string, string> {
  const matches = rules.filter(
    (r) =>
      (!r.darkOnly || state.systemDark) &&
      r.conditions.every((c) => (state.attrs[c.attr] === c.value) !== c.negated),
  );
  matches.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const tokens: Record<string, string> = {};
  for (const r of matches) Object.assign(tokens, r.decls);
  return tokens;
}

export type Rgba = [number, number, number, number];

/** Parses `#rgb`, `#rrggbb` and `rgb()/rgba()` with comma-separated components. */
export function parseColor(value: string): Rgba {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex !== null) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(v);
  if (fn !== null) {
    const parts = fn[1].split(",").map((p) => parseFloat(p));
    if (parts.length === 3 || parts.length === 4) {
      return [parts[0], parts[1], parts[2], parts[3] ?? 1];
    }
  }
  throw new Error(`Unsupported colour: ${value}`);
}

/** Paints `top` over an opaque `backdrop`. */
export function composite(top: Rgba, backdrop: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + backdrop[i] * (1 - a)).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2 contrast ratio between two opaque colours. */
export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** HSL hue (degrees) and saturation (0–1) of a colour. */
export function hueSaturation([r, g, b]: Rgba): { hue: number; saturation: number } {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0 };
  const l = (max + min) / 2;
  const saturation = d / (1 - Math.abs(2 * l - 1));
  let hue: number;
  if (max === rn) hue = ((gn - bn) / d) % 6;
  else if (max === gn) hue = (bn - rn) / d + 2;
  else hue = (rn - gn) / d + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  return { hue, saturation };
}
