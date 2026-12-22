import { useEffect, type ReactNode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import type { ApiClient } from "../lib/client";
import { createDemoClient, seedDemoEntries } from "../lib/demoClient";
import { PreferencesProvider } from "../lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "../lib/theme";
import { withEmail } from "../test/emailStub";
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
  it("says_when_an_old_backup_could_not_be_updated", async () => {
    const user = userEvent.setup();
    renderMain({ ...(await seededClient()), oldBackupsRemain: () => Promise.resolve(true) });
    const notice = await screen.findByRole("region", { name: "Sauvegardes à mettre à jour" });
    expect(notice).toHaveTextContent(/s’ouvre peut-être encore avec un ancien mot de passe/);
    await user.click(within(notice).getByRole("button", { name: "Compris" }));
    expect(screen.queryByRole("region", { name: "Sauvegardes à mettre à jour" })).toBeNull();
  });

  it("focus_returns_to_the_list_after_a_trash", async () => {
    const user = userEvent.setup();
    renderMain(await seededClient());
    await user.click(await screen.findByRole("option", { name: /Banque \(exemple\)/ }));
    await user.click(await screen.findByRole("button", { name: "Mettre à la corbeille" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mettre à la corbeille" }));
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /Banque \(exemple\)/ })).toBeNull(),
    );
    await waitFor(() => expect(screen.getByRole("listbox")).toHaveFocus());
  });

  it("offers_to_add_an_address_once_the_vault_has_a_key", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    withEmail(client);
    await client.confirmRecoveryKey(await client.beginRecoveryKey(null));
    renderMain(client);
    await user.click(await screen.findByRole("button", { name: "Ajouter une adresse" }));
    const panel = await screen.findByRole("dialog", { name: "Réglages" });
    expect(await within(panel).findByLabelText("Adresse email")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Terminé" }));
    await user.click(await screen.findByRole("button", { name: "Rappeler plus tard" }));
    expect(screen.queryByRole("button", { name: "Ajouter une adresse" })).toBeNull();
  });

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

  it("focus_returns_to_settings_button_after_closing_when_no_list", async () => {
    const user = userEvent.setup();
    // Empty vault: no entry list to take the focus back.
    const client = createDemoClient({ delayMs: 0 });
    await client.createVault("password-1");
    renderMain(client);
    await screen.findByText("Aucun élément");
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

describe("Main shortcuts", () => {
  async function ready() {
    const user = userEvent.setup();
    const client = await seededClient();
    renderMain(client);
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    return { user, client };
  }

  /** Selects an entry by clicking it: the click puts the focus on the list. */
  async function selectBanque(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("option", { name: /Banque \(exemple\)/ }));
    await screen.findByRole("heading", { name: "Banque (exemple)" });
    expect(screen.getByRole("listbox", { name: "Éléments" })).toHaveFocus();
  }

  it("ctrl_n_opens_new_entry_sheet", async () => {
    const { user } = await ready();
    await user.keyboard("{Control>}n{/Control}");
    expect(await screen.findByRole("dialog", { name: "Nouvel élément" })).toBeInTheDocument();
  });

  it("ctrl_f_focuses_search", async () => {
    const { user } = await ready();
    await user.keyboard("{Control>}f{/Control}");
    expect(screen.getByRole("searchbox", { name: "Rechercher" })).toHaveFocus();
  });

  it("ctrl_l_locks", async () => {
    const { user } = await ready();
    await user.keyboard("{Control>}l{/Control}");
    await waitFor(() => expect(probe.current?.status).toBe("locked"));
  });

  it("ctrl_g_opens_generator", async () => {
    const { user } = await ready();
    await user.keyboard("{Control>}g{/Control}");
    expect(await screen.findByRole("dialog", { name: "Générateur" })).toBeInTheDocument();
  });

  it("ctrl_comma_opens_settings", async () => {
    const { user } = await ready();
    await user.keyboard("{Control>},{/Control}");
    expect(await screen.findByRole("dialog", { name: "Réglages" })).toBeInTheDocument();
    // Pressed again while the panel is open: nothing reopens or stacks.
    await user.keyboard("{Control>},{/Control}");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("ctrl_c_copies_password_when_list_focused_without_selection", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    await user.keyboard("{Control>}c{/Control}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][1]).toBe("password");
    expect(await screen.findByText(/Copié · effacé du presse-papiers/)).toBeInTheDocument();
  });

  it("ctrl_c_with_selection_copies_natively", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    // The user selected some text of the detail (to copy it): the native copy must win.
    const heading = screen.getByRole("heading", { name: "Banque (exemple)" });
    window.getSelection()?.selectAllChildren(heading);
    const event = new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true });
    act(() => {
      screen.getByRole("listbox", { name: "Éléments" }).dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();

    // Focus outside the list and the detail (sidebar): native copy too.
    window.getSelection()?.removeAllRanges();
    screen.getByRole("button", { name: /Tous les éléments/ }).focus();
    await user.keyboard("{Control>}c{/Control}");
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();
  });

  it("ctrl_c_copies_after_closing_settings", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    await user.click(screen.getByRole("button", { name: "Réglages" }));
    await screen.findByRole("dialog", { name: "Réglages" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("listbox", { name: "Éléments" })).toHaveFocus();
    await user.keyboard("{Control>}c{/Control}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][1]).toBe("password");
  });

  it("ctrl_c_copies_after_closing_a_sheet", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    await user.click(screen.getByRole("button", { name: "Nouvel élément" }));
    await screen.findByRole("dialog", { name: "Nouvel élément" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("listbox", { name: "Éléments" })).toHaveFocus();
    await user.keyboard("{Control>}c{/Control}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  });

  it("ctrl_c_copies_after_a_sidebar_filter_click", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    // The filter keeps the selected entry visible: the focus goes back to the list.
    await user.click(screen.getByRole("button", { name: /Tous les éléments/ }));
    await waitFor(() => expect(screen.getByRole("listbox", { name: "Éléments" })).toHaveFocus());
    await user.keyboard("{Control>}c{/Control}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][1]).toBe("password");
  });

  it("delete_with_focus_on_list_toolbar_does_nothing", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "trashEntry");
    await selectBanque(user);
    screen.getByRole("button", { name: "Nouvel élément" }).focus();
    await user.keyboard("{Delete}");
    screen.getByRole("button", { name: "Générateur" }).focus();
    await user.keyboard("{Delete}");
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole("option", { name: /Banque \(exemple\)/ })).toBeInTheDocument();
  });

  it("unlock_puts_the_focus_on_the_list", async () => {
    const { client } = await ready();
    await act(async () => {
      await probe.current?.lock();
    });
    await waitFor(() => expect(probe.current?.status).toBe("locked"));
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => {
      await client.unlockVault("password-1");
      await probe.current?.refreshStatus();
    });
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    await waitFor(() => expect(screen.getByRole("listbox", { name: "Éléments" })).toHaveFocus());
  });

  it("ctrl_b_copies_username", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    await user.keyboard("{Control>}b{/Control}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0][1]).toBe("username");
  });

  it("delete_moves_selection_to_trash", async () => {
    const { user, client } = await ready();
    const spy = vi.spyOn(client, "trashEntry");
    await selectBanque(user);
    await user.keyboard("{Delete}");
    // Delete asks the same confirmation as the button; nothing moves before it.
    const confirm = await screen.findByRole("dialog", {
      name: "Mettre « Banque (exemple) » à la corbeille ?",
    });
    expect(spy).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Mettre à la corbeille" }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /Banque \(exemple\)/ })).toBeNull(),
    );

    // In the trash, Delete asks the existing permanent-delete confirmation.
    const remove = vi.spyOn(client, "deleteEntry");
    await user.click(screen.getByRole("button", { name: /Corbeille/ }));
    await selectBanque(user);
    await user.keyboard("{Delete}");
    expect(
      await screen.findByRole("dialog", { name: "Supprimer définitivement ?" }),
    ).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
  });

  it("shortcuts_ignored_in_text_fields", async () => {
    const { user, client } = await ready();
    const trash = vi.spyOn(client, "trashEntry");
    const copy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    const search = screen.getByRole("searchbox", { name: "Rechercher" });
    await user.click(search);
    await user.keyboard("{Control>}n{/Control}");
    await user.keyboard("{Control>}l{/Control}");
    await user.keyboard("{Control>}g{/Control}");
    await user.keyboard("{Control>}c{/Control}");
    await user.keyboard("{Delete}");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(probe.current?.status).toBe("unlocked");
    expect(trash).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();

    // Inside a field of the entry sheet: Ctrl+L does not lock; Escape still closes the sheet.
    await user.click(screen.getByRole("button", { name: "Nouvel élément" }));
    const dialog = await screen.findByRole("dialog", { name: "Nouvel élément" });
    await user.click(within(dialog).getByLabelText("Titre"));
    await user.keyboard("{Control>}l{/Control}");
    await user.keyboard("{Control>}g{/Control}");
    expect(probe.current?.status).toBe("unlocked");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shortcuts_disabled_when_locked", async () => {
    const { user, client } = await ready();
    const copy = vi.spyOn(client, "copyEntryField");
    await selectBanque(user);
    await act(async () => {
      await probe.current?.lock();
    });
    await waitFor(() => expect(probe.current?.status).toBe("locked"));
    // Main stays mounted during the lock animation: its shortcuts must be off.
    await user.keyboard("{Control>}n{/Control}");
    await user.keyboard("{Control>}g{/Control}");
    await user.keyboard("{Control>},{/Control}");
    await user.keyboard("{Control>}c{/Control}");
    const lockSpy = vi.spyOn(client, "lockVault");
    await user.keyboard("{Control>}l{/Control}");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(copy).not.toHaveBeenCalled();
    expect(lockSpy).not.toHaveBeenCalled();

    // Nothing pressed while locked surfaces after the next unlock.
    await act(async () => {
      await client.unlockVault("password-1");
      await probe.current?.refreshStatus();
    });
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
