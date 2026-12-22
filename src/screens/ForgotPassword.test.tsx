import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import { EMAIL_POLL_MS } from "../lib/useEmailStatus";
import { withEmail } from "../test/emailStub";
import { ForgotPassword } from "./ForgotPassword";

const NEXT = "Cheval-Lampe-Orage-91?";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup(address: string | null) {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("Trombone-Velo-Grenier-47!");
  const key = await client.beginRecoveryKey(null);
  await client.confirmRecoveryKey(key);
  await client.lockVault();
  const email = withEmail(client, address);
  const recover = vi.spyOn(client, "recoverVault");
  render(
    <ClientProvider client={client}>
      <ForgotPassword onBack={vi.fn()} onLocked={vi.fn()} onDone={vi.fn()} />
    </ClientProvider>,
  );
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  return { client, key, email, recover, user };
}

const poll = () => act(() => vi.advanceTimersByTimeAsync(EMAIL_POLL_MS));

describe("ForgotPassword with an email address", () => {
  it("asks_for_the_link_then_for_the_key", async () => {
    const { key, email, recover, user } = await setup("m…@exemple.com");
    await user.click(await screen.findByRole("button", { name: "Envoyer le lien" }));
    expect(await screen.findByText(/est parti vers m…@exemple.com/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Clé de récupération")).toBeNull();
    email.openLink();
    await poll();
    await user.type(await screen.findByLabelText("Clé de récupération"), key);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEXT);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEXT);
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));
    await waitFor(() => expect(recover).toHaveBeenCalledWith(key, NEXT));
  });

  it("an_expired_link_can_be_sent_again", async () => {
    const { email, user } = await setup("m…@exemple.com");
    await user.click(await screen.findByRole("button", { name: "Envoyer le lien" }));
    await screen.findByText(/est parti/);
    email.expireLink();
    await poll();
    expect(await screen.findByText(/a expiré/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Renvoyer le lien" }));
    expect(await screen.findByText(/est parti/)).toBeInTheDocument();
    expect(email.reset).toHaveBeenCalledTimes(2);
  });

  it("a_confirmation_that_lapsed_goes_back_to_the_link", async () => {
    const { client, key, email, recover, user } = await setup("m…@exemple.com");
    await user.click(await screen.findByRole("button", { name: "Envoyer le lien" }));
    email.openLink();
    await poll();
    await user.type(await screen.findByLabelText("Clé de récupération"), key);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEXT);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEXT);
    recover.mockRejectedValueOnce({ code: "email_link_required", message: "Ouvrez le lien" });
    vi.mocked(client.emailStatus).mockResolvedValue({
      available: true,
      address: "m…@exemple.com",
      pending: null,
      resetConfirmed: false,
      keyAlone: false,
      keyAloneAt: null,
    });
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));
    expect(await screen.findByRole("button", { name: "Envoyer le lien" })).toBeInTheDocument();
  });

  it("an_outage_says_when_the_key_alone_will_do_then_asks_for_it", async () => {
    const { email, user } = await setup("m…@exemple.com");
    const send = await screen.findByRole("button", { name: "Envoyer le lien" });
    email.failNext({ keyAlone: false, keyAloneAt: new Date(2030, 0, 2, 9, 5).getTime() });
    await user.click(send);
    expect(await screen.findByRole("alert")).toHaveTextContent("Envoi impossible");
    expect(screen.getByText(/2 janvier 2030/)).toHaveTextContent("09:05");
    expect(screen.queryByLabelText("Clé de récupération")).toBeNull();

    email.failNext({ keyAlone: true, keyAloneAt: 0 });
    await user.click(send);
    expect(await screen.findByLabelText("Clé de récupération")).toBeInTheDocument();
    expect(screen.getByText(/votre clé suffit/)).toBeInTheDocument();
  });

  it("without_the_key_an_empty_vault_stays_possible", async () => {
    const { user } = await setup("m…@exemple.com");
    await screen.findByRole("button", { name: "Envoyer le lien" });
    await user.click(screen.getByRole("button", { name: "Je n’ai pas ma clé" }));
    expect(screen.getByRole("button", { name: "Créer un coffre vide" })).toBeDisabled();
  });

  it("without_an_address_the_key_is_asked_at_once", async () => {
    await setup(null);
    expect(await screen.findByLabelText("Clé de récupération")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Envoyer le lien" })).toBeNull();
  });
});
