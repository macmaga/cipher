import { intlLocale } from "../i18n";
import type { EntrySummary } from "./api";

export type Filter =
  { kind: "all" | "favorites" | "logins" | "notes" | "trash" } | { kind: "tag"; tag: string };

export type SortKey = "name" | "updated";

export function filterEntries(list: EntrySummary[], filter: Filter): EntrySummary[] {
  if (filter.kind === "trash") return list.filter((e) => e.deletedAt !== null);
  const live = list.filter((e) => e.deletedAt === null);
  switch (filter.kind) {
    case "all":
      return live;
    case "favorites":
      return live.filter((e) => e.favorite);
    case "logins":
      return live.filter((e) => e.kind === "login");
    case "notes":
      return live.filter((e) => e.kind === "secure_note");
    case "tag":
      return live.filter((e) => e.tags.some((tag) => tagKey(tag) === tagKey(filter.tag)));
  }
}

/** Case- and accent-insensitive comparison in the current locale. */
const collator = () => new Intl.Collator(intlLocale(), { sensitivity: "base" });

function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/** Matches title, URL and username; notes are not part of the summary so are not searched. */
export function searchEntries(list: EntrySummary[], query: string): EntrySummary[] {
  const q = normalize(query.trim());
  if (q === "") return list;
  return list.filter((e) =>
    [e.title, e.url, e.username].some((f) => f !== null && normalize(f).includes(q)),
  );
}

export function sortEntries(list: EntrySummary[], sort: SortKey): EntrySummary[] {
  const copy = [...list];
  if (sort === "updated") return copy.sort((a, b) => b.updatedAt - a.updatedAt);
  const { compare } = collator();
  return copy.sort((a, b) => compare(a.title, b.title));
}

export function countByFilter(
  list: EntrySummary[],
): Record<"all" | "favorites" | "logins" | "notes" | "trash", number> {
  return {
    all: filterEntries(list, { kind: "all" }).length,
    favorites: filterEntries(list, { kind: "favorites" }).length,
    logins: filterEntries(list, { kind: "logins" }).length,
    notes: filterEntries(list, { kind: "notes" }).length,
    trash: filterEntries(list, { kind: "trash" }).length,
  };
}

/** Two tags that differ only by case are the same one, as in the entry sheet. */
const tagKey = (tag: string) => tag.toLowerCase();

/** Sorted distinct tags of non-trashed entries. */
export function allTags(list: EntrySummary[]): string[] {
  const tags = new Map<string, string>();
  for (const e of list) {
    if (e.deletedAt !== null) continue;
    for (const tag of e.tags) if (!tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
  }
  return [...tags.values()].sort(collator().compare);
}
