import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import { Onboarding } from "./Onboarding";

const LABEL = "Mot de passe maître de cette sauvegarde";

async function setup() {
  const client = createDemoClient({ delayMs: 0 });
  const onCreated = vi.fn();
  render(
    <ClientProvider client={client}>
      <Onboarding onCreated={onCreated} />
    </ClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "J’ai déjà une sauvegarde" }));
  return { client, onCreated, user };
}

it("a_backup_and_its_password_open_the_vault", async () => {
  const { client, onCreated, user } = await setup();
  expect(screen.queryByLabelText(LABEL)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Choisir le fichier…" }));
  const field = await screen.findByLabelText<HTMLInputElement>(LABEL);
  vi.spyOn(client, "openBackup").mockRejectedValueOnce({
    code: "wrong_password",
    message: "Mot de passe incorrect",
  });
  await user.type(field, "faux{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
  expect(field.value).toBe("");
  expect(onCreated).not.toHaveBeenCalled();
  await user.type(field, "Trombone-Velo-47!{Enter}");
  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  expect(await client.vaultStatus()).toBe("unlocked");
});

it("a_cancelled_choice_stays_and_back_returns_to_the_creation", async () => {
  const { client, user } = await setup();
  const cancel = vi.spyOn(client, "cancelImport");
  vi.spyOn(client, "chooseBackup").mockResolvedValueOnce(null);
  await user.click(screen.getByRole("button", { name: "Choisir le fichier…" }));
  expect(screen.queryByLabelText(LABEL)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retour" }));
  expect(screen.getByRole("button", { name: "Créer le coffre" })).toBeInTheDocument();
  expect(cancel).toHaveBeenCalled();
});
