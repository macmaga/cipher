import { describe, expect, it } from "vitest";
import { passwordScore } from "./strength";

describe("passwordScore", () => {
  it("weak_password_scores_below_three", () => {
    expect(passwordScore("password123")).toBeLessThan(3);
    expect(passwordScore("")).toBe(0);
  });

  it("strong_passphrase_scores_at_least_three", () => {
    expect(passwordScore("lampe-orbite-tulipe-nuage-cuivre-8")).toBeGreaterThanOrEqual(3);
  });
});
