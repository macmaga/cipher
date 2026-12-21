import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import type { ApiClient } from "../../lib/client";
import { ToastProvider } from "../ui/Toast";
import { GeneratorSheet } from "./GeneratorSheet";
import { PasswordTester } from "./PasswordTester";

async function makeClient(): Promise<ApiClient> {
  const client = createDemoClient({ password: "password-1", delayMs: 0 });
  await client.unlockVault("password-1");
  return client;
}

describe("PasswordTester", () => {
  it("tester_shows_score_entropy_and_crack_time", async () => {
    const user = userEvent.setup();
    render(<PasswordTester />);
    await user.type(screen.getByLabelText("Mot de passe à tester"), "Xk9#mQ2$vL7!pR4&wZ8");
    expect(
      await screen.findByRole("meter", { name: "Robustesse du mot de passe" }),
    ).toHaveAttribute("aria-valuenow", "4");
    expect(screen.getByText(/≈ \d+ bits/)).toBeInTheDocument();
    expect(screen.getByText(/Temps de cassage estimé/)).toBeInTheDocument();
    expect(
      screen.getByText("Calculé sur cet ordinateur. Rien n'est envoyé ni enregistré."),
    ).toBeInTheDocument();
  });

  it("tester_shows_french_feedback_for_weak_password", async () => {
    const user = userEvent.setup();
    render(<PasswordTester />);
    await user.type(screen.getByLabelText("Mot de passe à tester"), "azerty");
    expect(await screen.findByRole("meter")).toHaveAttribute("aria-valuenow", "0");
    const feedback = screen.getByTestId("tester-feedback");
    expect(feedback.textContent ?? "").toMatch(/clavier|courant|motif|facile|devin|mot|ajout/i);
    expect(feedback.textContent ?? "").not.toMatch(/straightforward|common|Add another/i);
  });

  it("tester_empty_shows_nothing", () => {
    render(<PasswordTester />);
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.queryByText(/bits/)).toBeNull();
    expect(screen.queryByText(/Temps de cassage/)).toBeNull();
  });

  it("tester_field_is_masked_and_revealable", async () => {
    const user = userEvent.setup();
    render(<PasswordTester />);
    const field = screen.getByLabelText("Mot de passe à tester");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "off");
    expect(field).toHaveAttribute("spellcheck", "false");
    await user.click(screen.getByRole("button", { name: "Afficher le mot de passe" }));
    expect(field).toHaveAttribute("type", "text");
  });

  it("tester_never_calls_client", async () => {
    const user = userEvent.setup();
    const client = await makeClient();
    const spies = (Object.keys(client) as Array<keyof ApiClient>)
      .filter((k) => typeof client[k] === "function")
      .map((k) => vi.spyOn(client as never, k as never));
    render(
      <ClientProvider client={client}>
        <ToastProvider>
          <PasswordTester />
        </ToastProvider>
      </ClientProvider>,
    );
    await user.type(screen.getByLabelText("Mot de passe à tester"), "azerty123");
    await screen.findByRole("meter");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("tester_value_cleared_on_close", async () => {
    const user = userEvent.setup();
    const client = await makeClient();
    function Harness({ open }: { open: boolean }) {
      return (
        <ClientProvider client={client}>
          <ToastProvider>
            <GeneratorSheet open={open} onClose={() => {}} />
          </ToastProvider>
        </ClientProvider>
      );
    }
    const { rerender } = render(<Harness open />);
    const dialog = await screen.findByRole("dialog", { name: "Générateur" });
    await user.click(within(dialog).getByRole("tab", { name: "Tester" }));
    await user.type(within(dialog).getByLabelText("Mot de passe à tester"), "secret-value-1");
    rerender(<Harness open={false} />);
    rerender(<Harness open />);
    const again = await screen.findByRole("dialog", { name: "Générateur" });
    await user.click(within(again).getByRole("tab", { name: "Tester" }));
    expect(within(again).getByLabelText("Mot de passe à tester")).toHaveValue("");
  });
});
