import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import { Lock } from "./Lock";

const OFFER = "Coffre abîmé ? Ouvrir une sauvegarde";
const wrong = { code: "wrong_password", message: "Mot de passe incorrect ou coffre endommagé" };

async function setup() {
  const client = createDemoClient({ delayMs: 0, password: "Trombone-Velo-47!" });
  vi.spyOn(client, "unlockVault").mockRejectedValue(wrong);
  const onUnlocked = vi.fn();
  render(
    <ClientProvider client={client}>
      <Lock onUnlocked={onUnlocked} />
    </ClientProvider>,
  );
  const user = userEvent.setup();
  const field = () => screen.getByLabelText<HTMLInputElement>("Mot de passe maître");
  const fail = async () => {
    await user.type(field(), "essai{Enter}");
    await waitFor(() => expect(field().value).toBe(""));
  };
  await fail();
  expect(screen.queryByRole("button", { name: OFFER })).toBeNull();
  await fail();
  await user.click(await screen.findByRole("button", { name: OFFER }));
  return { client, onUnlocked, user, field };
}

it("offered_after_two_refusals_and_says_which_backup_was_opened", async () => {
  const { client, onUnlocked, user, field } = await setup();
  const open = vi
    .spyOn(client, "openAutomaticBackup")
    .mockRejectedValueOnce(wrong)
    .mockResolvedValueOnce(new Date(2026, 11, 20, 18, 30).getTime());
  await user.type(field(), "faux{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
  expect(field().value).toBe("");
  await user.type(field(), "bon{Enter}");
  expect(await screen.findByText(/sauvegarde du 20 décembre 2026/)).toBeInTheDocument();
  expect(open).toHaveBeenLastCalledWith("bon");
  expect(onUnlocked).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Continuer" }));
  expect(onUnlocked).toHaveBeenCalledTimes(1);
});

it("a_healthy_vault_just_opens_and_back_returns_to_the_lock_screen", async () => {
  const { onUnlocked, user, field } = await setup();
  await user.click(screen.getByRole("button", { name: "Retour" }));
  await user.click(screen.getByRole("button", { name: OFFER }));
  await user.type(field(), "Trombone-Velo-47!{Enter}");
  await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
});
