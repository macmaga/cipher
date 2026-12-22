import { describe, expect, it } from "vitest";
import type { EntrySummary } from "./api";
import { allTags, countByFilter, filterEntries, searchEntries, sortEntries } from "./entries";

function make(over: Partial<EntrySummary> & { id: string; title: string }): EntrySummary {
  return {
    kind: "login",
    url: null,
    username: null,
    favorite: false,
    tags: [],
    folder: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...over,
  };
}

const list: EntrySummary[] = [
  make({ id: "1", title: "Banque", favorite: true, tags: ["finance"], updatedAt: 5 }),
  make({ id: "2", title: "école", username: "Zoé", updatedAt: 9 }),
  make({ id: "3", title: "Mémo", kind: "secure_note", tags: ["perso", "finance"], updatedAt: 7 }),
  make({ id: "4", title: "Vieux", deletedAt: 10, favorite: true, tags: ["old"] }),
  make({ id: "5", title: "Azur", url: "https://azur.example", updatedAt: 2 }),
];

describe("entries", () => {
  it("filter_excludes_trash_except_trash_filter", () => {
    expect(filterEntries(list, { kind: "all" }).map((e) => e.id)).toEqual(["1", "2", "3", "5"]);
    expect(filterEntries(list, { kind: "trash" }).map((e) => e.id)).toEqual(["4"]);
    expect(filterEntries(list, { kind: "favorites" }).map((e) => e.id)).toEqual(["1"]);
    expect(filterEntries(list, { kind: "logins" }).map((e) => e.id)).toEqual(["1", "2", "5"]);
    expect(filterEntries(list, { kind: "notes" }).map((e) => e.id)).toEqual(["3"]);
    expect(filterEntries(list, { kind: "tag", tag: "finance" }).map((e) => e.id)).toEqual([
      "1",
      "3",
    ]);
    expect(filterEntries(list, { kind: "tag", tag: "old" })).toEqual([]);
  });

  it("search_ignores_case_and_accents", () => {
    expect(searchEntries(list, "ECOLE").map((e) => e.id)).toEqual(["2"]);
    expect(searchEntries(list, "memo").map((e) => e.id)).toEqual(["3"]);
    expect(searchEntries(list, "zoe").map((e) => e.id)).toEqual(["2"]);
    expect(searchEntries(list, "AZUR.example").map((e) => e.id)).toEqual(["5"]);
    expect(searchEntries(list, "  ").length).toBe(list.length);
    expect(searchEntries(list, "introuvable")).toEqual([]);
  });

  it("sort_by_name_and_updated", () => {
    expect(sortEntries(list, "name").map((e) => e.id)).toEqual(["5", "1", "2", "3", "4"]);
    expect(sortEntries(list, "updated").map((e) => e.id)).toEqual(["2", "3", "1", "5", "4"]);
    expect(list[0].id).toBe("1");
  });

  it("counts_per_category_and_tags", () => {
    expect(countByFilter(list)).toEqual({
      all: 4,
      favorites: 1,
      logins: 3,
      notes: 1,
      trash: 1,
    });
    expect(allTags(list)).toEqual(["finance", "perso"]);
  });

  it("tags_that_differ_by_case_are_one", () => {
    const list = [
      make({ id: "1", title: "a", tags: ["Travail"] }),
      make({ id: "2", title: "b", tags: ["travail"] }),
    ];
    expect(allTags(list)).toEqual(["Travail"]);
    expect(filterEntries(list, { kind: "tag", tag: "Travail" })).toHaveLength(2);
  });
});
