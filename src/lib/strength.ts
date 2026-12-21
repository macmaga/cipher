import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import * as common from "@zxcvbn-ts/language-common";
import * as fr from "@zxcvbn-ts/language-fr";

export type Score = 0 | 1 | 2 | 3 | 4;

let checker: ZxcvbnFactory | null = null;

/** Built once, on first use: common + French dictionaries, all embedded (no network). */
function getChecker(): ZxcvbnFactory {
  checker ??= new ZxcvbnFactory({
    translations: fr.translations,
    graphs: common.adjacencyGraphs,
    dictionary: { ...common.dictionary, ...fr.dictionary },
  });
  return checker;
}

/** Estimated strength of a password, 0 (very weak) to 4 (excellent). Computed locally. */
export function passwordScore(password: string): Score {
  if (password === "") return 0;
  return getChecker().check(password).score;
}
