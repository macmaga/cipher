import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { VaultProvider } from "../../store/VaultStore";
import { SecuritySection } from "./SecuritySection";

const CURRENT = "Trombone-Velo-Grenier-47!";
const NEXT = "Cheval-Lampe-Orage-91?";

async function setup() {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault(CURRENT);
  const view = render(
    <ClientProvider client={client}>
      <VaultProvider>
        <SecuritySection />
      </VaultProvider>
    </ClientProvider>,
  );
  return { client, ...view };
}

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string) {
  await user.type(field("Mot de passe actuel"), current);
  await user.type(field("Nouveau mot de passe"), next);
  await user.type(field("Confirmer le nouveau mot de passe"), next);
}

const submitButton = () => screen.getByRole("button", { name: "Changer le mot de passe" });

describe("recovery key", () => {
  it("wrong_password_makes_no_key", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    await client.lockVault();
    await client.unlockVault(CURRENT);
    await user.type(field("Mot de passe maître"), "faux-mot-de-passe");
    await user.click(await screen.findByRole("button", { name: "Créer une clé" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
    expect(field("Mot de passe maître").value).toBe("");
    expect(screen.queryByTestId("recovery-key")).toBeNull();
  });

  it("wrong_check_keeps_the_key_inactive_and_lets_the_user_see_it_again", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    await user.type(field("Mot de passe maître"), CURRENT);
    await user.click(await screen.findByRole("button", { name: "Créer une clé" }));
    const key = (await screen.findByTestId("recovery-key")).textContent;
    await user.click(screen.getByRole("button", { name: "Je l’ai notée" }));
    // Hidden while the user copies the end from their paper.
    expect(screen.queryByTestId("recovery-key")).toBeNull();
    await user.type(screen.getByLabelText(/8 derniers caractères/), "UUUU-UUUU");
    await user.click(screen.getByRole("button", { name: "Terminer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ne correspondent pas");
    expect(await client.hasRecoveryKey()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Revoir la clé" }));
    expect(screen.getByTestId("recovery-key").textContent).toBe(key);
  });

  it("changing_the_password_shows_a_new_key_at_once", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    const old = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(old.slice(-9));
    await fill(user, CURRENT, NEXT);
    await user.click(submitButton());
    expect((await screen.findByTestId("recovery-key")).textContent).not.toBe(old);
    expect(screen.getByText(/l’ancienne clé ne fonctionne plus/)).toBeInTheDocument();
  });
});

describe("SecuritySection", () => {
  it("change_password_requires_strength_and_match", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    const spy = vi.spyOn(client, "changeMasterPassword");
    expect(submitButton()).toBeDisabled();

    await fill(user, CURRENT, "abc12345");
    expect(submitButton()).toBeDisabled();
    expect(screen.getByRole("meter")).toBeInTheDocument();

    await user.clear(field("Nouveau mot de passe"));
    await user.clear(field("Confirmer le nouveau mot de passe"));
    await user.type(field("Nouveau mot de passe"), NEXT);
    await user.type(field("Confirmer le nouveau mot de passe"), NEXT + "x");
    expect(submitButton()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("ne correspondent pas");

    await user.clear(field("Confirmer le nouveau mot de passe"));
    await user.type(field("Confirmer le nouveau mot de passe"), NEXT);
    expect(submitButton()).toBeEnabled();
    expect(spy).not.toHaveBeenCalled();
  });

  it("change_password_success_clears_fields", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    await fill(user, CURRENT, NEXT);
    await user.click(submitButton());
    expect(await screen.findByRole("status")).toHaveTextContent("Mot de passe maître modifié");
    expect(field("Mot de passe actuel").value).toBe("");
    expect(field("Nouveau mot de passe").value).toBe("");
    expect(field("Confirmer le nouveau mot de passe").value).toBe("");
    // The new password is the one that unlocks now.
    await client.lockVault();
    await expect(client.unlockVault(NEXT)).resolves.toBeUndefined();
    await client.lockVault();
    await expect(client.unlockVault(CURRENT)).rejects.toMatchObject({ code: "wrong_password" });
  });

  it("change_password_wrong_current_shows_error_and_clears", async () => {
    const user = userEvent.setup();
    await setup();
    await fill(user, "Mauvais-mot-de-passe-1", NEXT);
    await user.click(submitButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Mot de passe incorrect");
    expect(screen.queryByRole("status")).toBeNull();
    expect(field("Mot de passe actuel").value).toBe("");
    expect(field("Nouveau mot de passe").value).toBe("");
    expect(field("Confirmer le nouveau mot de passe").value).toBe("");
  });

  it("change_password_submits_once_while_pending", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    let release: () => void = () => {};
    const spy = vi.spyOn(client, "changeMasterPassword").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    await fill(user, CURRENT, NEXT);
    await user.click(submitButton());
    const busy = screen.getByRole("button", { name: "Changer le mot de passe" });
    // aria-disabled (not disabled): the focused button keeps keyboard focus during Argon2.
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy).toHaveFocus();
    // Enter in a field submits the form too: still a single call.
    await user.type(field("Confirmer le nouveau mot de passe"), "{Enter}");
    expect(spy).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("change_password_double_submit_in_same_tick_calls_once", async () => {
    const user = userEvent.setup();
    const { client, container } = await setup();
    const spy = vi.spyOn(client, "changeMasterPassword").mockResolvedValue(undefined);
    await fill(user, CURRENT, NEXT);
    const form = container.querySelector("form");
    if (form === null) throw new Error("form missing");
    // Two submits before React re-renders: only the in-flight ref can stop the second.
    await act(async () => {
      form.requestSubmit();
      form.requestSubmit();
      await Promise.resolve();
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("success_message_clears_when_a_field_is_edited", async () => {
    const user = userEvent.setup();
    await setup();
    await fill(user, CURRENT, NEXT);
    await user.click(submitButton());
    expect(await screen.findByRole("status")).toBeInTheDocument();
    await user.type(field("Mot de passe actuel"), "x");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("generic_message_for_unknown_errors", async () => {
    const user = userEvent.setup();
    const { client } = await setup();
    vi.spyOn(client, "changeMasterPassword").mockRejectedValue(new Error("boom"));
    await fill(user, CURRENT, NEXT);
    await user.click(submitButton());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(field("Nouveau mot de passe").value).toBe("");
  });
});
