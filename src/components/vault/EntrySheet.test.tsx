import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import type { ApiClient } from "../../lib/client";
import type { EntryDetail, EntryInput } from "../../lib/api";
import { ToastProvider } from "../ui/Toast";
import { EntrySheet } from "./EntrySheet";

type Mode = Parameters<typeof EntrySheet>[0]["mode"];

async function makeClient(): Promise<ApiClient> {
  const client = createDemoClient({ password: "password-1", delayMs: 0 });
  await client.unlockVault("password-1");
  return client;
}

function setup(client: ApiClient, mode: Mode = { kind: "create" }) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const ui = (open: boolean, m: Mode = mode) => (
    <ClientProvider client={client}>
      <ToastProvider>
        <EntrySheet open={open} mode={m} onClose={onClose} onSaved={onSaved} />
      </ToastProvider>
    </ClientProvider>
  );
  const view = render(ui(true));
  return { onClose, onSaved, rerender: view.rerender, ui };
}

async function existingLogin(client: ApiClient): Promise<EntryDetail> {
  return client.createEntry({
    title: "Banque",
    favorite: false,
    tags: ["a"],
    folder: null,
    fields: {
      type: "login",
      url: "https://b.example",
      username: "jean",
      password: "secret-1",
      notes: "n",
    },
  });
}

describe("EntrySheet", () => {
  it("create_login_sends_input", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    const { onSaved, onClose } = setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "Courriel");
    await userEvent.type(screen.getByLabelText("Site web"), "https://mail.example");
    await userEvent.type(screen.getByLabelText("Nom d’utilisateur"), "jean");
    await userEvent.type(screen.getByLabelText("Mot de passe"), "pw-123");
    await userEvent.type(screen.getByLabelText("Notes"), "une note");
    await userEvent.click(screen.getByLabelText("Favori"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const expected: EntryInput = {
      title: "Courriel",
      favorite: true,
      tags: [],
      folder: null,
      fields: {
        type: "login",
        url: "https://mail.example",
        username: "jean",
        password: "pw-123",
        notes: "une note",
      },
    };
    expect(spy).toHaveBeenCalledWith(expected);
    expect((onSaved.mock.calls[0]?.[0] as EntryDetail).title).toBe("Courriel");
    expect(onClose).toHaveBeenCalled();
  });

  it("create_note_sends_input", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    const { onSaved } = setup(client);
    await userEvent.click(screen.getByRole("radio", { name: "Note sécurisée" }));
    expect(screen.queryByLabelText("Mot de passe")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Titre"), "Code");
    await userEvent.type(screen.getByLabelText("Texte"), "1234");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith({
      title: "Code",
      favorite: false,
      tags: [],
      folder: null,
      fields: { type: "secure_note", text: "1234" },
    });
  });

  it("edit_prefills_and_keeps_password_when_empty", async () => {
    const client = await makeClient();
    const entry = await existingLogin(client);
    const spy = vi.spyOn(client, "updateEntry");
    const { onSaved } = setup(client, { kind: "edit", entry });
    expect(screen.getByLabelText("Titre")).toHaveValue("Banque");
    expect(screen.getByLabelText("Site web")).toHaveValue("https://b.example");
    expect(screen.getByLabelText("Nom d’utilisateur")).toHaveValue("jean");
    expect(screen.getByLabelText("Mot de passe")).toHaveValue("");
    expect(screen.getByLabelText("Étiquettes")).toHaveValue("a");
    expect(
      screen.getByText("Laisser vide pour conserver le mot de passe actuel"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Titre"), " 2");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith(entry.id, {
      title: "Banque 2",
      favorite: false,
      tags: ["a"],
      folder: null,
      fields: {
        type: "login",
        url: "https://b.example",
        username: "jean",
        password: null,
        notes: "n",
      },
    });
  });

  it("edit_with_new_password_sends_it", async () => {
    const client = await makeClient();
    const entry = await existingLogin(client);
    const spy = vi.spyOn(client, "updateEntry");
    const { onSaved } = setup(client, { kind: "edit", entry });
    await userEvent.type(screen.getByLabelText("Mot de passe"), "nouveau-2");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const input = spy.mock.calls[0][1];
    expect(input.fields).toMatchObject({ type: "login", password: "nouveau-2" });
  });

  it("tags_are_split_trimmed_deduplicated", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    const { onSaved } = setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "T");
    await userEvent.type(screen.getByLabelText("Étiquettes"), " a, b ,, a ,c,B ");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy.mock.calls[0][0].tags).toEqual(["a", "b", "c"]);
  });

  it("save_disabled_without_title", async () => {
    const client = await makeClient();
    setup(client);
    const save = screen.getByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Titre"), "  ");
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Titre"), "x");
    expect(save).toBeEnabled();
  });

  it("save_error_is_shown", async () => {
    const client = await makeClient();
    vi.spyOn(client, "createEntry").mockRejectedValue({
      code: "save_failed",
      message: "Échec de l’enregistrement",
    });
    const { onSaved, onClose } = setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Échec de l’enregistrement");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });

  it("form_resets_on_reopen", async () => {
    const client = await makeClient();
    const { rerender, ui } = setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "Brouillon");
    await userEvent.type(screen.getByLabelText("Mot de passe"), "tapé");
    rerender(ui(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    rerender(ui(true));
    expect(screen.getByLabelText("Titre")).toHaveValue("");
    expect(screen.getByLabelText("Mot de passe")).toHaveValue("");
  });
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("EntrySheet in-flight and edge cases", () => {
  it("cannot_close_while_saving_and_saves_once", async () => {
    const client = await makeClient();
    const real = await existingLogin(client);
    const d = deferred<EntryDetail>();
    const spy = vi.spyOn(client, "createEntry").mockReturnValue(d.promise);
    const { onSaved, onClose } = setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "x");
    const save = screen.getByRole("button", { name: "Enregistrer" });
    await userEvent.dblClick(save);
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Annuler" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledTimes(1);
    d.resolve(real);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("onsaved_throwing_does_not_show_save_error", async () => {
    const client = await makeClient();
    const onClose = vi.fn();
    const onSaved = vi.fn(() => {
      throw new Error("boom");
    });
    const errors: unknown[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = (e: PromiseRejectionEvent | Event) => e.preventDefault?.();
    window.addEventListener("unhandledrejection", handler);
    render(
      <ClientProvider client={client}>
        <EntrySheet open mode={{ kind: "create" }} onClose={onClose} onSaved={onSaved} />
      </ClientProvider>,
    );
    await userEvent.type(screen.getByLabelText("Titre"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    window.removeEventListener("unhandledrejection", handler);
    expect(errors).toEqual([]);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("switching_type_clears_incompatible_fields", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    const { onSaved } = setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "T");
    await userEvent.type(screen.getByLabelText("Mot de passe"), "secret");
    await userEvent.click(screen.getByRole("radio", { name: "Note sécurisée" }));
    await userEvent.type(screen.getByLabelText("Texte"), "abc");
    await userEvent.click(screen.getByRole("radio", { name: "Identifiant" }));
    expect(screen.getByLabelText("Mot de passe")).toHaveValue("");
    await userEvent.click(screen.getByRole("radio", { name: "Note sécurisée" }));
    expect(screen.getByLabelText("Texte")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Texte"), "z");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy.mock.calls[0]?.[0]).toMatchObject({
      title: "T",
      fields: { type: "secure_note", text: "z" },
    });
  });

  it("password_input_attributes", async () => {
    const client = await makeClient();
    setup(client);
    const pw = screen.getByLabelText("Mot de passe");
    expect(pw).toHaveAttribute("type", "password");
    expect(pw).toHaveAttribute("autocomplete", "new-password");
    expect(pw).toHaveAttribute("spellcheck", "false");
  });

  it("edit_secure_note_keeps_folder", async () => {
    const client = await makeClient();
    const entry = await client.createEntry({
      title: "Note",
      favorite: false,
      tags: [],
      folder: "dossier",
      fields: { type: "secure_note", text: "ancien" },
    });
    const spy = vi.spyOn(client, "updateEntry");
    const { onSaved } = setup(client, { kind: "edit", entry });
    expect(screen.getByLabelText("Texte")).toHaveValue("ancien");
    expect(screen.queryByLabelText("Mot de passe")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Texte"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith(entry.id, {
      title: "Note",
      favorite: false,
      tags: [],
      folder: "dossier",
      fields: { type: "secure_note", text: "ancien!" },
    });
  });

  it("use_fills_entry_password_and_collapses", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    const { onSaved } = setup(client);
    const wand = screen.getByRole("button", { name: "Générer un mot de passe" });
    expect(wand).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("generated-password")).toBeNull();
    await userEvent.click(wand);
    expect(wand).toHaveAttribute("aria-expanded", "true");
    // Inline panel, not a second sheet.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    const output = screen.getByTestId("generated-password");
    await waitFor(() => expect(output.textContent ?? "").toHaveLength(20));
    const password = output.textContent ?? "";
    await userEvent.click(screen.getByRole("button", { name: "Utiliser" }));
    expect(screen.getByLabelText("Mot de passe")).toHaveValue(password);
    expect(screen.queryByTestId("generated-password")).toBeNull();
    expect(wand).toHaveAttribute("aria-expanded", "false");
    expect(wand).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Titre"), "Site");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const input = spy.mock.calls[0][0];
    expect(input.fields.type === "login" ? input.fields.password : null).toBe(password);
  });

  it("inline_generator_enter_does_not_submit_entry", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    setup(client);
    await userEvent.type(screen.getByLabelText("Titre"), "Site");
    await userEvent.click(screen.getByRole("button", { name: "Générer un mot de passe" }));
    const field = screen.getByRole("spinbutton", { name: "Longueur en caractères" });
    await userEvent.type(field, "{Enter}");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("EntrySheet url warning", () => {
  it("entry_sheet_warns_on_url_with_credentials", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "createEntry");
    const { onSaved } = setup(client);
    expect(screen.queryByRole("note")).toBeNull();
    await userEvent.type(screen.getByLabelText("Titre"), "Louche");
    await userEvent.type(screen.getByLabelText("Site web"), "https://a.example@evil.example");
    expect((await screen.findByRole("note")).textContent).toContain(
      "Cette adresse contient un identifiant ou un mot de passe",
    );
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});
