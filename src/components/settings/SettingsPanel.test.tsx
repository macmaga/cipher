import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "../../lib/client";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { PreferencesProvider } from "../../lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "../../lib/theme";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { SettingsPanel } from "./SettingsPanel";
import type { SettingsSectionId } from "./sections";

afterEach(() => {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.background;
});

function Harness({ initialSection }: { initialSection?: SettingsSectionId }) {
  const [open, setOpen] = useState(true);
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <p data-testid="state">{open ? "open" : "closed"}</p>
      <button type="button" onClick={() => setConfirm(true)}>
        ouvrir-confirmation
      </button>
      <ConfirmDialog
        open={confirm}
        title="Confirmer ?"
        message="Sûr ?"
        confirmLabel="Oui"
        onConfirm={() => setConfirm(false)}
        onCancel={() => setConfirm(false)}
      />
      <SettingsPanel open={open} onClose={() => setOpen(false)} initialSection={initialSection} />
    </>
  );
}

function setup(client: ApiClient = createDemoClient({ delayMs: 0 }), section?: SettingsSectionId) {
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <Harness initialSection={section} />
      </PreferencesProvider>
    </ClientProvider>,
  );
  return client;
}

describe("SettingsPanel", () => {
  it("escape_and_done_close_panel", async () => {
    const user = userEvent.setup();
    setup();
    const dialog = await screen.findByRole("dialog", { name: "Réglages" });
    expect(dialog).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });

  it("done_button_closes_panel", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Terminé" }));
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });

  it("escape_and_tab_only_affect_the_top_dialog", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole("dialog", { name: "Réglages" });
    // Opened through the DOM: the panel traps focus, so a user click would be out of reach.
    screen.getByRole("button", { name: "ouvrir-confirmation", hidden: true }).click();
    const confirm = await screen.findByRole("dialog", { name: "Confirmer ?" });
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(confirm.contains(document.activeElement)).toBe(true);
    }
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirmer ?" })).toBeNull());
    expect(screen.getByTestId("state")).toHaveTextContent("open");
    await user.keyboard("{Escape}");
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });

  it("lists_all_sections_and_switches", async () => {
    const user = userEvent.setup();
    setup();
    const nav = await screen.findByRole("navigation", { name: "Sections des réglages" });
    for (const name of [
      "Général",
      "Sécurité",
      "Apparence",
      "Coffre",
      "Import et export",
      "Raccourcis",
      "À propos",
    ]) {
      expect(within(nav).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("button", { name: "Général" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await user.click(within(nav).getByRole("button", { name: "À propos" }));
    expect(await screen.findByText("Code source sur GitHub")).toBeInTheDocument();
  });

  it("initial_section_is_shown", async () => {
    setup(undefined, "vault");
    expect(await screen.findByRole("button", { name: "Ouvrir le dossier" })).toBeInTheDocument();
  });

  it("focus_is_trapped_inside_panel", async () => {
    const user = userEvent.setup();
    setup();
    const dialog = await screen.findByRole("dialog", { name: "Réglages" });
    for (let i = 0; i < 20; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it("general_changes_are_saved", async () => {
    const user = userEvent.setup();
    const client = createDemoClient({ delayMs: 0 });
    const spy = vi.spyOn(client, "updatePreferences");
    setup(client);

    await user.selectOptions(await screen.findByLabelText("Fermer la fenêtre"), "hide");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ closeBehavior: "hide" }));

    await user.click(screen.getByRole("switch", { name: "Verrouiller à la réduction" }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ lockOnMinimize: true }));
    expect(screen.getByRole("switch", { name: "Verrouiller à la réduction" })).toBeChecked();

    await user.selectOptions(screen.getByLabelText("Verrouillage automatique"), "15");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ autoLockMinutes: 15 }));

    await user.selectOptions(screen.getByLabelText("Effacer le presse-papiers"), "60");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ clipboardClearSeconds: 60 }));
    expect((await client.getPreferences()).clipboardClearSeconds).toBe(60);
  });

  it("save_failure_reverts_and_shows_error", async () => {
    const user = userEvent.setup();
    const client = createDemoClient({ delayMs: 0 });
    vi.spyOn(client, "updatePreferences").mockRejectedValue({
      code: "io",
      message: "Écriture impossible.",
    });
    setup(client);

    const select = await screen.findByLabelText("Verrouillage automatique");
    expect(select).toHaveValue("5");
    await user.selectOptions(select, "30");
    expect(await screen.findByRole("alert")).toHaveTextContent("Écriture impossible.");
    expect(screen.getByLabelText("Verrouillage automatique")).toHaveValue("5");
  });

  it("vault_section_shows_path_and_opens_folder", async () => {
    const user = userEvent.setup();
    const client = createDemoClient({ delayMs: 0 });
    const spy = vi.spyOn(client, "openVaultFolder");
    setup(client, "vault");
    expect(await screen.findByText(/com\.macmaga\.cipher/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ouvrir le dossier" }));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("about_shows_version_and_opens_source_page", async () => {
    const user = userEvent.setup();
    const client = createDemoClient({ delayMs: 0 });
    const spy = vi.spyOn(client, "openSourcePage");
    setup(client, "about");
    expect(await screen.findByText("0.0.0-demo")).toBeInTheDocument();
    expect(screen.getByText("MIT")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Code source sur GitHub" }));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
