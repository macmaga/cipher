import fr from "./fr.json";

export const t = fr;

export const format = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);

/** "github.com" from an address as the user may have typed it. */
export function siteName(url: string): string {
  const parsed = URL.parse(url) ?? URL.parse(`https://${url}`);
  return parsed?.host || url;
}
