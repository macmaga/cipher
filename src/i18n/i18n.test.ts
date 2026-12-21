import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import fr from "./fr.json";
import { LOCALES, intlLocale, format, setLocale, t } from "./index";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("i18n", () => {
  it("i18n_returns_french_strings", () => {
    expect(LOCALES).toEqual(["fr"]);
    setLocale("fr");
    expect(t.list.search).toBe(fr.list.search);
    expect(t.app.name).toBe(fr.app.name);
  });

  it("format_replaces_placeholders", () => {
    expect(format("a {x} b {y} {x}", { x: 1, y: "z" })).toBe("a 1 b z 1");
    expect(format("garde {inconnu}", {})).toBe("garde {inconnu}");
    expect(format(t.toast.copied, { seconds: 30 })).toContain("30 s");
  });

  it("intl_locale_follows_the_current_locale", () => {
    setLocale("fr");
    expect(intlLocale()).toBe("fr-FR");
  });

  it("no_hard_coded_locales_outside_i18n", () => {
    const src = resolve(__dirname, "..");
    const i18nDir = resolve(__dirname);
    const offenders = sourceFiles(src).filter((file) => {
      if (resolve(file).startsWith(i18nDir + sep) || /\.test\.tsx?$/.test(file)) return false;
      return /Intl\.\w+\(\s*["']|localeCompare\([^)]*,\s*["']|toLocale\w*String\(\s*["']/.test(
        readFileSync(file, "utf8"),
      );
    });
    expect(offenders).toEqual([]);
  });

  it("no_direct_fr_json_imports_outside_i18n", () => {
    const src = resolve(__dirname, "..");
    const i18nDir = resolve(__dirname);
    const offenders = sourceFiles(src).filter((file) => {
      if (resolve(file).startsWith(i18nDir + sep)) return false;
      return /from\s+["'][^"']*fr\.json["']|import\(\s*["'][^"']*fr\.json["']\s*\)/.test(
        readFileSync(file, "utf8"),
      );
    });
    expect(offenders).toEqual([]);
  });
});
