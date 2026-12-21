import { describe, expect, it } from "vitest";
import { hasCredentials, isHttpUrl } from "./url";

describe("url_helpers", () => {
  it("isHttpUrl accepts http(s) with a host and ignores surrounding spaces", () => {
    expect(isHttpUrl("https://a.b")).toBe(true);
    expect(isHttpUrl("  http://a.b/x ")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isHttpUrl("a.b")).toBe(false);
    expect(isHttpUrl(null)).toBe(false);
  });

  it("hasCredentials detects a user name or a password in the address", () => {
    expect(hasCredentials("https://u:p@a.b")).toBe(true);
    expect(hasCredentials("https://u@a.b")).toBe(true);
    expect(hasCredentials("https://:p@a.b")).toBe(true);
    expect(hasCredentials("https://a.b")).toBe(false);
    expect(hasCredentials("https://a.b/x@y")).toBe(false);
    expect(hasCredentials("javascript:alert(1)")).toBe(false);
    expect(hasCredentials("")).toBe(false);
  });
});
