import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import type { ApiClient } from "../lib/client";
import { Onboarding } from "./Onboarding";
import { Restore } from "./Restore";

const STRONG = "lampe-orbite-tulipe-nuage-cuivre-8";

function setup(client: ApiClient = createDemoClient()) {
  const onCreated = vi.fn();
  render(
    <ClientProvider client={client}>
      <Onboarding onCreated={onCreated} />
    </ClientProvider>,
  );
  return { onCreated, client };
}

const first = () => screen.getByLabelText("Mot de passe maître");
const confirm = () => screen.getByLabelText("Confirmer le mot de passe");
const create = () => screen.getByRole("button", { name: "Créer le coffre" });

describe("Onboarding", () => {
  it("create_button_disabled_until_all_conditions", async () => {
    setup();
    const user = userEvent.setup();
    expect(create()).toBeDisabled();
    await user.type(first(), "password123");
    await user.type(confirm(), "password123");
    await user.click(screen.getByRole("checkbox", { name: /J'ai compris/ }));
    expect(create()).toBeDisabled(); // weak
    await user.clear(first());
    await user.clear(confirm());
    await user.type(first(), STRONG);
    await user.type(confirm(), STRONG);
    expect(create()).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: /J'ai compris/ }));
    expect(create()).toBeDisabled();
  });

  it("shows_exact_warning_and_meter", async () => {
    setup();
    expect(
      screen.getByText(
        /seule la clé de récupération affichée à l’étape suivante pourra rouvrir le coffre/,
      ),
    ).toBeInTheDocument();
    await userEvent.type(first(), STRONG);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow");
  });

  it("mismatch_shows_error", async () => {
    setup();
    const user = userEvent.setup();
    await user.type(first(), STRONG);
    await user.type(confirm(), "autre");
    expect(screen.getByText("Les mots de passe ne correspondent pas.")).toBeInTheDocument();
    expect(create()).toBeDisabled();
  });

  it("creates_vault_and_calls_on_created", async () => {
    const { onCreated, client } = setup();
    const spy = vi.spyOn(client, "createVault");
    const user = userEvent.setup();
    await user.type(first(), STRONG);
    await user.type(confirm(), STRONG);
    await user.click(screen.getByRole("checkbox", { name: /J'ai compris/ }));
    await user.click(create());
    // The recovery key comes next: the vault screen waits for it.
    const key = (await screen.findByTestId("recovery-key")).textContent;
    expect(spy).toHaveBeenCalledWith(STRONG);
    expect(onCreated).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Je l’ai notée" }));
    await user.type(screen.getByLabelText("8 derniers caractères"), key.slice(-9));
    await user.click(screen.getByRole("button", { name: "Terminer" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(await client.hasRecoveryKey()).toBe(true);
  });

  it("key_creation_failure_still_opens_the_created_vault", async () => {
    const client = createDemoClient({ delayMs: 0 });
    vi.spyOn(client, "beginRecoveryKey").mockRejectedValue({ code: "locked", message: "x" });
    const { onCreated } = setup(client);
    const user = userEvent.setup();
    await user.type(first(), STRONG);
    await user.type(confirm(), STRONG);
    await user.click(screen.getByRole("checkbox", { name: /J'ai compris/ }));
    await user.click(create());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it("create_error_is_shown_and_fields_cleared", async () => {
    const client = createDemoClient();
    vi.spyOn(client, "createVault").mockRejectedValue({
      code: "already_exists",
      message: "Un coffre existe déjà.",
    });
    const { onCreated } = setup(client);
    const user = userEvent.setup();
    await user.type(first(), STRONG);
    await user.type(confirm(), STRONG);
    await user.click(screen.getByRole("checkbox", { name: /J'ai compris/ }));
    await user.click(create());
    expect(await screen.findByText("Un coffre existe déjà.")).toBeInTheDocument();
    expect(first()).toHaveValue("");
    expect(confirm()).toHaveValue("");
    expect(onCreated).not.toHaveBeenCalled();
  });
});

describe("Restore", () => {
  it("restore_calls_client", async () => {
    const client = createDemoClient({ password: "demo-test-password" });
    const spy = vi.spyOn(client, "restoreBackup");
    const onRestored = vi.fn();
    render(
      <ClientProvider client={client}>
        <Restore onRestored={onRestored} />
      </ClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Restaurer la sauvegarde" }));
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("Onboarding hardening", () => {
  it("password_inputs_have_safe_attributes", () => {
    setup();
    for (const input of [first(), confirm()]) {
      expect(input).toHaveAttribute("type", "password");
      expect(input).toHaveAttribute("autocomplete", "new-password");
      expect(input).toHaveAttribute("spellcheck", "false");
      expect(input).toHaveAttribute("autocapitalize", "off");
    }
  });

  it("submits_once_while_pending", async () => {
    const client = createDemoClient();
    let resolve: () => void = () => {};
    const spy = vi.spyOn(client, "createVault").mockImplementation(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        }),
    );
    setup(client);
    const user = userEvent.setup();
    await user.type(first(), STRONG);
    await user.type(confirm(), STRONG);
    await user.click(screen.getByRole("checkbox", { name: /J'ai compris/ }));
    await user.type(confirm(), "{Enter}{Enter}");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(create()).toBeDisabled();
    resolve();
  });
});

describe("Onboarding strength hint", () => {
  const HINT = /« Bon » est le minimum requis/;

  it("explains_the_minimum_only_while_the_password_is_too_weak", async () => {
    setup();
    const user = userEvent.setup();
    expect(screen.queryByText(HINT)).toBeNull();
    await user.type(first(), "abc");
    expect(screen.getByText(HINT)).toBeInTheDocument();
    await user.clear(first());
    await user.type(first(), STRONG);
    expect(screen.queryByText(HINT)).toBeNull();
  });
});

describe("Restore hardening", () => {
  it("restores_once_while_pending", async () => {
    const client = createDemoClient({ password: "demo-test-password" });
    let release: () => void = () => {};
    const spy = vi
      .spyOn(client, "restoreBackup")
      .mockImplementation(() => new Promise<void>((r) => (release = r)));
    const onRestored = vi.fn();
    render(
      <ClientProvider client={client}>
        <Restore onRestored={onRestored} />
      </ClientProvider>,
    );
    const button = screen.getByRole("button", { name: "Restaurer la sauvegarde" });
    // Two clicks inside one act: the second one lands before React re-renders.
    act(() => {
      button.click();
      button.click();
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
  });
});
