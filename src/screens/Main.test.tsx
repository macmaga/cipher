import { useEffect, type ReactNode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import type { ApiClient } from "../lib/client";
import { createDemoClient, seedDemoEntries } from "../lib/demoClient";
import { PreferencesProvider } from "../lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "../lib/theme";
import { VaultProvider, useVault, type VaultContextValue } from "../store/VaultStore";
import { Main } from "./Main";

const probe: { current: VaultContextValue | null } = { current: null };

function Loader({ children }: { children: ReactNode }) {
  const v = useVault();
  useEffect(() => {
    probe.current = v;
  });
  const { refreshStatus } = v;
  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);
  return <>{children}</>;
}

async function seededClient(): Promise<ApiClient> {
  // Ticking clock: every call gets a distinct timestamp, like a real edit made later.
  let t = 1_700_000_000_000;
  const client = createDemoClient({ delayMs: 0, now: () => (t += 1000) });
  await client.createVault("password-1");
  await seedDemoEntries(client);
  return client;
}

function renderMain(client: ApiClient) {
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <VaultProvider>
          <Loader>
            <Main />
          </Loader>
        </VaultProvider>
      </PreferencesProvider>
    </ClientProvider>,
  );
}

describe("Main", () => {
  it("edit_from_detail_saves_refreshes_and_keeps_selection", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());

    expect(screen.getByRole("navigation", { name: "Navigation du coffre" })).toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Achats en ligne \(exemple\)/ }));
    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    const dialog = await screen.findByRole("dialog", { name: "Modifier l’élément" });
    const title = within(dialog).getByLabelText("Titre");
    await user.clear(title);
    await user.type(title, "Boutique renommée");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const option = await screen.findByRole("option", { name: /Boutique renommée/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Boutique renommée" })).toBeInTheDocument();
  });

  it("revealed_password_is_masked_again_after_an_edit_changes_it", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());

    await user.click(await screen.findByRole("option", { name: /Banque \(exemple\)/ }));
    await user.click(await screen.findByRole("button", { name: "Afficher le mot de passe" }));
    expect(await screen.findByText("demo-banque-1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Modifier" }));
    const dialog = await screen.findByRole("dialog", { name: "Modifier l’élément" });
    await user.type(within(dialog).getByLabelText("Mot de passe"), "nouveau-secret-9");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // The refetched detail (with its new history line) is on screen, masked.
    expect(await screen.findByRole("heading", { name: "Historique" })).toBeInTheDocument();
    expect(screen.queryByText("demo-banque-1")).not.toBeInTheDocument();
    expect(screen.queryByText("nouveau-secret-9")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Afficher le mot de passe" })).toBeInTheDocument();
  });

  it("saving_an_entry_hidden_by_the_view_resets_the_view_and_selects_it", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });

    await user.click(screen.getByRole("button", { name: /Corbeille/ }));
    const search = screen.getByRole("searchbox", { name: "Rechercher" });
    await user.type(search, "zzz");
    await user.click(screen.getByRole("button", { name: "Nouvel élément" }));
    const dialog = await screen.findByRole("dialog", { name: "Nouvel élément" });
    await user.type(within(dialog).getByLabelText("Titre"), "Compte neuf");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const option = await screen.findByRole("option", { name: /Compte neuf/ });
    await waitFor(() => expect(option).toHaveAttribute("aria-selected", "true"));
    expect(search).toHaveValue("");
    expect(screen.getByRole("button", { name: /Tous les éléments/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(await screen.findByRole("heading", { name: "Compte neuf" })).toBeInTheDocument();
  });

  it("wand_button_opens_sheet", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    const wand = screen.getByRole("button", { name: "Générateur" });
    expect(wand.nextElementSibling ?? wand.previousElementSibling).toHaveAccessibleName(
      "Nouvel élément",
    );
    await user.click(wand);
    const dialog = await screen.findByRole("dialog", { name: "Générateur" });
    expect(within(dialog).getByRole("tab", { name: "Générer" })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: "Tester" })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByTestId("generated-password").textContent).toHaveLength(20),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Main lock", () => {
  it("generator_sheet_does_not_reopen_after_relock", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    renderMain(client);
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    await user.click(screen.getByRole("button", { name: "Générateur" }));
    await screen.findByRole("dialog", { name: "Générateur" });
    // Locking while the sheet is open (Main stays mounted during the lock animation).
    await act(async () => {
      await probe.current?.lock();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await client.unlockVault("password-1");
    await act(async () => {
      await probe.current?.refreshStatus();
    });
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lock_clears_generator_and_tester", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    renderMain(client);
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    await user.click(screen.getByRole("button", { name: "Générateur" }));
    const dialog = await screen.findByRole("dialog", { name: "Générateur" });
    await waitFor(() =>
      expect(within(dialog).getByTestId("generated-password").textContent).toHaveLength(20),
    );
    await user.click(within(dialog).getByRole("tab", { name: "Tester" }));
    await user.type(within(dialog).getByLabelText("Mot de passe à tester"), "tester-secret-xyz");
    await act(async () => {
      await probe.current?.lock();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByTestId("generated-password")).toBeNull();
    expect(document.body.innerHTML).not.toContain("tester-secret-xyz");
    expect(screen.queryByLabelText("Mot de passe à tester")).toBeNull();
  });

  it("settings_button_opens_panel", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());
    const nav = screen.getByRole("navigation", { name: "Navigation du coffre" });
    const names = within(nav)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names.indexOf("Réglages")).toBe(names.indexOf("Verrouiller") - 1);
    await user.click(within(nav).getByRole("button", { name: "Réglages" }));
    expect(await screen.findByRole("dialog", { name: "Réglages" })).toBeInTheDocument();
  });

  it("focus_returns_to_settings_button_after_closing", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());
    const button = await screen.findByRole("button", { name: "Réglages" });
    await user.click(button);
    await screen.findByRole("dialog", { name: "Réglages" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(button).toHaveFocus();
  });

  it("settings_closed_on_lock", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    renderMain(client);
    await user.click(await screen.findByRole("button", { name: "Réglages" }));
    await screen.findByRole("dialog", { name: "Réglages" });
    await act(async () => {
      await probe.current?.lock();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      await client.unlockVault("password-1");
      await probe.current?.refreshStatus();
    });
    await waitFor(() => expect(probe.current?.status).toBe("unlocked"));
    expect(screen.queryByRole("dialog", { name: "Réglages" })).toBeNull();
  });
});
