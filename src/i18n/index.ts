import fr from "./fr.json";

/** Shape of every locale file: French (`fr.json`) is the source of truth. */
export type Messages = typeof fr;

/** Available locales. To add a language: create `src/i18n/<code>.json` and register it here. */
export const LOCALES = ["fr"] as const;
export type Locale = (typeof LOCALES)[number];

const CATALOGS: Record<Locale, Messages> = { fr };

/**
 * Messages of the current locale, read as `t.list.search`.
 * This is an ES live binding: `setLocale` reassigns it, so the next read returns the new
 * strings. Components do not subscribe to it: after a locale switch the tree must re-render
 * (for instance by giving the root a `key` that changes with the locale). Only French ships now.
 */
export let t: Messages = CATALOGS.fr;

export function getLocale(): Locale {
  return LOCALES.find((l) => CATALOGS[l] === t) ?? LOCALES[0];
}

export function setLocale(locale: Locale): void {
  t = CATALOGS[locale];
}

/** BCP 47 tag for `Intl` (dates, sorting) of each locale: typed, so a new locale must add one. */
const INTL_LOCALES: Record<Locale, string> = { fr: "fr-FR" };

/** Locale tag for `Intl.DateTimeFormat`, `Intl.Collator`, `localeCompare` (current locale). */
export function intlLocale(): string {
  return INTL_LOCALES[getLocale()];
}

/** Replaces `{name}` placeholders; unknown placeholders are left untouched. */
export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}
