import { describe, expect, it } from "vitest";
import { errorMessage, retryAfter } from "./errors";

describe("errors", () => {
  it("non_api_error_shows_generic_message", () => {
    expect(errorMessage(new Error("boom"))).toBe("Une erreur inattendue est survenue");
    expect(errorMessage("x")).toBe("Une erreur inattendue est survenue");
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
