// Builds the browser extension:
//   node extension/build.mjs        extension/dist/chromium, shipped with Cipher
//   node extension/build.mjs test   extension/dist/chromium-test, for the test mode only
// Not minified: anyone can read what runs in the browser.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { build, runnerImport } from "vite";

const root = import.meta.dirname;
const mode = process.argv[2] === "test" ? "test" : "release";
const out = resolve(root, "dist", mode === "test" ? "chromium-test" : "chromium");
const { module } = await runnerImport(resolve(root, "manifest.ts"));
const { version } = JSON.parse(readFileSync(resolve(root, "../package.json"), "utf8"));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, entry] of [
  ["background", "src/background.ts"],
  ["content", "src/content/index.ts"],
  ["popup", "src/popup/index.ts"],
]) {
  await build({
    configFile: false,
    logLevel: "warn",
    root,
    publicDir: false,
    define: { __HOST_NAME__: JSON.stringify(module.hostName(mode)) },
    build: {
      outDir: out,
      emptyOutDir: false,
      minify: false,
      target: "chrome126",
      lib: {
        entry: resolve(root, entry),
        formats: ["iife"],
        name: "cipher",
        fileName: () => `${name}.js`,
      },
    },
  });
}
for (const file of ["popup.html", "popup.css"]) {
  copyFileSync(resolve(root, "src/popup", file), resolve(out, file));
}
const icons = resolve(root, "../src-tauri/icons");
copyFileSync(resolve(icons, "32x32.png"), resolve(out, "icon-32.png"));
copyFileSync(resolve(icons, "128x128.png"), resolve(out, "icon-128.png"));
writeFileSync(
  resolve(out, "manifest.json"),
  `${JSON.stringify(module.manifest(mode, version), null, 2)}\n`,
);
console.log(`Extension: ${out}`);
