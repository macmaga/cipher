import { describe, expect, it } from "vitest";
import { evaluatePassword, passwordScore } from "./strength";

describe("passwordScore", () => {
  it("weak_password_scores_below_three", () => {
    expect(passwordScore("password123")).toBeLessThan(3);
    expect(passwordScore("")).toBe(0);
  });

  it("strong_passphrase_scores_at_least_three", () => {
    expect(passwordScore("lampe-orbite-tulipe-nuage-cuivre-8")).toBeGreaterThanOrEqual(3);
  });
});

describe("evaluatePassword", () => {
  it("returns null for empty and French feedback for azerty", () => {
    expect(evaluatePassword("")).toBeNull();
    const e = evaluatePassword("azerty");
    expect(e?.score).toBe(0);
    expect(e?.entropyBits).toBeCloseTo((e?.guessesLog10 ?? 0) * Math.log2(10));
    expect(e?.warning).not.toBe("");
    expect(`${e?.warning}${e?.suggestions.join("")}`).not.toMatch(/Add another|straightforward/);
  });
});
