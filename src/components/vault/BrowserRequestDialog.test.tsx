import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { PreferencesProvider } from "../../lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "../../lib/theme";
import App from "../../App";

async function setup(locked = false) {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("password-1");
  await client.createEntry({
    title: "Banque",
    favorite: false,
    tags: [],
    folder: null,
    fields: {
      type: "login",
      url: "https://banque.example",
      username: "moi",
      password: "pw",
      notes: "",
    },
  });
  if (locked) await client.lockVault();
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <App />
      </PreferencesProvider>
    </ClientProvider>,
  );
  if (!locked) await screen.findByRole("option", { name: /Banque/ });
  return { client, user: userEvent.setup() };
}

const linkDialog = () => screen.findByRole("dialog", { name: "Relier Chrome ?" });

/** Links Chrome, then asks for the change of address. */
async function siteDialog({ client, user }: Awaited<ReturnType<typeof setup>>) {
  await client.setBrowserFill(true);
  await user.click(within(await linkDialog()).getByRole("button", { name: "Relier" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await client.setBrowserFill(true);
  return screen.findByRole("dialog", { name: "Utiliser « Banque » sur cette page ?" });
}

describe("BrowserRequestDialog", () => {
  it("link_dialog_shows_the_code_and_the_browser", async () => {
    const { client, user } = await setup();
    await client.setBrowserFill(true);
    const dialog = await linkDialog();
    expect(within(dialog).getByText("471 093")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Relier" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await client.browserStatus()).browsers.map((b) => b.name)).toEqual(["Chrome"]);
  });

  it("refuse_is_the_default_button", async () => {
    const { client, user } = await setup();
    await client.setBrowserFill(true);
    const refuse = within(await linkDialog()).getByRole("button", { name: "Refuser" });
    expect(refuse).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await client.browserStatus()).browsers).toEqual([]);
    expect(await client.browserRequest()).toBeNull();
  });

  it("escape_refuses", async () => {
    const { client, user } = await setup();
    await client.setBrowserFill(true);
    await linkDialog();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await client.browserStatus()).browsers).toEqual([]);
    expect(await client.browserRequest()).toBeNull();
  });

  it("site_dialog_shows_both_addresses", async () => {
    const bench = await setup();
    const dialog = await siteDialog(bench);
    expect(within(dialog).getByText("https://banque.example")).toBeInTheDocument();
    expect(within(dialog).getByText("https://connexion.banque.example")).toBeInTheDocument();
    await bench.user.click(within(dialog).getByRole("button", { name: "Remplacer l’adresse" }));
    await waitFor(async () =>
      expect((await bench.client.listEntries())[0].url).toBe("https://connexion.banque.example"),
    );
  });

  it("request_waits_for_unlock", async () => {
    const { client, user } = await setup(true);
    await client.setBrowserFill(true);
    const field = await screen.findByLabelText("Mot de passe maître");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.type(field, "password-1{Enter}");
    expect(await linkDialog()).toBeInTheDocument();
  });

  it("an_expired_request_closes_and_says_so", async () => {
    const { client, user } = await setup();
    await client.setBrowserFill(true);
    const dialog = await linkDialog();
    vi.spyOn(client, "answerBrowserRequest").mockRejectedValueOnce({
      code: "not_found",
      message: "Élément introuvable",
    });
    vi.spyOn(client, "browserRequest").mockResolvedValue(null);
    await user.click(within(dialog).getByRole("button", { name: "Relier" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(/Cette demande n’est plus valable/)).toBeInTheDocument();
  });
});
