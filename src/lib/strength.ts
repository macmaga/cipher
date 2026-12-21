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

export interface PasswordEvaluation {
  score: Score;
  guessesLog10: number;
  /** Estimated entropy: log2 of zxcvbn's guess count. */
  entropyBits: number;
  /** Offline attack on a slow hash (10^4 guesses per second), in French. */
  crackTime: string;
  warning: string;
  suggestions: string[];
}

/** Full local evaluation for the tester. `null` for an empty password. Never leaves this process. */
export function evaluatePassword(password: string): PasswordEvaluation | null {
  if (password === "") return null;
  const result = getChecker().check(password);
  return {
    score: result.score,
    guessesLog10: result.guessesLog10,
    entropyBits: result.guessesLog10 * Math.log2(10),
    crackTime: result.crackTimes.offlineSlowHashingXPerSecond.display,
    warning: result.feedback.warning ?? "",
    suggestions: result.feedback.suggestions,
  };
}
