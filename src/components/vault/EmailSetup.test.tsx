import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { EMAIL_POLL_MS } from "../../lib/useEmailStatus";
import { Onboarding } from "../../screens/Onboarding";
import { withEmail } from "../../test/emailStub";
import { EmailCard } from "../settings/EmailCard";

const PASSWORD = "Trombone-Velo-Grenier-47!";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

const newUser = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const poll = () => act(() => vi.advanceTimersByTimeAsync(EMAIL_POLL_MS));

describe("first run", () => {
  async function toEmailStep(available: boolean) {
    const user = newUser();
    const client = createDemoClient({ delayMs: 0 });
    const email = available ? withEmail(client) : null;
    const onCreated = vi.fn();
    render(
      <ClientProvider client={client}>
        <Onboarding onCreated={onCreated} />
      </ClientProvider>,
    );
    await user.type(screen.getByLabelText("Mot de passe maître"), PASSWORD);
    await user.type(screen.getByLabelText("Confirmer le mot de passe"), PASSWORD);
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Créer le coffre" }));
    const key = (await screen.findByTestId("recovery-key")).textContent;
    await user.click(screen.getByRole("button", { name: "Je l’ai notée" }));
    await user.type(screen.getByLabelText(/8 derniers caractères/), key.slice(-9));
    await user.click(screen.getByRole("button", { name: "Terminer" }));
    return { user, email, onCreated };
  }

  it("asks_for_an_address_and_goes_on_once_its_link_is_opened", async () => {
    const { user, email, onCreated } = await toEmailStep(true);
    await user.type(await screen.findByLabelText("Adresse email"), "marie@exemple.com");
    await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
    expect(await screen.findByText(/est parti vers marie@exemple.com/)).toBeInTheDocument();
    expect(email?.verify).toHaveBeenCalledWith("marie@exemple.com", null);
    await poll();
    expect(onCreated).not.toHaveBeenCalled();
    email?.openLink();
    await poll();
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it("the_address_can_wait", async () => {
    const { user, onCreated } = await toEmailStep(true);
    await user.click(await screen.findByRole("button", { name: "Plus tard" }));
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("is_skipped_when_emails_are_unavailable", async () => {
    const { onCreated } = await toEmailStep(false);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText("Adresse email")).toBeNull();
  });
});

describe("settings", () => {
  function setup(address: string | null, available = true) {
    const client = createDemoClient({ delayMs: 0 });
    const email = available ? withEmail(client, address) : null;
    render(
      <ClientProvider client={client}>
        <EmailCard />
      </ClientProvider>,
    );
    return { client, email, user: newUser() };
  }

  it("changing_the_address_asks_for_the_master_password", async () => {
    const { email, user } = setup("m…@exemple.com");
    expect(await screen.findByText("Adresse vérifiée : m…@exemple.com")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Adresse email"), "autre@exemple.com");
    const send = screen.getByRole("button", { name: "Envoyer le lien" });
    expect(send).toBeDisabled();
    const password = screen.getByLabelText<HTMLInputElement>(/Mot de passe maître/);
    await user.type(password, PASSWORD);
    await user.click(send);
    expect(email?.verify).toHaveBeenCalledWith("autre@exemple.com", PASSWORD);
    await screen.findByText(/est parti/);
    await user.click(screen.getByRole("button", { name: "Renvoyer ou changer d’adresse" }));
    expect(screen.getByLabelText<HTMLInputElement>(/Mot de passe maître/).value).toBe("");
  });

  it("an_error_is_shown_and_the_address_stays", async () => {
    const { email, user } = setup(null);
    email?.verify.mockRejectedValueOnce({ code: "invalid_email", message: "Adresse invalide" });
    await user.type(await screen.findByLabelText("Adresse email"), "marie@");
    await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Adresse invalide");
    expect(screen.getByLabelText<HTMLInputElement>("Adresse email").value).toBe("marie@");
  });

  it("shows_nothing_when_emails_are_unavailable", async () => {
    const { client } = setup(null, false);
    const spy = vi.spyOn(client, "emailStatus");
    await poll();
    expect(screen.queryByText("Votre adresse email")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
