import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, it, vi } from "vitest";
import App from "./App";
import { ClientProvider } from "./lib/ClientContext";
import { startDemo } from "./lib/demoClient";
import { PreferencesProvider } from "./lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "./lib/theme";
import { WindowStyleApiProvider } from "./lib/WindowStyleApiContext";

/** Names, roles and structure only: colors need a real browser (see palette.test.ts for them). */
async function problems() {
  const { violations } = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false } },
  });
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" ; ")}`);
}

let openedClient: Awaited<ReturnType<typeof startDemo>>;

async function open(mode: "new" | "locked" | null) {
  const client = await startDemo(mode, "password-1", 0);
  openedClient = client;
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <WindowStyleApiProvider
          api={{
            get: () => Promise.resolve("opaque"),
            set: () => Promise.resolve(false),
            restart: () => Promise.resolve(),
          }}
        >
          <App />
        </WindowStyleApiProvider>
      </PreferencesProvider>
    </ClientProvider>,
  );
  return userEvent.setup();
}

it("welcome_screen_is_accessible", async () => {
  await open("new");
  await screen.findByRole("heading", { name: "Bienvenue dans Cipher" });
  expect(await problems()).toEqual([]);
});

it("lock_and_forgotten_password_screens_are_accessible", async () => {
  const user = await open("locked");
  await screen.findByRole("heading", { name: "Cipher est verrouillé" });
  expect(await problems()).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Mot de passe oublié ?" }));
  await screen.findByRole("heading", { level: 1 });
  expect(await problems()).toEqual([]);
});

it("vault_and_its_sheets_are_accessible", async () => {
  const user = await open(null);
  await user.click(await screen.findByRole("option", { name: /Banque/ }));
  await screen.findByRole("heading", { name: /Banque/ });
  expect(await problems()).toEqual([]);
  for (const name of ["Nouvel élément", "Générateur", "Mettre à la corbeille"]) {
    await user.click(screen.getByRole("button", { name }));
    await screen.findByRole("dialog");
    expect(await problems()).toEqual([]);
    await user.keyboard("{Escape}");
  }
});

it("browser_settings_and_requests_are_accessible", async () => {
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
  try {
    const user = await open(null);
    await user.click(await screen.findByRole("button", { name: "Réglages" }));
    await user.click(await screen.findByRole("button", { name: "Navigateurs" }));
    await user.click(await screen.findByRole("switch"));
    const link = await screen.findByRole("dialog", { name: "Relier Chrome ?" });
    expect(await problems()).toEqual([]);
    await user.click(within(link).getByRole("button", { name: "Relier" }));
    await screen.findByRole("button", { name: "Retirer Chrome" });
    expect(await problems()).toEqual([]);
    await openedClient.setBrowserFill(true);
    await screen.findByRole("dialog", { name: /sur cette page/ });
    expect(await problems()).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("every_settings_section_is_accessible", async () => {
  const user = await open(null);
  await user.click(await screen.findByRole("button", { name: "Réglages" }));
  const panel = await screen.findByRole("dialog", { name: "Réglages" });
  for (const button of within(within(panel).getByRole("navigation")).getAllByRole("button")) {
    await user.click(button);
    expect(await problems()).toEqual([]);
  }
});
