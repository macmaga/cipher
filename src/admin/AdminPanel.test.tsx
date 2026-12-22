import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import { AdminPanel } from "./AdminPanel";
import type { AdminApi, LinkPage } from "./adminApi";

const MAIL = {
  from: "Cipher <no-reply@cipher.test>",
  to: "marie@exemple.test",
  subject: "Réinitialiser votre mot de passe maître",
  body: "Ouvrez ce lien",
  link: "https://cipher.test/lien/1",
};

async function setup() {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("Trombone-Velo-Grenier-47!");
  const spies = {
    reset: vi.fn().mockResolvedValue(undefined),
    firstRun: vi.fn().mockResolvedValue(undefined),
    damage: vi.fn().mockResolvedValue(undefined),
    autoLock: vi.fn().mockResolvedValue(undefined),
    errors: vi.fn().mockResolvedValue([
      { code: "wrong_password", message: "Mot de passe incorrect" },
      { code: "save_failed", message: "Impossible d'enregistrer" },
    ]),
    openCredentials: vi.fn().mockResolvedValue(undefined),
    mailbox: vi.fn().mockResolvedValue([MAIL]),
    openLink: vi.fn((_link: string, confirm: boolean) =>
      Promise.resolve<LinkPage>(confirm ? "confirmed" : "valid"),
    ),
    expireLinks: vi.fn().mockResolvedValue(undefined),
    mailDown: vi.fn().mockResolvedValue(undefined),
    ageOutage: vi.fn().mockResolvedValue(undefined),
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

  it("shows_the_received_emails_and_confirms_a_link_from_its_page", async () => {
    const { spies, click } = await setup();
    expect(await screen.findByText(/marie@exemple.test/)).toBeInTheDocument();
    await click("Ouvrir le lien");
    expect(spies.openLink).toHaveBeenLastCalledWith(MAIL.link, false);
    await screen.findByRole("heading", { name: "Confirmer la demande" });
    await click("Confirmer");
    expect(spies.openLink).toHaveBeenLastCalledWith(MAIL.link, true);
    expect(await screen.findByRole("heading", { name: "C’est confirmé" })).toBeInTheDocument();
    await click("Retour à Cipher");
    expect(screen.queryByRole("heading", { name: "C’est confirmé" })).toBeNull();
  });

  it.each([
    ["expired", "Lien expiré"],
    ["used", "Lien déjà utilisé"],
  ] as const)("a_link_that_is_%s_cannot_be_confirmed", async (state, title) => {
    const { spies, click } = await setup();
    await screen.findByText(/marie@exemple.test/);
    spies.openLink.mockResolvedValue(state);
    await click("Ouvrir le lien");
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmer" })).toBeNull();
  });

  it("can_expire_links_and_simulate_an_outage", async () => {
    const { spies, click } = await setup();
    await click("Faire expirer les liens");
    expect(spies.expireLinks).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("checkbox", { name: "Simuler une panne d’envoi" }));
    expect(spies.mailDown).toHaveBeenCalledWith(true);
    await click("Avancer la panne de 24 h");
    expect(spies.ageOutage).toHaveBeenCalledTimes(1);
    spies.ageOutage.mockRejectedValue({ code: "invalid_input", message: "Données invalides" });
    await click("Avancer la panne de 24 h");
    expect(await screen.findByRole("alert")).toHaveTextContent("Aucune panne en cours");
  });
});
