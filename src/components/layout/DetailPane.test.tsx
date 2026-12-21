import { useEffect, type ReactNode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient, seedDemoEntries } from "../../lib/demoClient";
import type { ApiClient } from "../../lib/client";
import { VaultProvider, useVault, type VaultContextValue } from "../../store/VaultStore";
import { DetailPane } from "./DetailPane";
import { PasswordField } from "../vault/PasswordField";
import { ToastProvider } from "../ui/Toast";

const probe: { current: VaultContextValue | null } = { current: null };
function vault(): VaultContextValue {
  if (!probe.current) throw new Error("probe not mounted");
  return probe.current;
}

function Probe({ children }: { children: ReactNode }) {
  const v = useVault();
  useEffect(() => {
    probe.current = v;
  });
  const { refreshEntries } = v;
  useEffect(() => {
    void refreshEntries();
  }, [refreshEntries]);
  return <>{children}</>;
}

async function seededClient(): Promise<ApiClient> {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("password-1");
  await seedDemoEntries(client);
  return client;
}

function renderPane(client: ApiClient, onEdit: () => void = () => {}) {
  return render(
    <ClientProvider client={client}>
      <VaultProvider>
        <ToastProvider>
          <Probe>
            <DetailPane onEdit={onEdit} />
          </Probe>
        </ToastProvider>
      </VaultProvider>
    </ClientProvider>,
  );
}

async function selectTitle(title: string) {
  await waitFor(() => expect(vault().entries.length).toBeGreaterThan(0));
  const entry = vault().entries.find((e) => e.title === title);
  if (!entry) throw new Error("missing seed entry");
  act(() => vault().select(entry.id));
  return entry;
}

const BANQUE = "Banque (exemple)";

/** Clicks « Mettre à la corbeille » and confirms in the dialog. */
async function trashAndConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Mettre à la corbeille" }));
  const dialog = await screen.findByRole("dialog", { name: /à la corbeille \?/ });
  await user.click(within(dialog).getByRole("button", { name: "Mettre à la corbeille" }));
}

describe("DetailPane", () => {
  it("shows an empty state when nothing is selected", async () => {
    renderPane(await seededClient());
    expect(await screen.findByText("Aucun élément sélectionné")).toBeInTheDocument();
  });

  it("detail_shows_login_fields_without_password", async () => {
    renderPane(await seededClient());
    await selectTitle(BANQUE);
    expect(await screen.findByRole("heading", { name: BANQUE })).toBeInTheDocument();
    expect(screen.getByText("https://banque.example")).toBeInTheDocument();
    expect(screen.getByText("jean.dupont")).toBeInTheDocument();
    expect(screen.getByText("Site web")).toBeInTheDocument();
    expect(screen.getByText("Nom d’utilisateur")).toBeInTheDocument();
    expect(screen.getByText("Mot de passe")).toBeInTheDocument();
    expect(screen.queryByText("demo-banque-1")).not.toBeInTheDocument();
    expect(screen.getByText("finance")).toBeInTheDocument();
    expect(screen.getByText("Création")).toBeInTheDocument();
  });

  it("reveal_fetches_and_hides_clears", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    const spy = vi.spyOn(client, "revealPassword");
    renderPane(client);
    await selectTitle(BANQUE);
    await screen.findByRole("heading", { name: BANQUE });
    expect(spy).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Afficher le mot de passe" }));
    expect(await screen.findByText("demo-banque-1")).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Masquer le mot de passe" }));
    expect(screen.queryByText("demo-banque-1")).not.toBeInTheDocument();
  });

  it("revealed_password_is_cleared_on_selection_change", async () => {
    const user = userEvent.setup();
    renderPane(await seededClient());
    await selectTitle(BANQUE);
    await user.click(await screen.findByRole("button", { name: "Afficher le mot de passe" }));
    expect(await screen.findByText("demo-banque-1")).toBeInTheDocument();
    await selectTitle("Messagerie (exemple)");
    await screen.findByRole("heading", { name: "Messagerie (exemple)" });
    expect(screen.queryByText("demo-banque-1")).not.toBeInTheDocument();
    expect(screen.queryByText("demo-mail-1")).not.toBeInTheDocument();
    await selectTitle(BANQUE);
    await screen.findByRole("heading", { name: BANQUE });
    expect(screen.queryByText("demo-banque-1")).not.toBeInTheDocument();
  });

  it("ignores a late reveal response after the entry changed", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    let release: (v: string) => void = () => {};
    vi.spyOn(client, "revealPassword").mockImplementation(
      () => new Promise<string>((resolve) => (release = resolve)),
    );
    renderPane(client);
    await selectTitle(BANQUE);
    await user.click(await screen.findByRole("button", { name: "Afficher le mot de passe" }));
    await selectTitle("Messagerie (exemple)");
    await screen.findByRole("heading", { name: "Messagerie (exemple)" });
    await act(async () => {
      release("late-secret");
      await Promise.resolve();
    });
    expect(screen.queryByText("late-secret")).not.toBeInTheDocument();
  });

  it("secure_note_shows_text", async () => {
    renderPane(await seededClient());
    await selectTitle("Portail (exemple)");
    expect(await screen.findByText("Code d’exemple : 1234 (fictif)")).toBeInTheDocument();
    expect(screen.queryByText("Mot de passe")).not.toBeInTheDocument();
  });

  it("trash_requires_confirmation", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    const spy = vi.spyOn(client, "trashEntry");
    renderPane(client);
    const entry = await selectTitle(BANQUE);
    await user.click(await screen.findByRole("button", { name: "Mettre à la corbeille" }));
    const dialog = await screen.findByRole("dialog", {
      name: `Mettre « ${BANQUE} » à la corbeille ?`,
    });
    expect(within(dialog).getByText(/restaurer depuis la Corbeille/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(spy).not.toHaveBeenCalled();
    expect(vault().entries.find((e) => e.id === entry.id)?.deletedAt).toBeNull();
    await trashAndConfirm(user);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  });

  it("trash_then_restore", async () => {
    const user = userEvent.setup();
    renderPane(await seededClient());
    const entry = await selectTitle(BANQUE);
    await trashAndConfirm(user);
    await waitFor(() =>
      expect(vault().entries.find((e) => e.id === entry.id)?.deletedAt).not.toBeNull(),
    );
    act(() => vault().setFilter({ kind: "trash" }));
    act(() => vault().select(entry.id));
    await user.click(await screen.findByRole("button", { name: "Restaurer" }));
    await waitFor(() =>
      expect(vault().entries.find((e) => e.id === entry.id)?.deletedAt).toBeNull(),
    );
  });

  it("delete_requires_confirmation", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    renderPane(client);
    const entry = await selectTitle(BANQUE);
    await trashAndConfirm(user);
    await waitFor(() =>
      expect(vault().entries.find((e) => e.id === entry.id)?.deletedAt).toBeTruthy(),
    );
    act(() => vault().setFilter({ kind: "trash" }));
    act(() => vault().select(entry.id));
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    await screen.findByRole("dialog");
    expect(vault().entries.some((e) => e.id === entry.id)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(vault().entries.some((e) => e.id === entry.id)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Supprimer définitivement" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Supprimer définitivement" }));
    await waitFor(() => expect(vault().entries.some((e) => e.id === entry.id)).toBe(false));
  });

  it("empty_trash_requires_confirmation", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    renderPane(client);
    const entry = await selectTitle(BANQUE);
    await client.trashEntry(entry.id);
    act(() => vault().setFilter({ kind: "trash" }));
    await act(() => vault().refreshEntries());
    act(() => vault().select(null));
    const spy = vi.spyOn(client, "emptyTrash");
    await user.click(await screen.findByRole("button", { name: "Vider la corbeille" }));
    expect(spy).not.toHaveBeenCalled();
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(spy).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Vider la corbeille" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Vider la corbeille" }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(vault().entries.some((e) => e.id === entry.id)).toBe(false));
  });

  it("duplicate_selects_copy", async () => {
    const user = userEvent.setup();
    renderPane(await seededClient());
    const entry = await selectTitle(BANQUE);
    await user.click(await screen.findByRole("button", { name: "Dupliquer" }));
    expect(await screen.findByRole("heading", { name: `${BANQUE} (copie)` })).toBeInTheDocument();
    expect(vault().selectedId).not.toBe(entry.id);
    expect(vault().entries.some((e) => e.title === `${BANQUE} (copie)`)).toBe(true);
  });

  it("history_shows_dates_only", async () => {
    const client = await seededClient();
    renderPane(client);
    const entry = await selectTitle(BANQUE);
    await client.updateEntry(entry.id, {
      title: BANQUE,
      favorite: true,
      tags: ["finance"],
      folder: null,
      fields: {
        type: "login",
        url: "https://banque.example",
        username: "jean.dupont",
        password: "changed-secret-2",
        notes: "",
      },
    });
    act(() => vault().select(null));
    act(() => vault().select(entry.id));
    expect(await screen.findByText(/Modifié le/)).toBeInTheDocument();
    expect(screen.queryByText("demo-banque-1")).not.toBeInTheDocument();
    expect(screen.queryByText("changed-secret-2")).not.toBeInTheDocument();
  });

  it("calls onEdit with the entry detail", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    renderPane(await seededClient(), onEdit);
    await selectTitle(BANQUE);
    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ title: BANQUE }));
  });
});

describe("PasswordField", () => {
  it("is masked by default", async () => {
    const client = await seededClient();
    render(
      <ClientProvider client={client}>
        <PasswordField entryId="demo-1" />
      </ClientProvider>,
    );
    expect(screen.getByText("••••••••••")).toBeInTheDocument();
  });
});

describe("DetailPane hardening", () => {
  it("drops the loaded detail after lock", async () => {
    const client = await seededClient();
    renderPane(client);
    const entry = await selectTitle(BANQUE);
    await screen.findByRole("heading", { name: BANQUE });
    await act(() => vault().lock());
    expect(screen.queryByText("jean.dupont")).not.toBeInTheDocument();
    vi.spyOn(client, "getEntry").mockImplementation(() => new Promise(() => {}));
    act(() => vault().select(entry.id));
    expect(screen.queryByRole("heading", { name: BANQUE })).not.toBeInTheDocument();
    expect(screen.queryByText("jean.dupont")).not.toBeInTheDocument();
  });

  it("shows the error instead of loading when getEntry fails", async () => {
    const client = await seededClient();
    renderPane(client);
    await waitFor(() => expect(vault().entries.length).toBeGreaterThan(0));
    vi.spyOn(client, "getEntry").mockRejectedValue(new Error("boom"));
    await selectTitle(BANQUE);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Chargement…")).not.toBeInTheDocument();
  });

  it("closes an open confirm dialog when the selection changes", async () => {
    const user = userEvent.setup();
    renderPane(await seededClient());
    const entry = await selectTitle(BANQUE);
    await trashAndConfirm(user);
    await waitFor(() =>
      expect(vault().entries.find((e) => e.id === entry.id)?.deletedAt).toBeTruthy(),
    );
    act(() => vault().setFilter({ kind: "trash" }));
    act(() => vault().select(entry.id));
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    await screen.findByRole("dialog");
    act(() => vault().select(null));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("DetailPane guards", () => {
  it("duplicate_runs_once_while_pending_and_disables_actions", async () => {
    const client = await seededClient();
    const realDuplicate = client.duplicateEntry;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(client, "duplicateEntry").mockImplementation(async (id) => {
      await gate;
      return realDuplicate(id);
    });
    renderPane(client);
    await selectTitle(BANQUE);
    const button = await screen.findByRole("button", { name: "Dupliquer" });
    // Two clicks inside one act: the second one lands before React re-renders.
    act(() => {
      button.click();
      button.click();
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Dupliquer" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mettre à la corbeille" })).toBeDisabled();
    await act(async () => {
      release();
      await gate;
    });
    expect(await screen.findByRole("heading", { name: `${BANQUE} (copie)` })).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(vault().entries.filter((e) => e.title === `${BANQUE} (copie)`)).toHaveLength(1);
  });

  it("login_without_password_shows_a_dash_and_no_reveal_button", async () => {
    const client = await seededClient();
    await client.createEntry({
      title: "Sans secret",
      favorite: false,
      tags: [],
      folder: null,
      fields: { type: "login", url: "", username: "anon", password: "", notes: "" },
    });
    renderPane(client);
    await selectTitle("Sans secret");
    await screen.findByRole("heading", { name: "Sans secret" });
    expect(screen.getByText("Mot de passe")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Afficher le mot de passe" })).toBeNull();
    expect(screen.queryByText("••••••••••")).toBeNull();
  });

  describe("copy and open", () => {
    it("copy_username_calls_client_with_id", async () => {
      const user = userEvent.setup();
      const client = await seededClient();
      const spy = vi.spyOn(client, "copyEntryField");
      renderPane(client);
      const entry = await selectTitle(BANQUE);
      await user.click(await screen.findByRole("button", { name: "Copier le nom d’utilisateur" }));
      await waitFor(() => expect(spy).toHaveBeenCalledWith(entry.id, "username"));
    });

    it("copy_password_never_reveals_in_dom", async () => {
      const user = userEvent.setup();
      const client = await seededClient();
      const reveal = vi.spyOn(client, "revealPassword");
      renderPane(client);
      await selectTitle(BANQUE);
      await user.click(await screen.findByRole("button", { name: "Copier le mot de passe" }));
      await screen.findByRole("status");
      expect(document.body.textContent).not.toContain("demo-banque-1");
      expect(reveal).not.toHaveBeenCalled();
    });

    it("copy_keeps_keyboard_focus_on_button", async () => {
      const user = userEvent.setup();
      renderPane(await seededClient());
      await selectTitle(BANQUE);
      const button = await screen.findByRole("button", { name: "Copier le mot de passe" });
      button.focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copié"));
      expect(document.activeElement).toBe(button);
    });

    it("copy_in_flight_does_not_disable_buttons", async () => {
      const user = userEvent.setup();
      const client = await seededClient();
      let release: (v: { clearAfterSeconds: number }) => void = () => {};
      const spy = vi
        .spyOn(client, "copyEntryField")
        .mockImplementation(() => new Promise((resolve) => (release = resolve)));
      renderPane(client);
      await selectTitle(BANQUE);
      const button = await screen.findByRole("button", { name: "Copier le mot de passe" });
      await user.click(button);
      expect(button).not.toBeDisabled();
      // The in-flight guard still blocks a second copy.
      await user.click(button);
      expect(spy).toHaveBeenCalledTimes(1);
      await act(async () => {
        release({ clearAfterSeconds: 30 });
        await Promise.resolve();
      });
    });

    it("copy_shows_toast_with_delay", async () => {
      const user = userEvent.setup();
      renderPane(await seededClient());
      await selectTitle(BANQUE);
      await user.click(await screen.findByRole("button", { name: "Copier le mot de passe" }));
      expect((await screen.findByRole("status")).textContent).toBe(
        "Copié · effacé du presse-papiers dans 30 s",
      );
    });

    it("copy_buttons_reachable_by_keyboard", async () => {
      const user = userEvent.setup();
      const client = await seededClient();
      const spy = vi.spyOn(client, "copyEntryField");
      renderPane(client);
      await selectTitle(BANQUE);
      const button = await screen.findByRole("button", { name: "Copier le nom d’utilisateur" });
      await user.tab({ shift: true });
      for (let i = 0; i < 10 && document.activeElement !== button; i++) await user.tab();
      expect(document.activeElement).toBe(button);
      await user.keyboard("{Enter}");
      await waitFor(() => expect(spy).toHaveBeenCalled());
    });

    it("open_button_only_for_http_urls", async () => {
      const user = userEvent.setup();
      const client = await seededClient();
      const open = vi.spyOn(client, "openEntryUrl");
      const make = (title: string, url: string) =>
        client.createEntry({
          title,
          favorite: false,
          tags: [],
          folder: null,
          fields: { type: "login", url, username: "u", password: "p", notes: "" },
        });
      await make("Piege", "javascript:alert(1)");
      await make("Sans schema", "banque.example");
      await make("Fichier", "file:///etc/passwd");
      renderPane(client);
      for (const title of ["Piege", "Sans schema", "Fichier"]) {
        await selectTitle(title);
        await screen.findByRole("heading", { name: title });
        expect(screen.queryByRole("button", { name: "Ouvrir le site" })).toBeNull();
      }
      const entry = await selectTitle(BANQUE);
      await user.click(await screen.findByRole("button", { name: "Ouvrir le site" }));
      await waitFor(() => expect(open).toHaveBeenCalledWith(entry.id));
    });

    describe("url with credentials", () => {
      const WARNING = "Cette adresse contient un identifiant ou un mot de passe";
      async function withCredentialsUrl(client: ApiClient) {
        return client.createEntry({
          title: "Louche",
          favorite: false,
          tags: [],
          folder: null,
          fields: {
            type: "login",
            url: "https://banque.example@evil.example",
            username: "u",
            password: "p",
            notes: "",
          },
        });
      }

      it("detail_warns_on_url_with_credentials", async () => {
        const client = await seededClient();
        await withCredentialsUrl(client);
        renderPane(client);
        await selectTitle("Louche");
        expect((await screen.findByRole("note")).textContent).toContain(WARNING);
        await selectTitle(BANQUE);
        await screen.findByRole("heading", { name: BANQUE });
        expect(screen.queryByRole("note")).toBeNull();
      });

      it("open_url_with_credentials_asks_confirmation", async () => {
        const user = userEvent.setup();
        const client = await seededClient();
        const created = await withCredentialsUrl(client);
        const open = vi.spyOn(client, "openEntryUrl");
        renderPane(client);
        await selectTitle("Louche");
        await user.click(await screen.findByRole("button", { name: "Ouvrir le site" }));
        const dialog = await screen.findByRole("dialog");
        expect(dialog.textContent).toContain(WARNING);
        expect(open).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(open).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Ouvrir le site" }));
        const again = await screen.findByRole("dialog");
        await user.click(within(again).getByRole("button", { name: "Ouvrir quand même" }));
        await waitFor(() => expect(open).toHaveBeenCalledWith(created.id));
      });
    });

    it("copy_error_shows_message", async () => {
      const user = userEvent.setup();
      const client = await seededClient();
      vi.spyOn(client, "copyEntryField").mockRejectedValue({
        code: "clipboard_unavailable",
        message: "Impossible d’accéder au presse-papiers.",
      });
      renderPane(client);
      await selectTitle(BANQUE);
      await user.click(await screen.findByRole("button", { name: "Copier le mot de passe" }));
      expect((await screen.findByRole("alert")).textContent).toContain("presse-papiers");
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("no_copy_password_button_without_password", async () => {
      const client = await seededClient();
      await client.createEntry({
        title: "Sans mdp",
        favorite: false,
        tags: [],
        folder: null,
        fields: { type: "login", url: "", username: "", password: "", notes: "" },
      });
      renderPane(client);
      await selectTitle("Sans mdp");
      await screen.findByRole("heading", { name: "Sans mdp" });
      expect(screen.queryByRole("button", { name: "Copier le mot de passe" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Copier le nom d’utilisateur" })).toBeNull();
    });
  });
});
