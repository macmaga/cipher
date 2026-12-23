import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import ids from "../ids.json";
import { manifest } from "../manifest";

const release = manifest("release", "0.2.0");

it("permissions_are_exactly_these", () => {
  expect(release.permissions).toEqual(["nativeMessaging", "storage"]);
  expect(release.host_permissions).toEqual(["http://*/*", "https://*/*"]);
  // Main page only, and nothing a web page can load.
  expect(release.content_scripts).toEqual([
    {
      matches: ["http://*/*", "https://*/*"],
      js: ["content.js"],
      run_at: "document_idle",
      all_frames: false,
    },
  ]);
  expect(release).not.toHaveProperty("web_accessible_resources");
  expect(release).not.toHaveProperty("externally_connectable");
  expect(release.content_security_policy.extension_pages).toBe(
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
});

it("extension_id_matches_the_one_cipher_allows", () => {
  for (const mode of ["release", "test"] as const) {
    const key = Buffer.from(manifest(mode, "0.2.0").key, "base64");
    const id = [...createHash("sha256").update(key).digest().subarray(0, 16)]
      .map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15)))
      .join("");
    expect(id).toBe(ids[mode].chromium);
  }
});
