import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import { errorMessage, retryAfter } from "./errors";

describe("errors", () => {
  it("non_api_error_shows_generic_message", () => {
    // The generic message comes from the i18n catalog, not from a literal in errors.ts.
    expect(t.errors.unexpected).toBe("Une erreur inattendue est survenue");
    expect(errorMessage(new Error("boom"))).toBe(t.errors.unexpected);
    expect(errorMessage("x")).toBe(t.errors.unexpected);
    expect(errorMessage({ code: "locked", message: "Coffre verrouillé" })).toBe(
      "Coffre verrouillé",
    );
  });

  it("retry_after_reads_ms", () => {
    expect(retryAfter({ code: "too_many_attempts", message: "m", retryAfterMs: 2000 })).toBe(2000);
    expect(retryAfter({ code: "wrong_password", message: "m" })).toBeNull();
    expect(retryAfter(null)).toBeNull();
  });
});
