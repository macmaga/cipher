// Writes THIRD-PARTY-LICENSES.txt: the libraries inside the program, with their licence texts.
//   node scripts/third-party.mjs        (run before a release, after `pnpm install`)
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const run = (command) =>
  JSON.parse(
    execSync(command, {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "inherit"],
    }),
  );

const TARGETS = [
  "x86_64-pc-windows-msvc",
  "aarch64-apple-darwin",
  "x86_64-apple-darwin",
  "x86_64-unknown-linux-gnu",
];

/** Crates linked into the program (no build or test tools), for every system it is made for. */
function crates() {
  const found = new Map();
  for (const target of TARGETS) {
    const meta = run(
      `cargo metadata --locked --format-version 1 --filter-platform ${target} --manifest-path src-tauri/Cargo.toml`,
    );
    const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
    const packages = new Map(meta.packages.map((p) => [p.id, p]));
    const queue = [meta.resolve.root];
    const seen = new Set(queue);
    while (queue.length > 0) {
      for (const dep of nodes.get(queue.pop()).deps) {
        if (seen.has(dep.pkg) || !dep.dep_kinds.some((k) => k.kind === null)) continue;
        seen.add(dep.pkg);
        queue.push(dep.pkg);
        const p = packages.get(dep.pkg);
        found.set(dep.pkg, {
          name: `${p.name} ${p.version}`,
          license: p.license ?? "see its text",
          dir: dirname(p.manifest_path),
        });
      }
    }
  }
  return [...found.values()];
}

/** npm packages of the interface. */
function packages() {
  return Object.entries(run("pnpm licenses list --prod --json")).flatMap(([license, list]) =>
    list.flatMap((p) =>
      p.paths.map((dir, i) => ({ name: `${p.name} ${p.versions[i]}`, license, dir })),
    ),
  );
}

function licenceTexts(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), "utf8").replace(/\r\n/g, "\n").trim());
}

const all = [...crates(), ...packages()].sort((a, b) => (a.name < b.name ? -1 : 1));
const texts = new Map();
const without = [];
for (const item of all) {
  const found = licenceTexts(item.dir);
  if (found.length === 0) without.push(item.name);
  for (const text of found) texts.set(text, [...(texts.get(text) ?? []), item.name]);
}

const line = "=".repeat(80);
writeFileSync(
  "THIRD-PARTY-LICENSES.txt",
  [
    "Cipher contains the libraries below, each under its own licence.",
    "The word list of the passphrases is the EFF large wordlist, by the Electronic Frontier",
    "Foundation, CC BY 3.0 US: https://www.eff.org/dice",
    "Those whose package has no licence text are only named here. The sources of all of them are on",
    "https://crates.io and https://www.npmjs.com, unchanged.",
    "",
    ...all.map((i) => `- ${i.name}: ${i.license}`),
    ...[...texts].map(([text, names]) => `\n${line}\n${names.join(", ")}\n${line}\n\n${text}`),
    "",
  ].join("\n"),
);
console.log(
  `${all.length} libraries, ${texts.size} texts. Without a text of their own: ${without.join(", ") || "none"}`,
);
