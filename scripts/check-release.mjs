// Fails when anything from the test mode or the demo reaches a release.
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

const files = [...walk("dist"), ...process.argv.slice(2)];
for (const file of files) {
  const content = readFileSync(file);
  for (const [text] of MARKERS) {
    if (content.includes(text)) problems.push(`"${text}" found in ${file}`);
  }
}

if (problems.length > 0) {
  console.error(`Release check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Release check: ${files.length} files, no test mode and no demo data.`);
