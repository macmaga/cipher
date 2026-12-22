/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

it("the_interface_gets_only_the_tauri_permissions_it_uses", () => {
  const { permissions } = JSON.parse(read("src-tauri/capabilities/default.json")) as {
    permissions: string[];
  };
  // Everything else is one of our own commands. No `:default` set: they bring unused rights.
  expect(permissions.filter((p) => p.includes(":")).sort()).toEqual([
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "core:window:allow-internal-toggle-maximize",
    "core:window:allow-is-fullscreen",
    "core:window:allow-is-maximized",
    "core:window:allow-minimize",
    "core:window:allow-set-fullscreen",
    "core:window:allow-show",
    "core:window:allow-start-dragging",
    "core:window:allow-toggle-maximize",
  ]);
  const commands = [...read("src-tauri/build.rs").matchAll(/^ {4}"(\w+)",$/gm)].map(
    ([, name]) => `allow-${name.replace(/_/g, "-")}`,
  );
  expect(permissions.filter((p) => !p.includes(":")).sort()).toEqual(
    commands.filter((c) => !c.startsWith("allow-admin-")).sort(),
  );
});
