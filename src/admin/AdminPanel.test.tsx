import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import { AdminPanel } from "./AdminPanel";
import type { AdminApi } from "./adminApi";

async function setup() {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("Trombone-Velo-Grenier-47!");
  const spies = {
    reset: vi.fn().mockResolvedValue(undefined),
    firstRun: vi.fn().mockResolvedValue(undefined),
    autoLock: vi.fn().mockResolvedValue(undefined),
    errors: vi.fn().mockResolvedValue([
      { code: "wrong_password", message: "Mot de passe incorrect" },
      { code: "save_failed", message: "Impossible d'enregistrer" },
    ]),
    openCredentials: vi.fn().mockResolvedValue(undefined),
  };
  const api: AdminApi = spies;
  const restart = vi.fn();
  render(
    <ClientProvider client={client}>
      <AdminPanel api={api} restart={restart} />
    </ClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Admin / Test" }));
  const click = (name: string) => user.click(screen.getByRole("button", { name }));
  return { client, spies, restart, click };
}

describe("AdminPanel", () => {
  it.each([
    ["Remplir", "reset", [true]],
    ["Vider", "reset", [false]],
    ["Première connexion", "firstRun", []],
  ] as const)("%s_rebuilds_then_restarts", async (name, command, args) => {
    const { spies, restart, click } = await setup();
    await click(name);
    await waitFor(() => expect(restart).toHaveBeenCalledTimes(1));
    expect(spies[command]).toHaveBeenCalledWith(...args);
  });

  it("a_failure_is_shown_and_does_not_restart", async () => {
    const { spies, restart, click } = await setup();
    spies.reset.mockRejectedValue({ code: "invalid_input", message: "Données invalides" });
    await click("Vider");
    expect(await screen.findByRole("alert")).toHaveTextContent("Données invalides");
    expect(restart).not.toHaveBeenCalled();
  });

  it("auto_lock_needs_an_open_vault", async () => {
    const { client, spies, click } = await setup();
    await client.lockVault();
    await click("Verrouillage automatique");
    expect(await screen.findByRole("alert")).toHaveTextContent("ouvrez-le");
    expect(spies.autoLock).not.toHaveBeenCalled();
  });

  it("auto_lock_runs_on_an_open_vault", async () => {
    const { spies, click } = await setup();
    await click("Verrouillage automatique");
    await waitFor(() => expect(spies.autoLock).toHaveBeenCalledTimes(1));
  });

  it("lists_every_error_with_its_code", async () => {
    const { click } = await setup();
    await click("Afficher les erreurs");
    expect(await screen.findByText("save_failed")).toBeInTheDocument();
    expect(screen.getByText("Mot de passe incorrect")).toBeInTheDocument();
  });

  it.each([
    ["Lien expiré", /a expiré/],
    ["Lien déjà utilisé", /a déjà servi/],
  ])("%s_locks_and_offers_no_reset", async (name, text) => {
    const { client, click } = await setup();
    await click(name);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(await client.vaultStatus()).toBe("locked");
    expect(screen.queryByRole("button", { name: "Continuer" })).not.toBeInTheDocument();
  });

  it("a_valid_link_still_asks_for_the_recovery_key", async () => {
    const { client, click } = await setup();
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key);
    await click("Lien valide");
    await click("Continuer");
    expect(await screen.findByLabelText("Clé de récupération")).toBeInTheDocument();
  });
});
