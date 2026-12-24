// Fails when anything from the test mode or the demo reaches a release, or when the extension could
// use the network.
//   node scripts/check-release.mjs                   scans dist/ (run by `pnpm build`)
//   node scripts/check-release.mjs path/to/cipher    scans built programs too
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

// Each marker with the source file that must contain it: a rename cannot silently disarm the check.
const MARKERS = [
  ["admin_reset", "src-tauri/src/admin_test.rs"],
  ["admin_first_run", "src/admin/adminApi.ts"],
  ["admin_auto_lock", "src/admin/adminApi.ts"],
  ["admin_damage", "src/admin/adminApi.ts"],
  ["admin_open_credentials", "src/admin/adminApi.ts"],
  ["admin_mailbox", "src/admin/adminApi.ts"],
  ["admin_open_link", "src/admin/adminApi.ts"],
  ["admin_expire_links", "src/admin/adminApi.ts"],
  ["admin_mail_down", "src/admin/adminApi.ts"],
  ["admin_age_outage", "src/admin/adminApi.ts"],
  ["cipher.test", "src-tauri/src/admin_test/fake_mail.rs"],
  ["ajidiandfokmpljfdikancmpaehjnmpi", "extension/ids.json"],
  ["cipher-test@macmaga", "extension/ids.json"],
  ["com.macmaga.cipher.test", "src-tauri/src/browser/mod.rs"],
  ["Admin / Test", "src/admin/strings.ts"],
  ["identifiants.txt", "src-tauri/src/admin_test.rs"],
  [".admin-test", "src-tauri/src/admin_test.rs"],
  ["(exemple)", "src/lib/demoClient.ts"],
  ["demo-cipher", "src/main.tsx"],
];

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );

const problems = MARKERS.filter(([text, file]) => !readFileSync(file, "utf8").includes(text)).map(
  ([text, file]) => `marker "${text}" is no longer in ${file}: update this script`,
);

// One version everywhere, and the same as the tag that starts a release.
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const versions = {
  "src-tauri/tauri.conf.json": JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"))
    .version,
  "src-tauri/Cargo.toml": /^version = "(.+)"/m.exec(
    readFileSync("src-tauri/Cargo.toml", "utf8"),
  )?.[1],
};
if (process.env.GITHUB_REF_TYPE === "tag") {
  versions["the tag"] = process.env.GITHUB_REF_NAME.replace(/^v/, "");
}
for (const [where, found] of Object.entries(versions)) {
  if (found !== version) problems.push(`version ${found} in ${where}, ${version} in package.json`);
}

const extension = ["chromium", "firefox"].flatMap((name) => walk(`extension/dist/${name}`));
const files = [...walk("dist"), ...extension, ...process.argv.slice(2)];
for (const file of files) {
  const content = readFileSync(file);
  for (const [text] of MARKERS) {
    if (content.includes(text)) problems.push(`"${text}" found in ${file}`);
  }
}

// The extension only talks to Cipher, and runs no text as code.
const FORBIDDEN =
  /\bfetch\s*\(|XMLHttpRequest|WebSocket|WebTransport|EventSource|RTCPeerConnection|sendBeacon|importScripts|\beval\s*\(|new Function|innerHTML|new Image|["'`(]https?:\/\/\w/;
for (const file of extension.filter((name) => /\.(js|html|css)$/.test(name))) {
  const found = FORBIDDEN.exec(readFileSync(file, "utf8"));
  if (found) problems.push(`"${found[0]}" found in ${file}`);
}

if (problems.length > 0) {
  console.error(`Release check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
// Paths of the computer that built it are in the program: only GitHub's own may be published.
const homes = process.argv
  .slice(2)
  .flatMap((file) => [
    ...new Set(
      [
        ...readFileSync(file, "latin1").matchAll(
          /(?:[A-Z]:\\Users\\|\/Users\/|\/home\/)([\w.-]+)/g,
        ),
      ].map((m) => m[1]),
    ),
  ]);
const foreign = homes.filter((name) => !["runneradmin", "runner"].includes(name));
if (foreign.length > 0) {
  const text = `the program names a folder of this computer (${foreign.length}): publish the one built by GitHub`;
  if (process.env.CI) {
    console.error(`Release check failed:\n- ${text}`);
    process.exit(1);
  }
  console.warn(`Warning: ${text}`);
}
console.log(`Release check: ${files.length} files, no test mode and no demo data.`);
