import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { useVault, VaultProvider } from "../../store/VaultStore";
import { TransferSection } from "./TransferSection";

const PASSWORD = "Trombone-Velo-Grenier-47!";

function Titles() {
  return (
    <ul aria-label="titles">
      {useVault().entries.map((e) => (
        <li key={e.id}>{e.title}</li>
      ))}
    </ul>
  );
}

async function setup() {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault(PASSWORD);
  const view = render(
    <ClientProvider client={client}>
      <VaultProvider>
        <TransferSection />
        <Titles />
      </VaultProvider>
    </ClientProvider>,
  );
  const user = userEvent.setup();
  const click = (name: string) => user.click(screen.getByRole("button", { name }));
  return { client, user, click, ...view };
}

describe("encrypted backup", () => {
  it("export_names_the_file_and_a_cancelled_one_says_nothing", async () => {
    const { client, click } = await setup();
    const spy = vi.spyOn(client, "exportBackup").mockResolvedValueOnce(null);
    await click("Exporter une sauvegarde…");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
    await click("Exporter une sauvegarde…");
    expect(await screen.findByRole("status")).toHaveTextContent("Cipher-sauvegarde.cipher");
  });

  it("import_asks_for_the_password_of_the_backup_and_lets_correct_it", async () => {
    const { client, user, click } = await setup();
    await click("Importer une sauvegarde…");
    const field = await screen.findByLabelText<HTMLInputElement>(
      "Mot de passe maître de cette sauvegarde",
    );
    const spy = vi
      .spyOn(client, "importBackup")
      .mockRejectedValueOnce({ code: "wrong_password", message: "Mot de passe incorrect" })
      .mockResolvedValueOnce({ added: 3, known: 4 });
    await user.type(field, "faux{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
    expect(field.value).toBe("");
    await user.type(field, PASSWORD);
    await click("Importer");
    expect(await screen.findByText("Éléments ajoutés : 3. Déjà présents : 4.")).toBeInTheDocument();
    expect(spy).toHaveBeenLastCalledWith(PASSWORD);
  });
});

describe("csv import", () => {
  it("shows_a_summary_before_writing_then_asks_to_delete_the_file", async () => {
    const { client, click } = await setup();
    const spy = vi.spyOn(client, "importCsv");
    await click("Choisir un fichier CSV…");
    expect(
      await screen.findByText("mots-de-passe.csv (Chrome). À ajouter : 1. Déjà présents : 2."),
    ).toBeInTheDocument();
    expect(screen.getByText("Lignes illisibles, ignorées : 5.")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
    expect(screen.queryByText(/Supprimez-le/)).toBeNull();
    await click("Importer");
    expect(await screen.findByText("Éléments ajoutés : 1. Déjà présents : 2.")).toBeInTheDocument();
    expect(await screen.findByText("Élément importé")).toBeInTheDocument();
    expect(screen.getByText(/mots de passe en clair. Supprimez-le/)).toBeInTheDocument();
    const open = vi.spyOn(client, "openImportFolder");
    await click("Ouvrir son dossier");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("deletes_the_file_only_after_a_confirmation_that_tells_what_was_left_out", async () => {
    const { client, user, click } = await setup();
    const spy = vi.spyOn(client, "deleteImportFile");
    await click("Choisir un fichier CSV…");
    await screen.findByText(/À ajouter/);
    expect(screen.queryByRole("button", { name: "Supprimer le fichier…" })).toBeNull();
    await click("Importer");
    await user.click(await screen.findByRole("button", { name: "Supprimer le fichier…" }));
    const dialog = await screen.findByRole("dialog", { name: "Supprimer mots-de-passe.csv ?" });
    expect(dialog).toHaveTextContent("n’ont pas été importées (lignes 5)");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRejectedValueOnce({ code: "delete_failed", message: "Impossible de supprimer" });
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de supprimer");
    await user.click(await screen.findByRole("button", { name: "Supprimer le fichier…" }));
    await user.click(await screen.findByRole("button", { name: "Supprimer" }));
    expect(await screen.findByText("Fichier supprimé.")).toBeInTheDocument();
    expect(screen.queryByText(/mots de passe en clair. Supprimez-le/)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("many_unreadable_lines_are_shortened_and_nothing_new_cannot_be_imported", async () => {
    const { client, click } = await setup();
    vi.spyOn(client, "chooseCsv").mockResolvedValue({
      fileName: "a.csv",
      source: "firefox",
      newEntries: 0,
      duplicates: 0,
      rejected: Array.from({ length: 13 }, (_, i) => i + 2),
    });
    await click("Choisir un fichier CSV…");
    expect(await screen.findByText(/2, 3, 4, .*11 et 3 autres/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Importer" })).toBeDisabled();
    expect(screen.getByText(/Supprimez-le/)).toBeInTheDocument();
  });

  it("cancelling_or_leaving_forgets_the_file", async () => {
    const { client, click, unmount } = await setup();
    const spy = vi.spyOn(client, "cancelImport");
    await click("Choisir un fichier CSV…");
    await screen.findByText(/À ajouter/);
    await click("Annuler");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/À ajouter/)).toBeNull();
    unmount();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe("guided import from a browser", () => {
  it("opens_the_browser_shows_the_steps_and_finds_the_file", async () => {
    const { client, click } = await setup();
    const open = vi.spyOn(client, "openBrowserExport");
    const importing = vi.spyOn(client, "importCsv");
    await screen.findByRole("button", { name: "Edge" });
    expect(screen.queryByRole("button", { name: "Brave" })).toBeNull();
    await click("Chrome");
    expect(open).toHaveBeenCalledWith("chrome");
    expect(await screen.findByText(/^Dans Chrome, .*Ctrl\+V/)).toBeInTheDocument();
    expect(screen.getByText(/« Télécharger le fichier »/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("En attente du fichier");
    expect(
      await screen.findByText(
        /^Mots de passe.csv \(Chrome\). À ajouter : 1/,
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(importing).not.toHaveBeenCalled();
    await click("Importer");
    expect(await screen.findByText("Élément importé")).toBeInTheDocument();
  });

  it("firefox_opens_on_its_passwords_nothing_to_paste", async () => {
    const { user } = await setup();
    await user.click(await screen.findByRole("button", { name: "Firefox" }));
    expect(await screen.findByText(/^Dans Firefox, ouvrez le menu/)).toBeInTheDocument();
    expect(screen.queryByText(/Ctrl\+V/)).toBeNull();
  });

  it("cancelling_stops_the_wait_and_another_file_can_be_chosen", async () => {
    const { client, user, click } = await setup();
    const find = vi.spyOn(client, "findBrowserExport").mockResolvedValue(null);
    const cancel = vi.spyOn(client, "cancelImport");
    await user.click(await screen.findByRole("button", { name: "Edge" }));
    await waitFor(() => expect(find).toHaveBeenCalled(), { timeout: 4000 });
    await click("Annuler");
    expect(cancel).toHaveBeenCalledTimes(1);
    const looks = find.mock.calls.length;
    await new Promise((done) => setTimeout(done, 1800));
    expect(find).toHaveBeenCalledTimes(looks);
    await click("Edge");
    await click("Choisir un fichier CSV…");
    expect(await screen.findByText(/^mots-de-passe.csv/)).toBeInTheDocument();
    expect(screen.queryByText(/En attente/)).toBeNull();
  });

  it("says_when_the_wait_is_over_and_when_the_browser_does_not_open", async () => {
    const { client, user, click } = await setup();
    vi.spyOn(client, "findBrowserExport").mockRejectedValue({ code: "not_found", message: "x" });
    await user.click(await screen.findByRole("button", { name: "Chrome" }));
    expect(
      await screen.findByText(/Cipher n’attend plus le fichier/, {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    vi.spyOn(client, "openBrowserExport").mockRejectedValue({
      code: "open_failed",
      message: "Raté",
    });
    await click("Chrome");
    expect(await screen.findByRole("alert")).toHaveTextContent("Raté");
    expect(screen.queryByText(/En attente/)).toBeNull();
  });

  it("without_a_known_browser_only_the_file_is_offered", async () => {
    const client = createDemoClient({ delayMs: 0 });
    await client.createVault(PASSWORD);
    vi.spyOn(client, "exportBrowsers").mockResolvedValue([]);
    render(
      <ClientProvider client={client}>
        <VaultProvider>
          <TransferSection />
        </VaultProvider>
      </ClientProvider>,
    );
    expect(await screen.findByText(/Exportez d’abord vos mots de passe/)).toBeInTheDocument();
    expect(screen.queryByText(/Où sont vos mots de passe/)).toBeNull();
  });
});

describe("readable export", () => {
  it("needs_the_box_the_password_and_a_second_confirmation", async () => {
    const { client, user, click } = await setup();
    const spy = vi.spyOn(client, "exportCsv");
    const button = screen.getByRole("button", { name: "Exporter en clair…" });
    const password = screen.getByLabelText<HTMLInputElement>("Mot de passe maître");
    await user.type(password, PASSWORD);
    expect(button).toBeDisabled();
    await user.click(screen.getByRole("checkbox"));
    await user.click(button);
    const dialog = await screen.findByRole("dialog");
    expect(spy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(spy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await click("Exporter en clair…");
    await user.click(await screen.findByRole("button", { name: "Exporter en clair" }));
    expect(await screen.findByText(/Cipher-export-en-clair.csv/)).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(PASSWORD);
    expect(password.value).toBe("");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("a_wrong_password_exports_nothing", async () => {
    const { user, click } = await setup();
    await user.type(screen.getByLabelText("Mot de passe maître"), "faux");
    await user.click(screen.getByRole("checkbox"));
    await click("Exporter en clair…");
    await user.click(await screen.findByRole("button", { name: "Exporter en clair" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
    expect(screen.queryByText(/Fichier enregistré/)).toBeNull();
  });
});
